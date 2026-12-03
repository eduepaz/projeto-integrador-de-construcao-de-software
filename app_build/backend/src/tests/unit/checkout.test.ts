import { describe, it, expect } from 'vitest';
import { FakeDb } from './helpers/fakes.js';
import { CheckoutUseCase } from '../../application/use-cases/checkout-use-case.js';
import { CancelOrderUseCase } from '../../application/use-cases/cancel-order-use-case.js';
import { OrdersEventHandler } from '../../application/use-cases/orders-event-handler.js';
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '../../application/errors.js';
import { CloudEvent } from '../../infrastructure/messaging/kafka-client.js';

const ALICE = 'user-alice';
const SEAT_A = 'seat-a';
const SEAT_B = 'seat-b';
const inFiveMinutes = () => new Date(Date.now() + 5 * 60 * 1000);
const inEightMinutes = () => new Date(Date.now() + 8 * 60 * 1000);

function event(type: string, data: any): CloudEvent {
  return { specversion: '1.0', id: 'evt', source: '/test', type, datacontenttype: 'application/json', time: '', correlation_id: 'c', data };
}

describe('CheckoutUseCase (pedido a partir da projecao de reservas)', () => {
  it('deve criar pedido RESERVADO com preco do servidor e expiracao da reserva mais antiga', async () => {
    const db = new FakeDb();
    const first = inFiveMinutes();
    db.on('from reservas', [
      { assento_id: SEAT_A, preco: '350.00', held_until: first },
      { assento_id: SEAT_B, preco: '850.00', held_until: inEightMinutes() },
    ]);

    const result = await new CheckoutUseCase(db).execute({ userId: ALICE, idempotencyKey: 'k1', seatIds: [SEAT_A, SEAT_B] });

    expect(result.status).toBe('RESERVADO');
    expect(result.valorTotal).toBe(1200);
    expect(result.expiresAt).toBe(first.toISOString());
    expect(db.executed('insert into itens_pedido')).toHaveLength(2);

    const [evt] = db.outboxEvents();
    expect(evt.type).toBe('com.pulsepass.order.created');
    expect(evt.payload.seat_ids).toEqual([SEAT_A, SEAT_B]);
  });

  it('deve recusar quando a reserva nao existe na projecao', async () => {
    const db = new FakeDb();
    db.on('from reservas', []);

    await expect(
      new CheckoutUseCase(db).execute({ userId: ALICE, idempotencyKey: 'k2', seatIds: [SEAT_A] })
    ).rejects.toMatchObject({ code: 'RESERVA_NAO_ENCONTRADA' });
    expect(db.executed('insert into pedidos')).toHaveLength(0);
  });

  it('deve recusar quando ja existe pedido em aberto para o assento', async () => {
    const db = new FakeDb();
    db.on('from reservas', [{ assento_id: SEAT_A, preco: '350.00', held_until: inFiveMinutes() }]);
    db.on('join pedidos p on p.id = i.pedido_id', [{ assento_id: SEAT_A }]);

    await expect(
      new CheckoutUseCase(db).execute({ userId: ALICE, idempotencyKey: 'k3', seatIds: [SEAT_A] })
    ).rejects.toMatchObject({ code: 'PEDIDO_EM_ANDAMENTO' });
  });

  it('deve devolver o mesmo pedido quando a Idempotency-Key ja foi usada pelo mesmo usuario', async () => {
    const db = new FakeDb();
    db.on('where idempotency_key = $1', [
      { id: 'ord-1', usuario_id: ALICE, valor_total: '350.00', status: 'RESERVADO', expires_at: inFiveMinutes() },
    ]);

    const result = await new CheckoutUseCase(db).execute({ userId: ALICE, idempotencyKey: 'k4', seatIds: [SEAT_A] });

    expect(result.orderId).toBe('ord-1');
    expect(db.executed('insert into pedidos')).toHaveLength(0);
  });

  it('deve recusar Idempotency-Key usada por outro usuario', async () => {
    const db = new FakeDb();
    db.on('where idempotency_key = $1', [
      { id: 'ord-1', usuario_id: 'outro', valor_total: '350.00', status: 'RESERVADO', expires_at: inFiveMinutes() },
    ]);

    await expect(
      new CheckoutUseCase(db).execute({ userId: ALICE, idempotencyKey: 'k5', seatIds: [SEAT_A] })
    ).rejects.toBeInstanceOf(ConflictError);
  });

  it('deve exigir ao menos um assento', async () => {
    await expect(
      new CheckoutUseCase(new FakeDb()).execute({ userId: ALICE, idempotencyKey: 'k6', seatIds: [] })
    ).rejects.toBeInstanceOf(ValidationError);
  });
});

describe('CancelOrderUseCase', () => {
  it('deve cancelar pedido do proprio cliente e publicar order.cancelled', async () => {
    const db = new FakeDb();
    db.on('from pedidos where id = $1 for update', [{ id: 'ord-1', usuario_id: ALICE, status: 'RESERVADO', expires_at: inFiveMinutes() }]);
    db.on('from itens_pedido', [{ assento_id: SEAT_A }]);

    const result = await new CancelOrderUseCase(db).execute('ord-1', ALICE);

    expect(result.status).toBe('CANCELADO');
    const [evt] = db.outboxEvents();
    expect(evt.type).toBe('com.pulsepass.order.cancelled');
    expect(evt.payload.seat_ids).toEqual([SEAT_A]);
  });

  it('deve impedir cancelamento de pedido de outro usuario', async () => {
    const db = new FakeDb();
    db.on('from pedidos where id = $1 for update', [{ id: 'ord-1', usuario_id: 'outro', status: 'RESERVADO', expires_at: inFiveMinutes() }]);

    await expect(new CancelOrderUseCase(db).execute('ord-1', ALICE)).rejects.toBeInstanceOf(ForbiddenError);
  });

  it('deve recusar cancelamento de pedido ja pago', async () => {
    const db = new FakeDb();
    db.on('from pedidos where id = $1 for update', [{ id: 'ord-1', usuario_id: ALICE, status: 'PAGO', expires_at: inFiveMinutes() }]);

    await expect(new CancelOrderUseCase(db).execute('ord-1', ALICE)).rejects.toMatchObject({ code: 'TRANSICAO_INVALIDA' });
  });

  it('deve retornar 404 para pedido inexistente', async () => {
    await expect(new CancelOrderUseCase(new FakeDb()).execute('x', ALICE)).rejects.toBeInstanceOf(NotFoundError);
  });
});

describe('OrdersEventHandler (consumidor de reservations.events)', () => {
  it('deve gravar a reserva na projecao local', async () => {
    const db = new FakeDb();
    await new OrdersEventHandler().handle(
      event('com.pulsepass.reservation.created', { seat_id: SEAT_A, user_id: ALICE, session_id: 's1', setor: 'Pista', linha: 'A', numero: 1, preco: 350, held_until: inFiveMinutes().toISOString() }),
      db
    );

    const [upsert] = db.executed('insert into reservas');
    expect(upsert.sql).toContain('on conflict (assento_id) do update');
    expect(upsert.params[0]).toBe(SEAT_A);
  });

  it('deve expirar o pedido em aberto quando a reserva expira no inventario', async () => {
    const db = new FakeDb();
    db.on('for update of p', [{ id: 'ord-1', usuario_id: ALICE, status: 'RESERVADO', expires_at: inFiveMinutes() }]);
    db.on('from itens_pedido', [{ assento_id: SEAT_A }, { assento_id: SEAT_B }]);

    await new OrdersEventHandler().handle(event('com.pulsepass.reservation.expired', { seat_id: SEAT_A, user_id: ALICE }), db);

    expect(db.executed('update pedidos set status')[0].params).toEqual(['EXPIRADO', 'ord-1']);
    const [evt] = db.outboxEvents();
    expect(evt.type).toBe('com.pulsepass.order.expired');
    expect(evt.payload.seat_ids).toEqual([SEAT_A, SEAT_B]);
  });

  it('deve cancelar o pedido em aberto quando a reserva e liberada', async () => {
    const db = new FakeDb();
    db.on('for update of p', [{ id: 'ord-2', usuario_id: ALICE, status: 'AGUARDANDO_PAGAMENTO', expires_at: inFiveMinutes() }]);

    await new OrdersEventHandler().handle(event('com.pulsepass.reservation.released', { seat_id: SEAT_A, user_id: ALICE }), db);

    expect(db.outboxEvents()[0].type).toBe('com.pulsepass.order.cancelled');
  });

  it('deve ignorar outros tipos de evento', async () => {
    const db = new FakeDb();
    await new OrdersEventHandler().handle(event('com.pulsepass.ticket.issued', {}), db);
    expect(db.calls).toHaveLength(0);
  });
});
