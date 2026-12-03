import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import crypto from 'crypto';
import { startEnvironment, waitFor, IntegrationEnvironment } from './environment.js';
import { SeatLockManager } from '../../domain/seat/seat-lock.js';
import { HmacTicketSigner } from '../../domain/ticket/hmac-signer.js';
import { OutboxPublisherWorker } from '../../infrastructure/messaging/outbox-publisher.js';
import { KafkaEventConsumer } from '../../infrastructure/messaging/kafka-consumer.js';
import { CloudEvent, IEventPublisher, TOPICS } from '../../infrastructure/messaging/kafka-client.js';
import { SeatReservationUseCase } from '../../application/use-cases/seat-reservation-use-case.js';
import { InventoryEventHandler } from '../../application/use-cases/inventory-event-handler.js';
import { OrdersEventHandler } from '../../application/use-cases/orders-event-handler.js';
import { CheckoutUseCase } from '../../application/use-cases/checkout-use-case.js';
import { StartPaymentUseCase } from '../../application/use-cases/start-payment-use-case.js';
import { PaymentWebhookUseCase } from '../../application/use-cases/payment-webhook-use-case.js';
import { TicketIssuanceUseCase } from '../../application/use-cases/ticket-issuance-use-case.js';
import { CheckinValidationUseCase } from '../../application/use-cases/checkin-validation-use-case.js';
import { ConflictError } from '../../application/errors.js';
import { ChargeRequest } from '../../application/payment-gateway.js';

const BUYER = '44444444-4444-4444-4444-444444444444';
const OPERATOR = '33333333-3333-3333-3333-333333333333';
const SESSION = 'cccccccc-cccc-cccc-cccc-cccccccccccc';

describe('Integração com Testcontainers: PostgreSQL, Redis e Kafka reais', () => {
  let env: IntegrationEnvironment;
  let locks: SeatLockManager;
  let reservations: SeatReservationUseCase;
  let outbox: OutboxPublisherWorker;
  const signer = new HmacTicketSigner('chave-hmac-dos-testes-de-integracao');
  const consumers: KafkaEventConsumer[] = [];
  const charges: ChargeRequest[] = [];

  async function availableSeats(count: number): Promise<string[]> {
    const { rows } = await env.db.query(
      "SELECT id FROM assentos WHERE sessao_id = $1 AND status = 'AVAILABLE' ORDER BY setor, linha, numero LIMIT $2",
      [SESSION, count]
    );
    return rows.map((r: any) => r.id);
  }

  async function publishOutbox(): Promise<number> {
    let total = 0;
    for (let i = 0; i < 5; i++) total += await outbox.processPendingEvents();
    return total;
  }

  beforeAll(async () => {
    env = await startEnvironment();
    locks = new SeatLockManager(env.locks);
    reservations = new SeatReservationUseCase(env.db, locks);
    outbox = new OutboxPublisherWorker(env.db, env.broker, 200);

    const ordersHandler = new OrdersEventHandler();
    const inventoryHandler = new InventoryEventHandler(env.db, locks);
    const issuer = new TicketIssuanceUseCase(signer);

    const definitions: [string, string[], (e: CloudEvent, tx: any) => Promise<void>][] = [
      ['orders-group', [TOPICS.RESERVATIONS], (e, tx) => ordersHandler.handle(e, tx)],
      ['inventory-group', [TOPICS.PAYMENTS, TOPICS.ORDERS], (e, tx) => inventoryHandler.handle(e, tx)],
      ['ticketing-group', [TOPICS.PAYMENTS], (e, tx) => issuer.handle(e, tx)],
    ];
    for (const [group, topics, handler] of definitions) {
      const consumer = new KafkaEventConsumer(env.broker, group);
      await consumer.startIdempotent(env.db, topics, handler);
      consumers.push(consumer);
    }
  });

  afterAll(async () => {
    await Promise.all(consumers.map((c) => c.stop().catch(() => undefined)));
    await env?.stop();
  });

  it('deve garantir zero overselling com 25 clientes disputando o mesmo assento', async () => {
    const [seatId] = await availableSeats(1);
    const users = Array.from({ length: 25 }, () => crypto.randomUUID());
    for (const id of users) {
      await env.db.query("INSERT INTO usuarios (id, nome, email, role) VALUES ($1, 'Teste', $2, 'CLIENT')", [id, `${id}@teste.com`]);
    }

    const results = await Promise.allSettled(users.map((user) => reservations.reserve(seatId, user)));

    const winners = results.filter((r) => r.status === 'fulfilled');
    expect(winners).toHaveLength(1);
    expect(results.filter((r) => r.status === 'rejected').every((r) => (r as PromiseRejectedResult).reason instanceof ConflictError)).toBe(true);

    const { rows } = await env.db.query("SELECT status, reserved_by_user_id FROM assentos WHERE id = $1", [seatId]);
    expect(rows[0].status).toBe('HELD');
    expect(await locks.getLockHolder(seatId)).toBe(rows[0].reserved_by_user_id);
  });

  it('deve manter o evento no outbox enquanto o Kafka nao confirma e publicar quando voltar', async () => {
    const failing: IEventPublisher = { publish: async () => { throw new Error('broker fora do ar'); } };
    const brokenWorker = new OutboxPublisherWorker(env.db, failing, 200);

    expect(await brokenWorker.processPendingEvents()).toBe(0);
    const { rows: pending } = await env.db.query('SELECT COUNT(*)::int AS total FROM outbox_events WHERE processed = false');
    expect(pending[0].total).toBeGreaterThan(0);

    expect(await publishOutbox()).toBeGreaterThan(0);
    const { rows: after } = await env.db.query('SELECT COUNT(*)::int AS total FROM outbox_events WHERE processed = false');
    expect(after[0].total).toBe(0);
  });

  it('deve concluir a compra ponta a ponta: reserva, pedido, pagamento, emissao e check-in', async () => {
    const seats = await availableSeats(2);
    for (const seatId of seats) await reservations.reserve(seatId, BUYER);
    await publishOutbox();

    // orders-group consome reservations.events e alimenta a projeção usada no checkout.
    await waitFor(async () => {
      const { rows } = await env.db.query("SELECT COUNT(*)::int AS total FROM reservas WHERE usuario_id = $1 AND status = 'ATIVA' AND assento_id = ANY($2)", [BUYER, seats]);
      return rows[0].total === 2;
    }, 30000, 'projeção de reservas');

    const checkout = new CheckoutUseCase(env.db);
    const order = await checkout.execute({ userId: BUYER, idempotencyKey: `it-${crypto.randomUUID()}`, seatIds: seats });
    expect(order.status).toBe('RESERVADO');
    expect(order.valorTotal).toBe(700);

    const payment = await new StartPaymentUseCase(env.db, {
      charge: async (request) => { charges.push(request); return { gatewayTransactionId: 'GW-IT-1' }; },
    }).execute({ orderId: order.orderId, userId: BUYER, metodoPagamento: 'PIX' });
    expect(charges.at(-1)?.valor).toBe(700);

    const webhook = new PaymentWebhookUseCase(env.db);
    const confirmed = await webhook.execute({ paymentId: payment.paymentId, orderId: order.orderId, gatewayTransactionId: 'GW-IT-1', status: 'APROVADO', valor: 700 });
    expect(confirmed.orderStatus).toBe('PAGO');

    const replay = await webhook.execute({ paymentId: payment.paymentId, orderId: order.orderId, gatewayTransactionId: 'GW-IT-1', status: 'APROVADO', valor: 700 });
    expect(replay.duplicate).toBe(true);

    await publishOutbox();

    // ticketing-group emite os ingressos e inventory-group marca os assentos como vendidos.
    const tickets = await waitFor(async () => {
      const { rows } = await env.db.query('SELECT id, qr_code_signature FROM ingressos WHERE pedido_id = $1', [order.orderId]);
      return rows.length === 2 ? rows : null;
    }, 30000, 'emissão de ingressos');
    await waitFor(async () => {
      const { rows } = await env.db.query("SELECT COUNT(*)::int AS total FROM assentos WHERE id = ANY($1) AND status = 'SOLD'", [seats]);
      return rows[0].total === 2;
    }, 30000, 'assentos vendidos');

    const checkin = new CheckinValidationUseCase(env.db, signer);
    const first = await checkin.execute({ qrCode: tickets[0].qr_code_signature, operadorId: OPERATOR, dispositivoId: 'CATRACA_IT' });
    const second = await checkin.execute({ qrCode: tickets[0].qr_code_signature, operadorId: OPERATOR, dispositivoId: 'CATRACA_IT' });
    expect(first.status).toBe('SUCESSO');
    expect(first.tempoProcessamentoMs).toBeLessThan(300);
    expect(second.status).toBe('INGRESSO_JA_UTILIZADO');
  });

  it('deve descartar a reentrega do mesmo evento pelo id (consumo idempotente)', async () => {
    const { rows } = await env.db.query(
      "SELECT id, aggregate_id, payload FROM outbox_events WHERE event_type = 'com.pulsepass.payment.approved' ORDER BY criado_em DESC LIMIT 1"
    );
    const original = rows[0];
    const { rows: before } = await env.db.query('SELECT COUNT(*)::int AS total FROM ingressos');

    // Mesmo id de CloudEvent publicado de novo, como acontece numa reentrega do Kafka.
    await env.broker.publish(TOPICS.PAYMENTS, original.aggregate_id, {
      specversion: '1.0', id: original.id, source: '/pulsepass/payment-service', type: 'com.pulsepass.payment.approved',
      datacontenttype: 'application/json', time: new Date().toISOString(), correlation_id: 'reentrega', data: original.payload,
    });

    await waitFor(async () => {
      const { rows: processed } = await env.db.query("SELECT COUNT(*)::int AS total FROM processed_events WHERE event_id = $1", [original.id]);
      return processed[0].total >= 2;
    }, 15000, 'registro do evento original');
    await new Promise((resolve) => setTimeout(resolve, 3000));

    const { rows: after } = await env.db.query('SELECT COUNT(*)::int AS total FROM ingressos');
    expect(after[0].total).toBe(before[0].total);
  });

  it('deve devolver o assento e expirar o pedido quando a reserva vence', async () => {
    const [seatId] = await availableSeats(1);
    await reservations.reserve(seatId, BUYER);
    await publishOutbox();
    await waitFor(async () => {
      const { rows } = await env.db.query("SELECT 1 FROM reservas WHERE assento_id = $1 AND status = 'ATIVA'", [seatId]);
      return rows.length > 0;
    }, 30000, 'projeção da reserva');

    const order = await new CheckoutUseCase(env.db).execute({ userId: BUYER, idempotencyKey: `it-exp-${crypto.randomUUID()}`, seatIds: [seatId] });

    // Simula a passagem de 10 minutos (mais a folga) movendo o prazo para o passado.
    await env.db.query("UPDATE assentos SET held_ate = NOW() - INTERVAL '1 minute' WHERE id = $1", [seatId]);
    expect(await reservations.expireOverdueHolds()).toBe(1);
    await publishOutbox();

    await waitFor(async () => {
      const { rows } = await env.db.query('SELECT status FROM pedidos WHERE id = $1', [order.orderId]);
      return rows[0].status === 'EXPIRADO';
    }, 30000, 'pedido expirado');

    const { rows } = await env.db.query('SELECT status FROM assentos WHERE id = $1', [seatId]);
    expect(rows[0].status).toBe('AVAILABLE');
    expect(await locks.isLocked(seatId)).toBe(false);
  });
});
