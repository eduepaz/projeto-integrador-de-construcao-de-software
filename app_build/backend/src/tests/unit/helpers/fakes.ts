import { IDatabaseClient } from '../../../infrastructure/database/db-client.js';
import { IRedisLockProvider } from '../../../domain/seat/seat-lock.js';

type Rows = any[];
type QueryResult = { rows: Rows; rowCount: number };
type Responder = Rows | QueryResult | ((params: any[]) => Rows | QueryResult);

/**
 * Banco falso que responde por trecho de SQL e registra todas as queries executadas.
 */
export class FakeDb implements IDatabaseClient {
  public calls: { sql: string; params: any[] }[] = [];
  private responders: { match: string; respond: Responder }[] = [];

  public on(match: string, respond: Responder): this {
    this.responders.push({ match: match.toLowerCase(), respond });
    return this;
  }

  async query<T = any>(text: string, params: any[] = []): Promise<{ rows: T[]; rowCount: number }> {
    const sql = text.replace(/\s+/g, ' ').trim().toLowerCase();
    this.calls.push({ sql, params });
    const responder = this.responders.find((r) => sql.includes(r.match));
    if (!responder) return { rows: [], rowCount: sql.startsWith('insert') ? 1 : 0 };
    const result = typeof responder.respond === 'function' ? responder.respond(params) : responder.respond;
    if (Array.isArray(result)) return { rows: result as T[], rowCount: result.length };
    return result as { rows: T[]; rowCount: number };
  }

  async transaction<T>(fn: (client: IDatabaseClient) => Promise<T>): Promise<T> {
    return await fn(this);
  }

  async isHealthy(): Promise<boolean> {
    return true;
  }

  async close(): Promise<void> {}

  public executed(match: string): { sql: string; params: any[] }[] {
    return this.calls.filter((c) => c.sql.includes(match.toLowerCase()));
  }

  public outboxEvents(): { aggregateType: string; aggregateId: string; type: string; payload: any }[] {
    return this.executed('insert into outbox_events').map((c) => ({
      aggregateType: c.params[1],
      aggregateId: c.params[2],
      type: c.params[3],
      payload: JSON.parse(c.params[4]),
    }));
  }
}

export class FakeRedis implements IRedisLockProvider {
  public store = new Map<string, string>();

  async set(key: string, value: string, _mode: 'PX', _duration: number, _flag: 'NX'): Promise<'OK' | null> {
    if (this.store.has(key)) return null;
    this.store.set(key, value);
    return 'OK';
  }

  async get(key: string): Promise<string | null> {
    return this.store.get(key) ?? null;
  }

  async del(key: string): Promise<number> {
    return this.store.delete(key) ? 1 : 0;
  }

  async eval(_script: string, _numkeys: number, ...args: string[]): Promise<unknown> {
    if (this.store.get(args[0]) === args[1]) {
      this.store.delete(args[0]);
      return 1;
    }
    return 0;
  }
}
