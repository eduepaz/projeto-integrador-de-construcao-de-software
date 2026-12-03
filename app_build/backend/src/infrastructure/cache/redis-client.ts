import { Redis } from 'ioredis';
import { ENV } from '../../config/env.js';
import { IRedisLockProvider } from '../../domain/seat/seat-lock.js';

export function createRedis(url: string = ENV.REDIS_URL): Redis {
  return new Redis(url, {
    lazyConnect: true,
    maxRetriesPerRequest: 3,
  });
}

export class RedisLockAdapter implements IRedisLockProvider {
  constructor(private readonly client: Redis) {}

  async set(key: string, value: string, mode: 'PX', duration: number, flag: 'NX'): Promise<'OK' | null> {
    return (await this.client.set(key, value, mode, duration, flag)) as 'OK' | null;
  }

  async get(key: string): Promise<string | null> {
    return await this.client.get(key);
  }

  async del(key: string): Promise<number> {
    return await this.client.del(key);
  }

  async eval(script: string, numkeys: number, ...args: string[]): Promise<unknown> {
    return await this.client.eval(script, numkeys, ...args);
  }
}

export const redis = createRedis();
export const redisClient: IRedisLockProvider = new RedisLockAdapter(redis);
