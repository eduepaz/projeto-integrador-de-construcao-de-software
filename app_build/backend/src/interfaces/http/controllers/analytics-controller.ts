import { Request, Response } from 'express';
import { db } from '../../../infrastructure/database/db-client.js';
import { eventBroker } from '../../../infrastructure/messaging/kafka-client.js';
import { TelemetryUseCase } from '../../../application/use-cases/telemetry-use-case.js';
import { sendError } from '../http-error.js';

const FUNNEL = [
  ['telemetry.page_view', 'Visitas'],
  ['telemetry.seat_selected', 'Assentos selecionados'],
  ['reservation.created', 'Reservas'],
  ['order.created', 'Pedidos'],
  ['payment.requested', 'Pagamentos iniciados'],
  ['payment.approved', 'Pagamentos aprovados'],
  ['ticket.issued', 'Ingressos emitidos'],
  ['ticket.checked_in', 'Check-ins'],
] as const;

export class AnalyticsController {
  private telemetry = new TelemetryUseCase(eventBroker);

  public async getDashboard(_req: Request, res: Response): Promise<void> {
    const { rows: totals } = await db.query('SELECT metrica, SUM(valor) AS total FROM metricas_diarias GROUP BY metrica');
    const total = (metric: string) => Number(totals.find((t: any) => t.metrica === metric)?.total || 0);

    const { rows: series } = await db.query(
      `SELECT dia, metrica, valor FROM metricas_diarias
       WHERE metrica IN ('ingressos', 'receita', 'telemetry.page_view') AND dia > CURRENT_DATE - 30
       ORDER BY dia`
    );
    const { rows: ordersByStatus } = await db.query('SELECT status, COUNT(*)::int AS total FROM pedidos GROUP BY status');
    const { rows: seatsByStatus } = await db.query('SELECT status, COUNT(*)::int AS total FROM assentos GROUP BY status');
    const { rows: usersByRole } = await db.query('SELECT role, COUNT(*)::int AS total FROM usuarios GROUP BY role');
    const { rows: pending } = await db.query("SELECT COUNT(*)::int AS total FROM pagamentos WHERE status = 'PENDENTE'");
    const { rows: activeEvents } = await db.query("SELECT COUNT(*)::int AS total FROM eventos WHERE status = 'PUBLICADO'");

    res.json({
      data: {
        funnel: FUNNEL.map(([metric, label]) => ({ metric, label, total: total(metric) })),
        receitaTotal: total('receita'),
        series,
        snapshot: {
          ordersByStatus,
          seatsByStatus,
          usersByRole,
          pagamentosPendentes: pending[0]?.total || 0,
          eventosAtivos: activeEvents[0]?.total || 0,
        },
        geradoEm: new Date().toISOString(),
      },
    });
  }

  public async recordTelemetry(req: Request, res: Response): Promise<void> {
    try {
      const result = await this.telemetry.record({
        eventName: req.body.eventName,
        sessionId: req.body.sessionId,
        userId: req.user?.id,
        payload: req.body.payload,
      });
      res.status(202).json({ accepted: true, ...result });
    } catch (err) {
      sendError(res, err);
    }
  }
}
