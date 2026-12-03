import { Redis } from 'ioredis';
import { ICatalogCache } from '../../application/catalog-cache.js';

export class RedisCatalogCache implements ICatalogCache {
  constructor(private readonly client: Redis) {}

  async get<T>(key: string): Promise<T | null> {
    try {
      const raw = await this.client.get(key);
      return raw ? (JSON.parse(raw) as T) : null;
    } catch (err) {
      // Cache fora do ar não derruba o catálogo: a leitura cai direto no PostgreSQL.
      console.warn('[Cache] Falha ao ler do Redis:', err);
      return null;
    }
  }

  async set(key: string, value: unknown, ttlSeconds: number): Promise<void> {
    try {
      await this.client.set(key, JSON.stringify(value), 'EX', ttlSeconds);
    } catch (err) {
      console.warn('[Cache] Falha ao gravar no Redis:', err);
    }
  }

  async invalidate(keys: string[]): Promise<void> {
    if (keys.length) await this.client.del(...keys);
  }
}
