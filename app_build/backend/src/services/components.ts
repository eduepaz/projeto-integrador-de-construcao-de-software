import os from 'os';
import { db } from '../infrastructure/database/db-client.js';
import { redisClient } from '../infrastructure/cache/redis-client.js';
import { eventBroker, TOPICS } from '../infrastructure/messaging/kafka-client.js';
import { KafkaEventConsumer, TransactionalEventHandler } from '../infrastructure/messaging/kafka-consumer.js';
import { OutboxPublisherWorker } from '../infrastructure/messaging/outbox-publisher.js';
import { IntervalJob } from '../infrastructure/scheduling/interval-job.js';
import { wsGateway } from '../infrastructure/websocket/ws-server.js';
import { SmtpEmailSender } from '../infrastructure/notification/email-sender.js';
import { renderTicketPdf } from '../infrastructure/pdf/ticket-pdf.js';
import { SeatLockManager } from '../domain/seat/seat-lock.js';
import { AggregateType } from '../application/outbox.js';
import { SeatReservationUseCase } from '../application/use-cases/seat-reservation-use-case.js';
import { InventoryEventHandler } from '../application/use-cases/inventory-event-handler.js';
import { OrdersEventHandler } from '../application/use-cases/orders-event-handler.js';
import { TicketIssuanceUseCase } from '../application/use-cases/ticket-issuance-use-case.js';
import { NotificationDispatcher } from '../application/use-cases/notification-dispatcher.js';
import { AnalyticsEventHandler } from '../application/use-cases/analytics-event-handler.js';
import { mapEventToDeliveries } from '../application/realtime-routing.js';
import { ENV } from '../config/env.js';

/**
 * Peça de execução em segundo plano de um serviço (worker do outbox, job periódico ou consumidor Kafka).
 */
export interface Component {
  name: string;
  start(): Promise<void>;
  stop(): Promise<void>;
}

const seatLocks = new SeatLockManager(redisClient);

/**
 * Cada serviço publica apenas os eventos dos agregados que ele próprio grava no outbox.
 */
export function outboxPublisher(aggregates: AggregateType[]): Component {
  const worker = new OutboxPublisherWorker(db, eventBroker, ENV.OUTBOX_POLL_MS, aggregates);
  return {
    name: `outbox(${aggregates.join(',')})`,
    start: async () => worker.start(),
    stop: async () => worker.stop(),
  };
}

export function seatHoldExpiryJob(): Component {
  const reservations = new SeatReservationUseCase(db, seatLocks);
  const job = new IntervalJob('SeatHoldExpiryWorker', () => reservations.expireOverdueHolds(), 5000);
  return { name: 'seat-hold-expiry', start: async () => job.start(), stop: async () => job.stop() };
}

function idempotentConsumer(groupId: string, topics: string[], handler: TransactionalEventHandler): Component {
  const consumer = new KafkaEventConsumer(eventBroker, groupId);
  return {
    name: groupId,
    start: () => withRetry(groupId, () => consumer.startIdempotent(db, topics, handler)),
    stop: () => consumer.stop(),
  };
}

export function inventoryConsumer(): Component {
  const handler = new InventoryEventHandler(db, seatLocks);
  return idempotentConsumer('inventory-group', [TOPICS.PAYMENTS, TOPICS.ORDERS], (e, tx) => handler.handle(e, tx));
}

export function ordersConsumer(): Component {
  const handler = new OrdersEventHandler();
  return idempotentConsumer('orders-group', [TOPICS.RESERVATIONS], (e, tx) => handler.handle(e, tx));
}

export function ticketingConsumer(): Component {
  const issuer = new TicketIssuanceUseCase();
  return idempotentConsumer('ticketing-group', [TOPICS.PAYMENTS], (e, tx) => issuer.handle(e, tx));
}

export function notificationConsumer(): Component {
  const dispatcher = new NotificationDispatcher(new SmtpEmailSender(), renderTicketPdf);
  return idempotentConsumer('notification-group', [TOPICS.PAYMENTS, TOPICS.TICKETS], (e, tx) => dispatcher.handle(e, tx));
}

export function analyticsConsumer(): Component {
  const handler = new AnalyticsEventHandler();
  return idempotentConsumer('analytics-group', Object.values(TOPICS), (e, tx) => handler.handle(e, tx));
}

/**
 * Cada réplica do gateway WebSocket usa um grupo próprio para receber todos os eventos, sem histórico.
 */
export function realtimeBridge(): Component {
  const groupId = `realtime-${os.hostname()}`;
  const consumer = new KafkaEventConsumer(eventBroker, groupId);
  return {
    name: groupId,
    start: () =>
      withRetry(groupId, () =>
        consumer.start(
          [TOPICS.RESERVATIONS, TOPICS.ORDERS, TOPICS.PAYMENTS, TOPICS.TICKETS],
          async (event) => mapEventToDeliveries(event).forEach((d) => wsGateway.deliver(d)),
          false
        )
      ),
    stop: () => consumer.stop(),
  };
}

async function withRetry(name: string, action: () => Promise<void>, attempts = 10): Promise<void> {
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      await action();
      return;
    } catch (err) {
      console.error(`[${name}] Falha ao iniciar (tentativa ${attempt}/${attempts}):`, (err as Error).message);
      if (attempt === attempts) throw err;
      await new Promise((resolve) => setTimeout(resolve, 3000));
    }
  }
}
