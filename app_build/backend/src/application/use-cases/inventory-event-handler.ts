import { IDatabaseClient } from '../../infrastructure/database/db-client.js';
import { CloudEvent } from '../../infrastructure/messaging/kafka-client.js';
import { SeatLockManager } from '../../domain/seat/seat-lock.js';
import { SeatReservationUseCase } from './seat-reservation-use-case.js';

/**
 * Reage a eventos de pedidos e pagamentos para manter o estado dos assentos.
 */
export class InventoryEventHandler {
  private readonly reservations: SeatReservationUseCase;

  constructor(db: IDatabaseClient, private readonly locks: SeatLockManager) {
    this.reservations = new SeatReservationUseCase(db, locks);
  }

  public async handle(event: CloudEvent, tx: IDatabaseClient): Promise<void> {
    const data = event.data || {};
    const seatIds: string[] = data.seat_ids || [];
    if (!seatIds.length) return;

    if (event.type === 'com.pulsepass.payment.approved') {
      await this.markSold(tx, seatIds, data.user_id);
      return;
    }

    if (event.type === 'com.pulsepass.order.cancelled' || event.type === 'com.pulsepass.order.expired') {
      const reason = event.type.endsWith('cancelled') ? 'PEDIDO_CANCELADO' : 'PEDIDO_EXPIRADO';
      await this.reservations.releaseHeldSeats(tx, seatIds, data.user_id, reason);
      for (const seatId of seatIds) {
        await this.locks.releaseLock(seatId, data.user_id);
      }
    }
  }

  private async markSold(tx: IDatabaseClient, seatIds: string[], userId: string): Promise<void> {
    const { rows } = await tx.query(
      `UPDATE assentos
       SET status = 'SOLD', held_ate = NULL
       WHERE id = ANY($1) AND reserved_by_user_id = $2 AND status = 'HELD'
       RETURNING id, lote_id`,
      [seatIds, userId]
    );

    if (rows.length !== seatIds.length) {
      console.error(`[Inventário] Pagamento aprovado para assentos que não estavam reservados pelo comprador: ${seatIds.join(', ')}`);
    }

    const soldByLot = new Map<string, number>();
    for (const row of rows) {
      if (row.lote_id) soldByLot.set(row.lote_id, (soldByLot.get(row.lote_id) || 0) + 1);
    }
    for (const [lotId, count] of soldByLot) {
      await tx.query('UPDATE lotes SET ingressos_vendidos = ingressos_vendidos + $2 WHERE id = $1', [lotId, count]);
    }

    for (const row of rows) {
      await this.locks.releaseLock(row.id, userId, true);
    }
  }
}
