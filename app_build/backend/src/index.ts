import http from 'http';
import { createApp } from './app.js';
import { ENV } from './config/env.js';
import { wsGateway } from './infrastructure/websocket/ws-server.js';
import { OutboxPublisherWorker } from './infrastructure/messaging/outbox-publisher.js';
import { db } from './infrastructure/database/db-client.js';
import { eventBroker, TOPICS } from './infrastructure/messaging/kafka-client.js';
import { KafkaEventConsumer } from './infrastructure/messaging/kafka-consumer.js';
import { IntervalJob } from './infrastructure/scheduling/interval-job.js';
import { redisClient } from './infrastructure/cache/redis-client.js';
import { SeatLockManager } from './domain/seat/seat-lock.js';
import { SeatReservationUseCase } from './application/use-cases/seat-reservation-use-case.js';
import { InventoryEventHandler } from './application/use-cases/inventory-event-handler.js';
import { OrdersEventHandler } from './application/use-cases/orders-event-handler.js';
import { TicketIssuanceUseCase } from './application/use-cases/ticket-issuance-use-case.js';
import { NotificationDispatcher } from './application/use-cases/notification-dispatcher.js';
import { SmtpEmailSender } from './infrastructure/notification/email-sender.js';
import { renderTicketPdf } from './infrastructure/pdf/ticket-pdf.js';
import { mapEventToDeliveries } from './application/realtime-routing.js';
import { AnalyticsEventHandler } from './application/use-cases/analytics-event-handler.js';
import { verifyAccessToken } from './application/middleware/auth-middleware.js';
import os from 'os';

const app = createApp();
const server = http.createServer(app);

// Inicializa o Gateway WebSocket para telemetria e updates de assentos
wsGateway.initialize(server, verifyAccessToken);

// Inicializa o Outbox Publisher Worker em segundo plano (SELECT FOR UPDATE SKIP LOCKED)
const outboxWorker = new OutboxPublisherWorker(db, eventBroker, ENV.OUTBOX_POLL_MS);
outboxWorker.start();

const seatLocks = new SeatLockManager(redisClient);
const seatReservations = new SeatReservationUseCase(db, seatLocks);
const holdExpiryJob = new IntervalJob('SeatHoldExpiryWorker', () => seatReservations.expireOverdueHolds(), 5000);
holdExpiryJob.start();

const inventoryHandler = new InventoryEventHandler(db, seatLocks);
const inventoryConsumer = new KafkaEventConsumer(eventBroker, 'inventory-group');
inventoryConsumer
  .startIdempotent(db, [TOPICS.PAYMENTS, TOPICS.ORDERS], (event, tx) => inventoryHandler.handle(event, tx))
  .catch((err) => console.error('Falha ao iniciar consumidor do inventário:', err));

const ordersHandler = new OrdersEventHandler();
const ordersConsumer = new KafkaEventConsumer(eventBroker, 'orders-group');
ordersConsumer
  .startIdempotent(db, [TOPICS.RESERVATIONS], (event, tx) => ordersHandler.handle(event, tx))
  .catch((err) => console.error('Falha ao iniciar consumidor de pedidos:', err));

const ticketIssuer = new TicketIssuanceUseCase();
const ticketingConsumer = new KafkaEventConsumer(eventBroker, 'ticketing-group');
ticketingConsumer
  .startIdempotent(db, [TOPICS.PAYMENTS], (event, tx) => ticketIssuer.handle(event, tx))
  .catch((err) => console.error('Falha ao iniciar consumidor de emissão:', err));

const notificationDispatcher = new NotificationDispatcher(new SmtpEmailSender(), renderTicketPdf);
const notificationConsumer = new KafkaEventConsumer(eventBroker, 'notification-group');
notificationConsumer
  .startIdempotent(db, [TOPICS.PAYMENTS, TOPICS.TICKETS], (event, tx) => notificationDispatcher.handle(event, tx))
  .catch((err) => console.error('Falha ao iniciar consumidor de notificações:', err));

const analyticsHandler = new AnalyticsEventHandler();
const analyticsConsumer = new KafkaEventConsumer(eventBroker, 'analytics-group');
analyticsConsumer
  .startIdempotent(db, Object.values(TOPICS), (event, tx) => analyticsHandler.handle(event, tx))
  .catch((err) => console.error('Falha ao iniciar consumidor de analytics:', err));

// Cada réplica do gateway WebSocket usa um grupo próprio para receber todos os eventos, sem histórico.
const realtimeConsumer = new KafkaEventConsumer(eventBroker, `realtime-${os.hostname()}`);
realtimeConsumer
  .start(
    [TOPICS.RESERVATIONS, TOPICS.ORDERS, TOPICS.PAYMENTS, TOPICS.TICKETS],
    async (event) => mapEventToDeliveries(event).forEach((d) => wsGateway.deliver(d)),
    false
  )
  .catch((err) => console.error('Falha ao iniciar consumidor de tempo real:', err));

const PORT = ENV.PORT;

server.listen(PORT, () => {
  console.log(`
=====================================================
🚀 PulsePass Backend v2.0.0 Online!
📍 API HTTP:        http://localhost:${PORT}/api/v1
🔍 Healthcheck:     http://localhost:${PORT}/health
🔌 WebSocket Gateway: ws://localhost:${PORT}/ws
📦 Modo de Execução: ${ENV.NODE_ENV}
=====================================================
  `);
});

process.on('SIGTERM', async () => {
  console.log('Finalizando serviços com segurança (SIGTERM)...');
  outboxWorker.stop();
  holdExpiryJob.stop();
  await inventoryConsumer.stop();
  await ordersConsumer.stop();
  await ticketingConsumer.stop();
  await notificationConsumer.stop();
  await realtimeConsumer.stop();
  await analyticsConsumer.stop();
  await db.close();
  server.close(() => process.exit(0));
});

process.on('SIGINT', async () => {
  console.log('Finalizando serviços com segurança (SIGINT)...');
  outboxWorker.stop();
  holdExpiryJob.stop();
  await inventoryConsumer.stop();
  await ordersConsumer.stop();
  await ticketingConsumer.stop();
  await notificationConsumer.stop();
  await realtimeConsumer.stop();
  await analyticsConsumer.stop();
  await db.close();
  server.close(() => process.exit(0));
});
