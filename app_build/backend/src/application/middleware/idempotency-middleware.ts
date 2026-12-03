import { Request, Response, NextFunction, RequestHandler } from 'express';
import { Redis } from 'ioredis';
import { redis } from '../../infrastructure/cache/redis-client.js';

export const IDEMPOTENCY_TTL_SECONDS = 24 * 60 * 60;

export interface IdempotencyEntry {
  status: 'PENDING' | 'COMPLETED';
  statusCode?: number;
  body?: any;
}

export interface IIdempotencyStore {
  reserve(key: string, ttlSeconds: number): Promise<boolean>;
  get(key: string): Promise<IdempotencyEntry | null>;
  complete(key: string, entry: IdempotencyEntry, ttlSeconds: number): Promise<void>;
  remove(key: string): Promise<void>;
}

export class RedisIdempotencyStore implements IIdempotencyStore {
  constructor(private readonly client: Redis) {}

  async reserve(key: string, ttlSeconds: number): Promise<boolean> {
    const pending: IdempotencyEntry = { status: 'PENDING' };
    return (await this.client.set(key, JSON.stringify(pending), 'EX', ttlSeconds, 'NX')) === 'OK';
  }

  async get(key: string): Promise<IdempotencyEntry | null> {
    const raw = await this.client.get(key);
    return raw ? (JSON.parse(raw) as IdempotencyEntry) : null;
  }

  async complete(key: string, entry: IdempotencyEntry, ttlSeconds: number): Promise<void> {
    await this.client.set(key, JSON.stringify(entry), 'EX', ttlSeconds);
  }

  async remove(key: string): Promise<void> {
    await this.client.del(key);
  }
}

const REQUIRED_PATHS = [/\/checkout$/, /\/pay$/];

/**
 * Idempotency-Key com janela de 24h no Redis. A chave é isolada por usuário e por rota,
 * então a mesma chave enviada por outra pessoa ou em outro endpoint não reaproveita resposta alheia.
 * Respostas 5xx liberam a chave para que o cliente possa tentar novamente.
 */
export function createIdempotencyMiddleware(store: IIdempotencyStore): RequestHandler {
  return async (req: Request, res: Response, next: NextFunction) => {
    if (req.method !== 'POST' && req.method !== 'PUT' && req.method !== 'PATCH') return next();

    const route = `${req.baseUrl}${req.path}`;
    const idempotencyKey = req.headers['idempotency-key'] as string | undefined;

    if (!idempotencyKey) {
      if (REQUIRED_PATHS.some((pattern) => pattern.test(route))) {
        res.status(400).json({ error: "Cabeçalho obrigatório 'Idempotency-Key' não fornecido.", code: 'IDEMPOTENCY_KEY_AUSENTE' });
        return;
      }
      return next();
    }

    if (idempotencyKey.length > 255) {
      res.status(400).json({ error: 'Idempotency-Key deve ter no máximo 255 caracteres.', code: 'DADOS_INVALIDOS' });
      return;
    }

    const storeKey = `idem:${req.user?.id || 'anon'}:${req.method}:${route}:${idempotencyKey}`;

    try {
      const acquired = await store.reserve(storeKey, IDEMPOTENCY_TTL_SECONDS);
      if (!acquired) {
        const entry = await store.get(storeKey);
        if (entry?.status === 'COMPLETED') {
          res.setHeader('Idempotent-Replayed', 'true');
          res.status(entry.statusCode || 200).json(entry.body);
          return;
        }
        res.status(409).json({ error: 'Requisição com a mesma Idempotency-Key ainda em processamento.', code: 'IDEMPOTENCY_EM_PROCESSAMENTO' });
        return;
      }
    } catch (err) {
      console.error('Falha ao acessar o armazenamento de idempotência:', err);
      res.status(503).json({ error: 'Serviço temporariamente indisponível.', code: 'IDEMPOTENCIA_INDISPONIVEL' });
      return;
    }

    const originalJson = res.json.bind(res);
    res.json = (body: any) => {
      const persist = res.statusCode >= 500
        ? store.remove(storeKey)
        : store.complete(storeKey, { status: 'COMPLETED', statusCode: res.statusCode, body }, IDEMPOTENCY_TTL_SECONDS);
      persist.catch((err) => console.error('Falha ao gravar resposta idempotente:', err));
      return originalJson(body);
    };

    next();
  };
}

export const idempotencyMiddleware = createIdempotencyMiddleware(new RedisIdempotencyStore(redis));
