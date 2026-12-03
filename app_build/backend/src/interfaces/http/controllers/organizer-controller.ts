import { Request, Response } from 'express';
import { db } from '../../../infrastructure/database/db-client.js';
import { redis } from '../../../infrastructure/cache/redis-client.js';
import { RedisCatalogCache } from '../../../infrastructure/cache/catalog-cache.js';
import { OrganizerUseCase } from '../../../application/use-cases/organizer-use-case.js';
import { sendError } from '../http-error.js';

export class OrganizerController {
  private organizer = new OrganizerUseCase(db, new RedisCatalogCache(redis));

  public async listEvents(req: Request, res: Response): Promise<void> {
    const isAdmin = req.user!.role === 'ADMIN';
    const { rows } = await db.query(
      `SELECT e.id, e.titulo, e.local, e.status, e.categoria, e.banner_url, e.criado_em,
              MIN(s.data_inicio) AS proxima_sessao,
              COUNT(a.id) AS assentos_total,
              COUNT(a.id) FILTER (WHERE a.status = 'SOLD') AS vendidos,
              COUNT(a.id) FILTER (WHERE a.status = 'HELD') AS reservados,
              COALESCE(SUM(a.preco) FILTER (WHERE a.status = 'SOLD'), 0) AS receita
       FROM eventos e
       LEFT JOIN sessoes s ON s.evento_id = e.id
       LEFT JOIN assentos a ON a.sessao_id = s.id
       WHERE ($1::boolean OR e.organizador_id = $2)
       GROUP BY e.id
       ORDER BY e.criado_em DESC`,
      [isAdmin, req.user!.id]
    );
    res.json({ data: rows });
  }

  public async eventSales(req: Request, res: Response): Promise<void> {
    const { rows: events } = await db.query('SELECT id, titulo, organizador_id FROM eventos WHERE id = $1', [req.params.id]);
    const event = events[0];
    if (!event) {
      res.status(404).json({ error: 'Evento não encontrado.' });
      return;
    }
    if (req.user!.role !== 'ADMIN' && event.organizador_id !== req.user!.id) {
      res.status(403).json({ error: 'Este evento pertence a outro organizador.' });
      return;
    }

    const { rows: seats } = await db.query(
      `SELECT a.status, COUNT(*) AS total, COALESCE(SUM(a.preco), 0) AS valor
       FROM assentos a JOIN sessoes s ON s.id = a.sessao_id
       WHERE s.evento_id = $1 GROUP BY a.status`,
      [req.params.id]
    );
    const { rows: orders } = await db.query(
      `SELECT p.id, p.status, p.valor_total, p.criado_em, u.nome AS cliente,
              string_agg(a.setor || ' · ' || a.linha || a.numero, ', ') AS assentos
       FROM pedidos p
       JOIN itens_pedido i ON i.pedido_id = p.id
       JOIN assentos a ON a.id = i.assento_id
       JOIN sessoes s ON s.id = a.sessao_id
       LEFT JOIN usuarios u ON u.id = p.usuario_id
       WHERE s.evento_id = $1
       GROUP BY p.id, u.nome
       ORDER BY p.criado_em DESC LIMIT 20`,
      [req.params.id]
    );
    const { rows: daily } = await db.query(
      `SELECT date_trunc('day', i.emitido_em) AS dia, COUNT(*) AS ingressos
       FROM ingressos i JOIN assentos a ON a.id = i.assento_id JOIN sessoes s ON s.id = a.sessao_id
       WHERE s.evento_id = $1 AND i.emitido_em > NOW() - INTERVAL '30 days'
       GROUP BY 1 ORDER BY 1`,
      [req.params.id]
    );

    res.json({ data: { evento: { id: event.id, titulo: event.titulo }, assentosPorStatus: seats, pedidosRecentes: orders, vendasPorDia: daily } });
  }

  public async createEvent(req: Request, res: Response): Promise<void> {
    await this.run(res, 201, () => this.organizer.createEvent(req.user!, req.body));
  }

  public async updateEventStatus(req: Request, res: Response): Promise<void> {
    await this.run(res, 200, () => this.organizer.updateEventStatus(req.user!, req.params.id, req.body.status));
  }

  public async createSession(req: Request, res: Response): Promise<void> {
    await this.run(res, 201, () => this.organizer.createSession(req.user!, req.params.id, req.body));
  }

  public async createLot(req: Request, res: Response): Promise<void> {
    await this.run(res, 201, () => this.organizer.createLot(req.user!, req.params.id, req.body));
  }

  public async createSeatMap(req: Request, res: Response): Promise<void> {
    await this.run(res, 201, () => this.organizer.createSeatMap(req.user!, req.params.id, req.body));
  }

  public async setSeatBlocked(req: Request, res: Response): Promise<void> {
    await this.run(res, 200, () => this.organizer.setSeatBlocked(req.user!, req.params.id, Boolean(req.body.blocked)));
  }

  private async run(res: Response, status: number, action: () => Promise<unknown>): Promise<void> {
    try {
      res.status(status).json({ data: await action() });
    } catch (err) {
      sendError(res, err);
    }
  }
}
