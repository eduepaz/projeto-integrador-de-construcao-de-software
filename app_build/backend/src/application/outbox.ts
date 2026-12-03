import crypto from 'crypto';
import { IDatabaseClient } from '../infrastructure/database/db-client.js';

export type AggregateType = 'Reservation' | 'Order' | 'Payment' | 'Ticket';

/**
 * Grava o evento de domínio na tabela outbox_events usando a transação recebida,
 * para que a mudança de estado e o evento sejam confirmados juntos.
 */
export async function appendOutboxEvent(
  tx: IDatabaseClient,
  aggregateType: AggregateType,
  aggregateId: string,
  eventType: string,
  payload: Record<string, unknown>
): Promise<string> {
  const id = crypto.randomUUID();
  await tx.query(
    `INSERT INTO outbox_events (id, aggregate_type, aggregate_id, event_type, payload, processed, criado_em)
     VALUES ($1, $2, $3, $4, $5, FALSE, NOW())`,
    [id, aggregateType, aggregateId, eventType, JSON.stringify(payload)]
  );
  return id;
}
