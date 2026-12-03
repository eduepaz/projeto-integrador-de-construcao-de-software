import { describe, it, expect } from 'vitest';
import { IdempotentConsumer } from '../../infrastructure/messaging/idempotent-consumer.js';
import { IDatabaseClient } from '../../infrastructure/database/db-client.js';

class ProcessedEventsDb implements IDatabaseClient {
  public processed = new Set<string>();
  public effects = 0;

  async query<T = any>(text: string, params: any[] = []): Promise<{ rows: T[]; rowCount: number }> {
    if (text.includes('INSERT INTO processed_events')) {
      const key = `${params[0]}:${params[1]}`;
      if (this.processed.has(key)) return { rows: [], rowCount: 0 };
      this.processed.add(key);
      return { rows: [], rowCount: 1 };
    }
    return { rows: [], rowCount: 0 };
  }

  async transaction<T>(fn: (client: IDatabaseClient) => Promise<T>): Promise<T> {
    const snapshot = new Set(this.processed);
    try {
      return await fn(this);
    } catch (err) {
      this.processed = snapshot;
      throw err;
    }
  }

  async isHealthy(): Promise<boolean> {
    return true;
  }

  async close(): Promise<void> {}
}

describe('IdempotentConsumer (processed_events)', () => {
  it('deve aplicar o efeito uma unica vez para o mesmo evento e grupo', async () => {
    const db = new ProcessedEventsDb();
    const consumer = new IdempotentConsumer(db);

    const first = await consumer.processOnce('evt-1', 'ticketing-group', async () => { db.effects++; });
    const second = await consumer.processOnce('evt-1', 'ticketing-group', async () => { db.effects++; });

    expect(first).toBe(true);
    expect(second).toBe(false);
    expect(db.effects).toBe(1);
  });

  it('deve permitir o mesmo evento em grupos diferentes', async () => {
    const db = new ProcessedEventsDb();
    const consumer = new IdempotentConsumer(db);

    await consumer.processOnce('evt-2', 'ticketing-group', async () => { db.effects++; });
    await consumer.processOnce('evt-2', 'analytics-group', async () => { db.effects++; });

    expect(db.effects).toBe(2);
  });

  it('deve liberar o evento para reprocessamento quando o efeito falha', async () => {
    const db = new ProcessedEventsDb();
    const consumer = new IdempotentConsumer(db);

    await expect(
      consumer.processOnce('evt-3', 'ticketing-group', async () => { throw new Error('falha'); })
    ).rejects.toThrow('falha');

    const retried = await consumer.processOnce('evt-3', 'ticketing-group', async () => { db.effects++; });
    expect(retried).toBe(true);
    expect(db.effects).toBe(1);
  });
});
