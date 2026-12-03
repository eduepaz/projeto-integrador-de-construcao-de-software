import { IDatabaseClient } from '../../infrastructure/database/db-client.js';
import { CloudEvent } from '../../infrastructure/messaging/kafka-client.js';
import { closeOrder } from './order-lifecycle.js';
import { OPEN_ORDER_STATUSES } from './checkout-use-case.js';

/**
 * Consumidor de reservations.events do serviço de pedidos.
 * Mantém a projeção local de reservas e encerra pedidos cujas reservas foram devolvidas.
 */
export class OrdersEventHandler {
  public async handle(event: CloudEvent, tx: IDatabaseClient): Promise<void> {
    const data = event.data || {};

    switch (event.type) {
      case 'com.pulsepass.reservation.created':
        await tx.query(
          `INSERT INTO reservas (assento_id, usuario_id, sessao_id, setor, linha, numero, preco, held_until, status, atualizado_em)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'ATIVA', NOW())
           ON CONFLICT (assento_id) DO UPDATE SET
             usuario_id = EXCLUDED.usuario_id, sessao_id = EXCLUDED.sessao_id, setor = EXCLUDED.setor,
             linha = EXCLUDED.linha, numero = EXCLUDED.numero, preco = EXCLUDED.preco,
             held_until = EXCLUDED.held_until, status = 'ATIVA', atualizado_em = NOW()`,
          [data.seat_id, data.user_id, data.session_id, data.setor, data.linha, data.numero, data.preco, data.held_until]
        );
        return;

      case 'com.pulsepass.reservation.released':
      case 'com.pulsepass.reservation.expired': {
        const expired = event.type.endsWith('expired');
        await tx.query(
          `UPDATE reservas SET status = $3, atualizado_em = NOW()
           WHERE assento_id = $1 AND usuario_id = $2 AND status = 'ATIVA'`,
          [data.seat_id, data.user_id, expired ? 'EXPIRADA' : 'LIBERADA']
        );

        const { rows: orders } = await tx.query(
          `SELECT p.id, p.usuario_id, p.status, p.expires_at
           FROM pedidos p JOIN itens_pedido i ON i.pedido_id = p.id
           WHERE i.assento_id = $1 AND p.usuario_id = $2 AND p.status = ANY($3)
           FOR UPDATE OF p`,
          [data.seat_id, data.user_id, OPEN_ORDER_STATUSES]
        );
        for (const order of orders) {
          await closeOrder(
            tx,
            order,
            expired ? 'EXPIRADO' : 'CANCELADO',
            expired ? 'Reserva de 10 minutos expirou no inventário' : 'Reserva liberada no inventário'
          );
        }
        return;
      }

      default:
        return;
    }
  }
}
