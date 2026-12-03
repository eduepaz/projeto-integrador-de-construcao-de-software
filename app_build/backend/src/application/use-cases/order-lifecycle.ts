import { IDatabaseClient } from '../../infrastructure/database/db-client.js';
import { OrderStateMachine, InvalidStateTransitionError, OrderStatus } from '../../domain/order/order-fsm.js';
import { appendOutboxEvent } from '../outbox.js';
import { ConflictError } from '../errors.js';

/**
 * Encerra um pedido em aberto (CANCELADO ou EXPIRADO) usando a FSM e grava o evento no outbox.
 * Um pedido já vencido sempre termina como EXPIRADO, mesmo que o pedido de encerramento seja um cancelamento.
 */
export async function closeOrder(
  tx: IDatabaseClient,
  order: { id: string; usuario_id: string; status: OrderStatus; expires_at: Date | string },
  target: 'CANCELADO' | 'EXPIRADO',
  reason: string
): Promise<OrderStatus> {
  const fsm = new OrderStateMachine(order.status, new Date(order.expires_at));
  try {
    if (target === 'EXPIRADO' || fsm.isExpired()) {
      fsm.expire(reason);
    } else {
      fsm.cancel(reason);
    }
  } catch (err) {
    if (err instanceof InvalidStateTransitionError) {
      throw new ConflictError('TRANSICAO_INVALIDA', err.message);
    }
    throw err;
  }

  await tx.query('UPDATE pedidos SET status = $1, atualizado_em = NOW() WHERE id = $2', [fsm.status, order.id]);

  const { rows: items } = await tx.query('SELECT assento_id FROM itens_pedido WHERE pedido_id = $1', [order.id]);
  const eventType = fsm.status === 'EXPIRADO' ? 'com.pulsepass.order.expired' : 'com.pulsepass.order.cancelled';
  await appendOutboxEvent(tx, 'Order', order.id, eventType, {
    order_id: order.id,
    user_id: order.usuario_id,
    status: fsm.status,
    reason,
    seat_ids: items.map((i: any) => i.assento_id),
  });

  return fsm.status;
}
