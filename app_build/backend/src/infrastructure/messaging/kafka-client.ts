import { Kafka, Producer, logLevel } from 'kafkajs';
import crypto from 'crypto';
import { ENV } from '../../config/env.js';

process.env.KAFKAJS_NO_PARTITIONER_WARNING = '1';

export const TOPICS = {
  RESERVATIONS: 'reservations.events',
  ORDERS: 'orders.events',
  PAYMENTS: 'payments.events',
  TICKETS: 'tickets.events',
  TELEMETRY: 'telemetry.events',
} as const;

export interface CloudEvent<T = any> {
  specversion: '1.0';
  id: string;
  source: string;
  type: string;
  datacontenttype: 'application/json';
  time: string;
  correlation_id: string;
  data: T;
}

export interface IEventPublisher {
  publish<T>(topic: string, key: string, event: CloudEvent<T>): Promise<void>;
}

export class EventBroker implements IEventPublisher {
  private readonly kafka: Kafka;
  private producer: Producer | null = null;
  private connecting: Promise<Producer> | null = null;

  constructor(brokers: string[] = ENV.KAFKA_BROKERS, clientId: string = ENV.KAFKA_CLIENT_ID) {
    this.kafka = new Kafka({ clientId, brokers, logLevel: logLevel.WARN });
  }

  public get client(): Kafka {
    return this.kafka;
  }

  private async getProducer(): Promise<Producer> {
    if (this.producer) return this.producer;
    if (!this.connecting) {
      const producer = this.kafka.producer({ idempotent: true, maxInFlightRequests: 1 });
      this.connecting = producer.connect()
        .then(() => {
          this.producer = producer;
          return producer;
        })
        .finally(() => {
          this.connecting = null;
        });
    }
    return await this.connecting;
  }

  public createCloudEvent<T>(type: string, data: T, correlationId?: string): CloudEvent<T> {
    return {
      specversion: '1.0',
      id: crypto.randomUUID(),
      source: `/pulsepass/${ENV.SERVICE_NAME}`,
      type,
      datacontenttype: 'application/json',
      time: new Date().toISOString(),
      correlation_id: correlationId || `corr-${crypto.randomUUID().slice(0, 8)}`,
      data,
    };
  }

  /**
   * Publica com acks=all. Lança erro se o Kafka não confirmar, para o outbox manter o evento pendente.
   */
  public async publish<T>(topic: string, key: string, event: CloudEvent<T>): Promise<void> {
    const producer = await this.getProducer();
    await producer.send({
      topic,
      acks: -1,
      messages: [{ key, value: JSON.stringify(event) }],
    });
  }

  public async disconnect(): Promise<void> {
    if (this.producer) {
      await this.producer.disconnect();
      this.producer = null;
    }
  }
}

export const eventBroker = new EventBroker();
