import { IDatabaseClient } from '../../infrastructure/database/db-client.js';
import { CATALOG_KEYS, CATALOG_TTL_SECONDS, ICatalogCache } from '../catalog-cache.js';
import { NotFoundError } from '../errors.js';

const EVENT_SUMMARY_SQL = `
  SELECT e.id, e.organizador_id, e.titulo, e.descricao, e.local, e.banner_url, e.categoria, e.status,
         u.nome AS organizador_nome,
         MIN(s.data_inicio) AS proxima_sessao,
         MIN(a.preco) AS preco_minimo,
         COUNT(a.id) FILTER (WHERE a.status = 'AVAILABLE') AS assentos_disponiveis,
         COUNT(a.id) AS assentos_total
  FROM eventos e
  LEFT JOIN usuarios u ON u.id = e.organizador_id
  LEFT JOIN sessoes s ON s.evento_id = e.id
  LEFT JOIN assentos a ON a.sessao_id = s.id`;

/**
 * Leituras do catálogo com cache-aside no Redis (TTL curto, invalidado nas escritas do organizador).
 * A disponibilidade exata vem sempre do mapa de assentos, que não passa pelo cache.
 */
export class CatalogQueryUseCase {
  constructor(
    private readonly db: IDatabaseClient,
    private readonly cache: ICatalogCache
  ) {}

  public async listPublishedEvents(): Promise<any[]> {
    const cached = await this.cache.get<any[]>(CATALOG_KEYS.events);
    if (cached) return cached;

    const { rows } = await this.db.query(
      `${EVENT_SUMMARY_SQL} WHERE e.status = 'PUBLICADO' GROUP BY e.id, u.nome ORDER BY proxima_sessao NULLS LAST`
    );
    await this.cache.set(CATALOG_KEYS.events, rows, CATALOG_TTL_SECONDS);
    return rows;
  }

  public async getEvent(eventId: string): Promise<any> {
    const cached = await this.cache.get<any>(CATALOG_KEYS.event(eventId));
    if (cached) return cached;

    const { rows } = await this.db.query(`${EVENT_SUMMARY_SQL} WHERE e.id = $1 GROUP BY e.id, u.nome`, [eventId]);
    if (!rows.length) throw new NotFoundError('Evento não encontrado.');

    const { rows: sessions } = await this.db.query(
      'SELECT id, data_inicio, data_fim FROM sessoes WHERE evento_id = $1 ORDER BY data_inicio',
      [eventId]
    );
    const { rows: lots } = await this.db.query(
      `SELECT l.id, l.sessao_id, l.nome, l.preco_base, l.capacidade_total, l.ingressos_vendidos, l.inicio_vendas, l.fim_vendas,
              COUNT(a.id) FILTER (WHERE a.status = 'AVAILABLE') AS assentos_disponiveis
       FROM lotes l JOIN sessoes s ON s.id = l.sessao_id
       LEFT JOIN assentos a ON a.lote_id = l.id
       WHERE s.evento_id = $1
       GROUP BY l.id ORDER BY l.preco_base`,
      [eventId]
    );

    const event = { ...rows[0], sessoes: sessions, lotes: lots };
    await this.cache.set(CATALOG_KEYS.event(eventId), event, CATALOG_TTL_SECONDS);
    return event;
  }
}
