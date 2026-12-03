import { Redis } from 'ioredis';
import { ISessionStore, SessionData } from '../../application/identity.js';

export class RedisSessionStore implements ISessionStore {
  constructor(private readonly client: Redis) {}

  async save(sessionId: string, data: SessionData, ttlSeconds: number): Promise<void> {
    await this.client.set(`refresh:${sessionId}`, JSON.stringify(data), 'EX', Math.max(ttlSeconds, 60));
  }

  async get(sessionId: string): Promise<SessionData | null> {
    const raw = await this.client.get(`refresh:${sessionId}`);
    return raw ? (JSON.parse(raw) as SessionData) : null;
  }

  async delete(sessionId: string): Promise<void> {
    await this.client.del(`refresh:${sessionId}`);
  }
}
