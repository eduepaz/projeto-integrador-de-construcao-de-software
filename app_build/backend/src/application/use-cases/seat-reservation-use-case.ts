import { IDatabaseClient } from '../../infrastructure/database/db-client.js';
import { SeatLockManager } from '../../domain/seat/seat-lock.js';
import { appendOutboxEvent } from '../outbox.js';
import { ConflictError, ValidationError } from '../errors.js';

export const HOLD_TTL_MS = 600 * 1000;
// Folga para que um pagamento aprovado no último segundo chegue ao inventário antes da devolução do assento.
export const EXPIRY_GRACE_SECONDS = 15;

export interface ReservationResult {
  seatId: string;
  sessionId: string;
  heldUntil: string;
  expiresInSeconds: number;
}

export class SeatReservationUseCase {
  constructor(
    private readonly db: IDatabaseClient,
    private readonly locks: SeatLockManager
  ) {}

  /**
   * Primeira barreira: lock atômico SET NX PX no Redis.
   * Segunda barreira: UPDATE condicional no PostgreSQL (status = 'AVAILABLE').
   * O evento reservation.created é gravado no outbox na mesma transação do UPDATE.
   */
  public async reserve(seatId: string, userId: string): Promise<ReservationResult> {
    if (!seatId) throw new ValidationError('Parâmetro seatId é obrigatório.');

    const locked = await this.locks.acquireLock(seatId, userId, HOLD_TTL_MS);
    if (!locked) {
      throw new ConflictError('ASSENTO_INDISPONIVEL', 'Este assento acabou de ser selecionado por outro cliente.');
    }

    const heldUntil = new Date(Date.now() + HOLD_TTL_MS);

    try {
      const seat = await this.db.transaction(async (tx) => {
        const { rows } = await tx.query(
          `UPDATE assentos
           SET status = 'HELD', held_ate = $2, reserved_by_user_id = $3
           WHERE id = $1 AND status = 'AVAILABLE'
           RETURNING id, sessao_id, setor, linha, numero, preco`,
          [seatId, heldUntil, userId]
        );
        if (!rows.length) {
          throw new ConflictError('ASSENTO_INDISPONIVEL', 'Este assento não está mais disponível.');
        }

        const row = rows[0];
        await appendOutboxEvent(tx, 'Reservation', seatId, 'com.pulsepass.reservation.created', {
          seat_id: seatId,
          session_id: row.sessao_id,
          user_id: userId,
          setor: row.setor,
          linha: row.linha,
          numero: row.numero,
          preco: Number(row.preco),
          held_until: heldUntil.toISOString(),
        });
        return row;
      });

      return {
        seatId,
        sessionId: seat.sessao_id,
        heldUntil: heldUntil.toISOString(),
        expiresInSeconds: HOLD_TTL_MS / 1000,
      };
    } catch (err) {
      await this.locks.releaseLock(seatId, userId);
      throw err;
    }
  }

  /**
   * Devolução feita pelo próprio cliente. Só quem segura a reserva consegue liberar.
   */
  public async release(seatId: string, userId: string): Promise<void> {
    const released = await this.db.transaction(async (tx) => this.releaseHeldSeats(tx, [seatId], userId, 'CANCELADO_PELO_CLIENTE'));
    if (!released.length) {
      throw new ConflictError('RESERVA_INEXISTENTE', 'Não existe reserva ativa sua para este assento.');
    }
    await this.locks.releaseLock(seatId, userId);
  }

  /**
   * Devolve na transação recebida os assentos HELD do usuário e grava reservation.released no outbox.
   */
  public async releaseHeldSeats(tx: IDatabaseClient, seatIds: string[], userId: string, reason: string): Promise<string[]> {
    const { rows } = await tx.query(
      `UPDATE assentos
       SET status = 'AVAILABLE', held_ate = NULL, reserved_by_user_id = NULL
       WHERE id = ANY($1) AND status = 'HELD' AND reserved_by_user_id = $2
       RETURNING id, sessao_id`,
      [seatIds, userId]
    );

    for (const row of rows) {
      await appendOutboxEvent(tx, 'Reservation', row.id, 'com.pulsepass.reservation.released', {
        seat_id: row.id,
        session_id: row.sessao_id,
        user_id: userId,
        reason,
      });
    }
    return rows.map((r: any) => r.id);
  }

  /**
   * Executado periodicamente pelo worker de expiração. SKIP LOCKED permite várias réplicas em paralelo.
   */
  public async expireOverdueHolds(): Promise<number> {
    const expired = await this.db.transaction(async (tx) => {
      const { rows } = await tx.query(
        `SELECT id, sessao_id, reserved_by_user_id
         FROM assentos
         WHERE status = 'HELD' AND held_ate < NOW() - ($1 || ' seconds')::interval
         ORDER BY held_ate
         LIMIT 100
         FOR UPDATE SKIP LOCKED`,
        [String(EXPIRY_GRACE_SECONDS)]
      );

      for (const row of rows) {
        await tx.query(
          `UPDATE assentos SET status = 'AVAILABLE', held_ate = NULL, reserved_by_user_id = NULL WHERE id = $1`,
          [row.id]
        );
        await appendOutboxEvent(tx, 'Reservation', row.id, 'com.pulsepass.reservation.expired', {
          seat_id: row.id,
          session_id: row.sessao_id,
          user_id: row.reserved_by_user_id,
          reason: 'TTL_10_MINUTOS',
        });
      }
      return rows;
    });

    for (const row of expired) {
      await this.locks.releaseLock(row.id, row.reserved_by_user_id);
    }
    return expired.length;
  }
}
