import { IDatabaseClient } from '../../infrastructure/database/db-client.js';
import { CloudEvent } from '../../infrastructure/messaging/kafka-client.js';

const PREFIX = 'com.pulsepass.';

/**
 * Consumidor analytics-group: agrega todos os tópicos de domínio e de telemetria em contadores diários.
 * Exemplo: com.pulsepass.payment.approved vira a métrica "payment.approved" e soma o valor em "receita".
 */
export class AnalyticsEventHandler {
  public async handle(event: CloudEvent, tx: IDatabaseClient): Promise<void> {
    if (!event.type?.startsWith(PREFIX)) return;

    const metric = event.type.slice(PREFIX.length);
    const day = (event.time ? new Date(event.time) : new Date()).toISOString().slice(0, 10);

    await this.increment(tx, metric, day, 1);

    if (event.type === 'com.pulsepass.payment.approved') {
      await this.increment(tx, 'receita', day, Number(event.data?.valor) || 0);
    }
    if (event.type === 'com.pulsepass.ticket.issued') {
      await this.increment(tx, 'ingressos', day, 1);
    }
  }

  private async increment(tx: IDatabaseClient, metric: string, day: string, value: number): Promise<void> {
    await tx.query(
      `INSERT INTO metricas_diarias (metrica, dia, valor) VALUES ($1, $2::date, $3)
       ON CONFLICT (metrica, dia) DO UPDATE SET valor = metricas_diarias.valor + EXCLUDED.valor`,
      [metric, day, value]
    );
  }
}
