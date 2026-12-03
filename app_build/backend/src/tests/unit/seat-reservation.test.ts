import { describe, it, expect } from 'vitest';
import { FakeDb, FakeRedis } from './helpers/fakes.js';
import { SeatLockManager } from '../../domain/seat/seat-lock.js';
import { SeatReservationUseCase } from '../../application/use-cases/seat-reservation-use-case.js';
import { InventoryEventHandler } from '../../application/use-cases/inventory-event-handler.js';
import { ConflictError } from '../../application/errors.js';
import { CloudEvent } from '../../infrastructure/messaging/kafka-client.js';

const SEAT = '00000000-0000-0000-0000-0000000000a1';
const ALICE = 'user-alice';
const BOB = 'user-bob';

const seatRow = { id: SEAT, sessao_id: 'sessao-1', setor: 'Pista', linha: 'A', numero: 1, preco: '350.00' };

function setup() {
  const db = new FakeDb();
  const redis = new FakeRedis();
  const locks = new SeatLockManager(redis);
  return { db, redis, locks, useCase: new SeatReservationUseCase(db, locks) };
}

function event(type: string, data: any): CloudEvent {
  return { specversion: '1.0', id: 'evt', source: '/test', type, datacontenttype: 'application/json', time: '', correlation_id: 'c', data };
}

describe('SeatReservationUseCase (Inventário e Zero Overselling)', () => {
  it('deve reservar o assento, gravar HELD e publicar reservation.created no outbox', async () => {
    const { db, locks, useCase } = setup();
    db.on("update assentos set status = 'held'", [seatRow]);

    const result = await useCase.reserve(SEAT, ALICE);

    expect(result.seatId).toBe(SEAT);
    expect(result.expiresInSeconds).toBe(600);
    expect(await locks.getLockHolder(SEAT)).toBe(ALICE);

    const [evt] = db.outboxEvents();
    expect(evt.type).toBe('com.pulsepass.reservation.created');
    expect(evt.aggregateType).toBe('Reservation');
    expect(evt.payload.user_id).toBe(ALICE);
    expect(evt.payload.preco).toBe(350);
  });

  it('deve rejeitar quando outro cliente ja segura o lock no Redis', async () => {
    const { db, locks, useCase } = setup();
    await locks.acquireLock(SEAT, BOB);

    await expect(useCase.reserve(SEAT, ALICE)).rejects.toBeInstanceOf(ConflictError);
    expect(db.executed('update assentos')).toHaveLength(0);
  });

  it('deve rejeitar e soltar o lock quando o banco nao tem o assento disponivel', async () => {
    const { db, locks, useCase } = setup();
    db.on("update assentos set status = 'held'", []);

    await expect(useCase.reserve(SEAT, ALICE)).rejects.toBeInstanceOf(ConflictError);
    expect(await locks.isLocked(SEAT)).toBe(false);
    expect(db.outboxEvents()).toHaveLength(0);
  });

  it('deve liberar a reserva do proprio cliente e publicar reservation.released', async () => {
    const { db, locks, useCase } = setup();
    await locks.acquireLock(SEAT, ALICE);
    db.on("update assentos set status = 'available'", [{ id: SEAT, sessao_id: 'sessao-1' }]);

    await useCase.release(SEAT, ALICE);

    expect(await locks.isLocked(SEAT)).toBe(false);
    expect(db.outboxEvents()[0].type).toBe('com.pulsepass.reservation.released');
  });

  it('deve recusar liberacao de quem nao segura a reserva', async () => {
    const { db, useCase } = setup();
    db.on("update assentos set status = 'available'", []);

    await expect(useCase.release(SEAT, BOB)).rejects.toBeInstanceOf(ConflictError);
  });

  it('deve expirar reservas vencidas, devolver o assento e publicar reservation.expired', async () => {
    const { db, locks, useCase } = setup();
    await locks.acquireLock(SEAT, ALICE);
    db.on('for update skip locked', [{ id: SEAT, sessao_id: 'sessao-1', reserved_by_user_id: ALICE }]);

    const count = await useCase.expireOverdueHolds();

    expect(count).toBe(1);
    expect(db.executed("update assentos set status = 'available'")).toHaveLength(1);
    expect(db.outboxEvents()[0].type).toBe('com.pulsepass.reservation.expired');
    expect(await locks.isLocked(SEAT)).toBe(false);
  });
});

describe('InventoryEventHandler (consumidor do inventário)', () => {
  it('deve marcar os assentos como vendidos e somar no lote quando o pagamento e aprovado', async () => {
    const { db, locks } = setup();
    await locks.acquireLock(SEAT, ALICE);
    db.on("set status = 'sold'", [{ id: SEAT, lote_id: 'lote-1' }]);
    const handler = new InventoryEventHandler(db, locks);

    await handler.handle(event('com.pulsepass.payment.approved', { seat_ids: [SEAT], user_id: ALICE }), db);

    const lotUpdate = db.executed('update lotes');
    expect(lotUpdate).toHaveLength(1);
    expect(lotUpdate[0].params).toEqual(['lote-1', 1]);
    expect(await locks.isLocked(SEAT)).toBe(false);
  });

  it('deve devolver os assentos quando o pedido expira', async () => {
    const { db, locks } = setup();
    db.on("update assentos set status = 'available'", [{ id: SEAT, sessao_id: 'sessao-1' }]);
    const handler = new InventoryEventHandler(db, locks);

    await handler.handle(event('com.pulsepass.order.expired', { seat_ids: [SEAT], user_id: ALICE }), db);

    const [evt] = db.outboxEvents();
    expect(evt.type).toBe('com.pulsepass.reservation.released');
    expect(evt.payload.reason).toBe('PEDIDO_EXPIRADO');
  });

  it('deve ignorar eventos sem assentos', async () => {
    const { db, locks } = setup();
    const handler = new InventoryEventHandler(db, locks);

    await handler.handle(event('com.pulsepass.order.created', {}), db);

    expect(db.calls).toHaveLength(0);
  });
});
