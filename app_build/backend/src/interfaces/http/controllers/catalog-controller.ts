import { Request, Response } from 'express';
import { db } from '../../../infrastructure/database/db-client.js';
import { redisClient } from '../../../infrastructure/cache/redis-client.js';
import { SeatLockManager } from '../../../domain/seat/seat-lock.js';
import { SeatReservationUseCase } from '../../../application/use-cases/seat-reservation-use-case.js';
import { wsGateway } from '../../../infrastructure/websocket/ws-server.js';
import { sendError } from '../http-error.js';

export class CatalogController {
  private reservations = new SeatReservationUseCase(db, new SeatLockManager(redisClient));

  public async getEvents(_req: Request, res: Response): Promise<void> {
    const { rows } = await db.query('SELECT * FROM eventos WHERE status = $1', ['PUBLICADO']);
    res.json({ data: rows });
  }

  public async getSeats(req: Request, res: Response): Promise<void> {
    const { sessionId } = req.params;
    const { rows } = await db.query(
      `SELECT id, sessao_id, lote_id, setor, linha, numero, preco, status, held_ate, reserved_by_user_id
       FROM assentos WHERE sessao_id = $1
       ORDER BY setor, linha, numero`,
      [sessionId]
    );
    res.json({ data: rows });
  }

  public async reserveSeat(req: Request, res: Response): Promise<void> {
    try {
      const result = await this.reservations.reserve(req.body.seatId, req.user!.id);
      wsGateway.broadcast('SEAT_LOCKED', { seatId: result.seatId, userId: req.user!.id, expiresInSeconds: result.expiresInSeconds });
      res.json({
        success: true,
        ...result,
        message: 'Reserva confirmada. Você tem 10 minutos para concluir o pagamento.',
      });
    } catch (err) {
      sendError(res, err);
    }
  }

  public async releaseSeat(req: Request, res: Response): Promise<void> {
    try {
      await this.reservations.release(req.body.seatId, req.user!.id);
      wsGateway.broadcast('SEAT_RELEASED', { seatId: req.body.seatId });
      res.json({ success: true, message: 'Reserva do assento liberada.' });
    } catch (err) {
      sendError(res, err);
    }
  }
}
