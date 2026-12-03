import { describe, it, expect, vi } from 'vitest';
import {
  createAuthMiddleware,
  createOptionalAuthMiddleware,
  requireRole,
} from '../../application/middleware/auth-middleware.js';
import { correlationIdMiddleware } from '../../application/middleware/correlation-id-middleware.js';
import { AuthUser, mapClaimsToUser } from '../../application/identity.js';
import { Request, Response } from 'express';

const alice: AuthUser = { id: 'u-1', email: 'alice@email.com', nome: 'Alice Silva', role: 'CLIENT' };
const verify = vi.fn(async (token: string) => {
  if (token === 'valido') return alice;
  throw new Error('assinatura invalida');
});

function response() {
  const res: any = { statusCode: 200, body: undefined };
  res.status = (code: number) => { res.statusCode = code; return res; };
  res.json = (body: any) => { res.body = body; return res; };
  return res as Response & { body: any };
}

describe('Application Middleware Suite', () => {
  it('correlationIdMiddleware deve injetar correlation ID se ausente', () => {
    const req = { headers: {} } as Request;
    let headerKey = '';
    let headerVal = '';
    const res = {
      setHeader: (k: string, v: string) => {
        headerKey = k;
        headerVal = v;
      },
    } as Response;
    const next = vi.fn();

    correlationIdMiddleware(req, res, next);
    expect(req.correlationId).toBeDefined();
    expect(req.correlationId).toMatch(/^corr-/);
    expect(headerKey).toBe('X-Correlation-ID');
    expect(headerVal).toBe(req.correlationId);
    expect(next).toHaveBeenCalled();
  });

  it('authMiddleware deve responder 401 sem token, sem injetar usuario padrao', async () => {
    const req = { headers: {} } as Request;
    const res = response();
    const next = vi.fn();

    await createAuthMiddleware(verify)(req, res, next);

    expect(res.statusCode).toBe(401);
    expect(req.user).toBeUndefined();
    expect(next).not.toHaveBeenCalled();
  });

  it('authMiddleware deve aceitar token valido e recusar token invalido', async () => {
    const ok = { headers: { authorization: 'Bearer valido' } } as Request;
    const next = vi.fn();
    await createAuthMiddleware(verify)(ok, response(), next);
    expect(ok.user).toEqual(alice);
    expect(next).toHaveBeenCalled();

    const bad = { headers: { authorization: 'Bearer adulterado' } } as Request;
    const res = response();
    await createAuthMiddleware(verify)(bad, res, vi.fn());
    expect(res.statusCode).toBe(401);
  });

  it('optionalAuth deve seguir sem usuario quando nao ha token ou o token e invalido', async () => {
    const anonymous = { headers: {} } as Request;
    const next = vi.fn();
    await createOptionalAuthMiddleware(verify)(anonymous, response(), next);
    expect(anonymous.user).toBeUndefined();
    expect(next).toHaveBeenCalled();

    const invalid = { headers: { authorization: 'Bearer adulterado' } } as Request;
    await createOptionalAuthMiddleware(verify)(invalid, response(), vi.fn());
    expect(invalid.user).toBeUndefined();

    const logged = { headers: { authorization: 'Bearer valido' } } as Request;
    await createOptionalAuthMiddleware(verify)(logged, response(), vi.fn());
    expect(logged.user).toEqual(alice);
  });

  it('requireRole deve bloquear papel nao autorizado com 403', () => {
    const req = { user: alice } as Request;
    const res = response();
    const next = vi.fn();

    requireRole('OPERATOR', 'ADMIN')(req, res, next);
    expect(res.statusCode).toBe(403);
    expect(next).not.toHaveBeenCalled();

    const allowed = vi.fn();
    requireRole('CLIENT')(req, response(), allowed);
    expect(allowed).toHaveBeenCalled();
  });
});

describe('mapClaimsToUser (claims do Keycloak)', () => {
  it('deve usar o papel de maior privilegio entre os papeis do realm', () => {
    const user = mapClaimsToUser({
      sub: 'u-9', email: 'marcos@arena.com', name: 'Marcos Valente',
      realm_access: { roles: ['default-roles-pulsepass', 'CLIENT', 'ORGANIZER'] },
    });
    expect(user).toEqual({ id: 'u-9', email: 'marcos@arena.com', nome: 'Marcos Valente', role: 'ORGANIZER' });
  });

  it('deve recusar token sem papel da plataforma', () => {
    expect(() => mapClaimsToUser({ sub: 'u-9', realm_access: { roles: ['offline_access'] } })).toThrow();
  });
});
