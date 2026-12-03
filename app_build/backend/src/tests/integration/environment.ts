import { fileURLToPath } from 'url';
import { PostgreSqlContainer, StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { KafkaContainer, StartedKafkaContainer } from '@testcontainers/kafka';
import { RedisContainer, StartedRedisContainer } from '@testcontainers/redis';
import { Redis } from 'ioredis';
import { PostgresDatabaseClient } from '../../infrastructure/database/db-client.js';
import { createRedis, RedisLockAdapter } from '../../infrastructure/cache/redis-client.js';
import { EventBroker, TOPICS } from '../../infrastructure/messaging/kafka-client.js';

const SCHEMA = fileURLToPath(new URL('../../../../infrastructure/postgres/init-schemas.sql', import.meta.url));

export interface IntegrationEnvironment {
  db: PostgresDatabaseClient;
  redis: Redis;
  locks: RedisLockAdapter;
  broker: EventBroker;
  stop(): Promise<void>;
}

/**
 * Sobe PostgreSQL 16 (com o mesmo script de schema do docker-compose), Redis 7 e Kafka em modo KRaft
 * em contêineres descartáveis e devolve clientes reais apontando para eles.
 */
export async function startEnvironment(): Promise<IntegrationEnvironment> {
  const [postgres, redisContainer, kafka]: [StartedPostgreSqlContainer, StartedRedisContainer, StartedKafkaContainer] = await Promise.all([
    new PostgreSqlContainer('postgres:16-alpine')
      .withDatabase('pulsepass_master')
      .withCopyFilesToContainer([{ source: SCHEMA, target: '/docker-entrypoint-initdb.d/01-init.sql' }])
      .start(),
    new RedisContainer('redis:7-alpine').start(),
    new KafkaContainer('confluentinc/cp-kafka:7.6.0').withKraft().start(),
  ]);

  const brokers = [`${kafka.getHost()}:${kafka.getMappedPort(9093)}`];
  const broker = new EventBroker(brokers, 'pulsepass-integration-tests');

  const admin = broker.client.admin();
  await admin.connect();
  await admin.createTopics({
    waitForLeaders: true,
    topics: Object.values(TOPICS).map((topic) => ({ topic, numPartitions: 3, replicationFactor: 1 })),
  });
  await admin.disconnect();

  const db = new PostgresDatabaseClient(postgres.getConnectionUri());
  const redis = createRedis(redisContainer.getConnectionUrl());

  return {
    db,
    redis,
    locks: new RedisLockAdapter(redis),
    broker,
    async stop() {
      await broker.disconnect().catch(() => undefined);
      await db.close().catch(() => undefined);
      redis.disconnect();
      await Promise.all([postgres.stop(), redisContainer.stop(), kafka.stop()]);
    },
  };
}

export async function waitFor<T>(check: () => Promise<T | null | undefined | false>, timeoutMs = 30000, label = 'condição'): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const value = await check();
    if (value) return value;
    await new Promise((resolve) => setTimeout(resolve, 300));
  }
  throw new Error(`Tempo esgotado esperando ${label}`);
}
