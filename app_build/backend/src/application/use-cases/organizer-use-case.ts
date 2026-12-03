import { IDatabaseClient } from '../../infrastructure/database/db-client.js';
import { CATALOG_KEYS, ICatalogCache } from '../catalog-cache.js';
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '../errors.js';

export interface Actor {
  id: string;
  role: string;
}

const EVENT_STATUSES = ['RASCUNHO', 'PUBLICADO', 'ENCERRADO'];
const MAX_SEATS_PER_MAP = 5000;

/**
 * Gestão do organizador: eventos, sessões, lotes e mapas de assentos.
 * Organizador só altera os próprios eventos; admin altera qualquer um.
 */
export class OrganizerUseCase {
  constructor(
    private readonly db: IDatabaseClient,
    private readonly cache: ICatalogCache
  ) {}

  public async createEvent(actor: Actor, input: { titulo: string; descricao?: string; local: string; banner_url?: string; categoria?: string }) {
    if (!input.titulo?.trim() || !input.local?.trim()) {
      throw new ValidationError('Título e local são obrigatórios.');
    }
    const { rows } = await this.db.query(
      `INSERT INTO eventos (organizador_id, titulo, descricao, local, banner_url, categoria, status)
       VALUES ($1, $2, $3, $4, $5, $6, 'RASCUNHO') RETURNING *`,
      [actor.id, input.titulo.trim(), input.descricao || null, input.local.trim(), input.banner_url || null, input.categoria || null]
    );
    return rows[0];
  }

  public async updateEventStatus(actor: Actor, eventId: string, status: string) {
    if (!EVENT_STATUSES.includes(status)) throw new ValidationError(`Status deve ser um de: ${EVENT_STATUSES.join(', ')}.`);
    await this.assertOwnsEvent(actor, eventId);

    if (status === 'PUBLICADO') {
      const { rows } = await this.db.query(
        'SELECT COUNT(a.id) AS total FROM sessoes s JOIN assentos a ON a.sessao_id = s.id WHERE s.evento_id = $1',
        [eventId]
      );
      if (Number(rows[0]?.total || 0) === 0) {
        throw new ConflictError('EVENTO_SEM_ASSENTOS', 'Cadastre ao menos uma sessão com mapa de assentos antes de publicar.');
      }
    }

    const { rows } = await this.db.query('UPDATE eventos SET status = $1 WHERE id = $2 RETURNING *', [status, eventId]);
    await this.cache.invalidate([CATALOG_KEYS.events, CATALOG_KEYS.event(eventId)]);
    return rows[0];
  }

  public async createSession(actor: Actor, eventId: string, input: { data_inicio: string; data_fim: string }) {
    const start = new Date(input.data_inicio);
    const end = new Date(input.data_fim);
    if (isNaN(start.getTime()) || isNaN(end.getTime()) || end <= start) {
      throw new ValidationError('Datas inválidas: o fim da sessão deve ser depois do início.');
    }
    await this.assertOwnsEvent(actor, eventId);
    const { rows } = await this.db.query(
      'INSERT INTO sessoes (evento_id, data_inicio, data_fim) VALUES ($1, $2, $3) RETURNING *',
      [eventId, start, end]
    );
    await this.cache.invalidate([CATALOG_KEYS.events, CATALOG_KEYS.event(eventId)]);
    return rows[0];
  }

  public async createLot(actor: Actor, sessionId: string, input: { nome: string; preco_base: number; capacidade_total: number; inicio_vendas?: string; fim_vendas: string }) {
    const price = Number(input.preco_base);
    const capacity = Number(input.capacidade_total);
    const salesEnd = new Date(input.fim_vendas);
    if (!input.nome?.trim() || !(price >= 0) || !Number.isInteger(capacity) || capacity <= 0 || isNaN(salesEnd.getTime())) {
      throw new ValidationError('Informe nome, preço (>= 0), capacidade inteira positiva e fim das vendas.');
    }
    const eventId = await this.eventOfSession(sessionId);
    await this.assertOwnsEvent(actor, eventId);

    const { rows } = await this.db.query(
      `INSERT INTO lotes (sessao_id, nome, preco_base, capacidade_total, inicio_vendas, fim_vendas)
       VALUES ($1, $2, $3, $4, COALESCE($5::timestamptz, NOW()), $6) RETURNING *`,
      [sessionId, input.nome.trim(), price, capacity, input.inicio_vendas || null, salesEnd]
    );
    await this.cache.invalidate([CATALOG_KEYS.events, CATALOG_KEYS.event(eventId)]);
    return rows[0];
  }

  /**
   * Gera o mapa matricial de um setor: cada fileira recebe assentos numerados de 1 a assentosPorLinha,
   * todos com o preço do lote. A soma não pode passar da capacidade do lote.
   */
  public async createSeatMap(actor: Actor, lotId: string, input: { setor: string; linhas: string[]; assentosPorLinha: number }) {
    const rows = (input.linhas || []).map((l) => String(l).trim().toUpperCase()).filter(Boolean);
    const perRow = Number(input.assentosPorLinha);
    if (!input.setor?.trim() || rows.length === 0 || !Number.isInteger(perRow) || perRow <= 0) {
      throw new ValidationError('Informe setor, ao menos uma fileira e a quantidade de assentos por fileira.');
    }
    if (new Set(rows).size !== rows.length) throw new ValidationError('Fileiras repetidas no mapa.');
    const requested = rows.length * perRow;
    if (requested > MAX_SEATS_PER_MAP) throw new ValidationError(`Um mapa pode ter no máximo ${MAX_SEATS_PER_MAP} assentos.`);

    return await this.db.transaction(async (tx) => {
      const { rows: lots } = await tx.query(
        `SELECT l.id, l.sessao_id, l.preco_base, l.capacidade_total, s.evento_id,
                (SELECT COUNT(*) FROM assentos a WHERE a.lote_id = l.id) AS assentos_existentes
         FROM lotes l JOIN sessoes s ON s.id = l.sessao_id
         WHERE l.id = $1 FOR UPDATE OF l`,
        [lotId]
      );
      const lot = lots[0];
      if (!lot) throw new NotFoundError('Lote não encontrado.');
      await this.assertOwnsEvent(actor, lot.evento_id, tx);

      if (Number(lot.assentos_existentes) + requested > Number(lot.capacidade_total)) {
        throw new ConflictError(
          'CAPACIDADE_EXCEDIDA',
          `O lote comporta ${lot.capacidade_total} assentos e já tem ${lot.assentos_existentes}.`
        );
      }

      const inserted = await tx.query(
        `INSERT INTO assentos (sessao_id, lote_id, setor, linha, numero, preco, status)
         SELECT $1, $2, $3, linha, numero, $4, 'AVAILABLE'
         FROM unnest($5::text[]) AS linha, generate_series(1, $6) AS numero
         ON CONFLICT (sessao_id, setor, linha, numero) DO NOTHING`,
        [lot.sessao_id, lot.id, input.setor.trim(), lot.preco_base, rows, perRow]
      );

      await this.cache.invalidate([CATALOG_KEYS.events, CATALOG_KEYS.event(lot.evento_id)]);
      return { lotId: lot.id, setor: input.setor.trim(), criados: inserted.rowCount, ignorados: requested - inserted.rowCount };
    });
  }

  public async setSeatBlocked(actor: Actor, seatId: string, blocked: boolean) {
    const { rows } = await this.db.query(
      'SELECT s.evento_id FROM assentos a JOIN sessoes s ON s.id = a.sessao_id WHERE a.id = $1',
      [seatId]
    );
    if (!rows.length) throw new NotFoundError('Assento não encontrado.');
    await this.assertOwnsEvent(actor, rows[0].evento_id);

    const [from, to] = blocked ? ['AVAILABLE', 'BLOCKED'] : ['BLOCKED', 'AVAILABLE'];
    const updated = await this.db.query(
      'UPDATE assentos SET status = $1 WHERE id = $2 AND status = $3 RETURNING id, status',
      [to, seatId, from]
    );
    if (!updated.rowCount) {
      throw new ConflictError('ASSENTO_EM_USO', 'Só é possível bloquear assento disponível ou liberar assento bloqueado.');
    }
    return updated.rows[0];
  }

  private async eventOfSession(sessionId: string): Promise<string> {
    const { rows } = await this.db.query('SELECT evento_id FROM sessoes WHERE id = $1', [sessionId]);
    if (!rows.length) throw new NotFoundError('Sessão não encontrada.');
    return rows[0].evento_id;
  }

  private async assertOwnsEvent(actor: Actor, eventId: string, tx: IDatabaseClient = this.db): Promise<void> {
    const { rows } = await tx.query('SELECT organizador_id FROM eventos WHERE id = $1', [eventId]);
    if (!rows.length) throw new NotFoundError('Evento não encontrado.');
    if (actor.role !== 'ADMIN' && rows[0].organizador_id !== actor.id) {
      throw new ForbiddenError('Este evento pertence a outro organizador.');
    }
  }
}
