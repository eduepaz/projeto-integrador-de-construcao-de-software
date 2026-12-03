import { describe, it, expect, vi } from 'vitest';
import { Request, Response } from 'express';
import {
  createIdempotencyMiddleware,
  IIdempotencyStore,
  IdempotencyEntry,
} from '../../application/middleware/idempotency-middleware.js';

class MemoryStore implements IIdempotencyStore {
  public data = new Map<string, IdempotencyEntry>();
  public ttl = 0;

  async reserve(key: string, ttlSeconds: number): Promise<boolean> {
    this.ttl = ttlSeconds;
    if (this.data.has(key)) return false;
    this.data.set(key, { status: 'PENDING' });
    return true;
  }
  async get(key: string) {
    return this.data.get(key) ?? null;
  }
  async complete(key: string, entry: IdempotencyEntry) {
    this.data.set(key, entry);
  }
  async remove(key: string) {
    this.data.delete(key);
  }
}

function request(key?: string, userId = 'user-alice', path = '/orders/checkout'): Request {
  return {
    method: 'POST',
    baseUrl: '/api/v1',
    path,
    headers: key ? { 'idempotency-key': key } : {},
    user: { id: userId },
  } as unknown as Request;
}

function response() {
  const res: any = { statusCode: 200, headers: {} as Record<string, string>, body: undefined };
  res.status = (code: number) => { res.statusCode = code; return res; };
  res.setHeader = (k: string, v: string) => { res.headers[k] = v; };
  res.json = (body: any) => { res.body = body; return res; };
  return res as Response & { headers: Record<string, string>; body: any };
}

const flush = () => new Promise((resolve) => setImmediate(resolve));

describe('Idempotency-Key (Redis, janela de 24h)', () => {
  it('deve exigir a chave no checkout e no pagamento', async () => {
    const middleware = createIdempotencyMiddleware(new MemoryStore());
    for (const path of ['/orders/checkout', '/orders/ord-1/pay']) {
      const res = response();
      const next = vi.fn();
      await middleware(request(undefined, 'u', path), res, next);
      expect(res.statusCode).toBe(400);
      expect(next).not.toHaveBeenCalled();
    }
  });

  it('deve repetir a resposta gravada para a mesma chave e o mesmo usuario', async () => {
    const store = new MemoryStore();
    const middleware = createIdempotencyMiddleware(store);

    const res1 = response();
    const next1 = vi.fn();
    await middleware(request('k1'), res1, next1);
    expect(next1).toHaveBeenCalled();
    res1.status(201).json({ orderId: 'ord-1' });
    await flush();

    const res2 = response();
    const next2 = vi.fn();
    await middleware(request('k1'), res2, next2);

    expect(next2).not.toHaveBeenCalled();
    expect(res2.statusCode).toBe(201);
    expect(res2.body).toEqual({ orderId: 'ord-1' });
    expect(res2.headers['Idempotent-Replayed']).toBe('true');
    expect(store.ttl).toBe(86400);
  });

  it('deve responder 409 enquanto a primeira requisicao ainda processa', async () => {
    const middleware = createIdempotencyMiddleware(new MemoryStore());
    await middleware(request('k2'), response(), vi.fn());

    const res = response();
    await middleware(request('k2'), res, vi.fn());

    expect(res.statusCode).toBe(409);
  });

  it('nao deve compartilhar a chave entre usuarios diferentes', async () => {
    const middleware = createIdempotencyMiddleware(new MemoryStore());
    await middleware(request('k3', 'alice'), response(), vi.fn());

    const next = vi.fn();
    await middleware(request('k3', 'bob'), response(), next);

    expect(next).toHaveBeenCalled();
  });

  it('deve liberar a chave quando a resposta e erro 5xx', async () => {
    const store = new MemoryStore();
    const middleware = createIdempotencyMiddleware(store);
    const res = response();
    await middleware(request('k4'), res, vi.fn());
    res.status(502).json({ error: 'gateway' });
    await flush();

    const next = vi.fn();
    await middleware(request('k4'), response(), next);
    expect(next).toHaveBeenCalled();
  });

  it('deve responder 503 quando o Redis esta indisponivel', async () => {
    const store = new MemoryStore();
    store.reserve = async () => { throw new Error('ECONNREFUSED'); };
    const res = response();

    await createIdempotencyMiddleware(store)(request('k5'), res, vi.fn());

    expect(res.statusCode).toBe(503);
  });

  it('deve ignorar metodos que nao alteram estado', async () => {
    const next = vi.fn();
    await createIdempotencyMiddleware(new MemoryStore())({ ...request(), method: 'GET' } as Request, response(), next);
    expect(next).toHaveBeenCalled();
  });
});
