import { Consumer } from 'kafkajs';
import { IDatabaseClient } from '../database/db-client.js';
import { CloudEvent, EventBroker } from './kafka-client.js';
import { IdempotentConsumer } from './idempotent-consumer.js';

export type TransactionalEventHandler = (event: CloudEvent, tx: IDatabaseClient) => Promise<void>;
export type RawEventHandler = (event: CloudEvent, topic: string) => Promise<void>;

export class KafkaEventConsumer {
  private readonly consumer: Consumer;

  constructor(broker: EventBroker, private readonly groupId: string) {
    this.consumer = broker.client.consumer({ groupId });
  }

  /**
   * Consumo com deduplicação: cada evento é aplicado uma única vez por grupo de consumidores.
   */
  public async startIdempotent(db: IDatabaseClient, topics: string[], handler: TransactionalEventHandler): Promise<void> {
    const idempotent = new IdempotentConsumer(db);
    await this.start(topics, async (event) => {
      const applied = await idempotent.processOnce(event.id, this.groupId, (tx) => handler(event, tx));
      if (!applied) {
        console.log(`[${this.groupId}] Evento duplicado descartado: ${event.id} (${event.type})`);
      }
    });
  }

  /**
   * Consumo sem persistência, usado por quem só repassa o evento (ex.: gateway WebSocket).
   */
  public async start(topics: string[], handler: RawEventHandler, fromBeginning = true): Promise<void> {
    await this.consumer.connect();
    for (const topic of topics) {
      await this.consumer.subscribe({ topic, fromBeginning });
    }
    await this.consumer.run({
      eachMessage: async ({ topic, message }) => {
        if (!message.value) return;
        const event = JSON.parse(message.value.toString()) as CloudEvent;
        await handler(event, topic);
      },
    });
    console.log(`[Kafka] Consumidor '${this.groupId}' inscrito em: ${topics.join(', ')}`);
  }

  public async stop(): Promise<void> {
    await this.consumer.disconnect();
  }
}
