import { Request, Response, NextFunction, RequestHandler } from 'express';
import { AccessTokenVerifier, AuthUser, Role } from '../identity.js';
import { createKeycloakVerifier } from '../../infrastructure/identity/keycloak-verifier.js';

export type { AuthUser } from '../identity.js';

declare global {
  namespace Express {
    interface Request {
      user?: AuthUser;
      correlationId?: string;
      rawBody?: string;
    }
  }
}

function bearerToken(req: Request): string | null {
  const header = req.headers.authorization;
  return header?.startsWith('Bearer ') ? header.slice(7) : null;
}

export function createAuthMiddleware(verify: AccessTokenVerifier): RequestHandler {
  return async (req: Request, res: Response, next: NextFunction) => {
    const token = bearerToken(req);
    if (!token) {
      res.status(401).json({ error: 'Autenticação obrigatória.', code: 'NAO_AUTENTICADO' });
      return;
    }
    try {
      req.user = await verify(token);
      next();
    } catch {
      res.status(401).json({ error: 'Token de autenticação inválido ou expirado.', code: 'TOKEN_INVALIDO' });
    }
  };
}

/**
 * Identifica o usuário quando há token válido, sem bloquear quem navega anonimamente (ex.: telemetria).
 */
export function createOptionalAuthMiddleware(verify: AccessTokenVerifier): RequestHandler {
  return async (req: Request, _res: Response, next: NextFunction) => {
    const token = bearerToken(req);
    if (token) {
      try {
        req.user = await verify(token);
      } catch {
        req.user = undefined;
      }
    }
    next();
  };
}

export function requireRole(...allowedRoles: Role[]) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!req.user || !allowedRoles.includes(req.user.role)) {
      res.status(403).json({
        error: `Acesso negado: requer papel [${allowedRoles.join(', ')}].`,
        code: 'ACESSO_NEGADO',
      });
      return;
    }
    next();
  };
}

export const verifyAccessToken: AccessTokenVerifier = createKeycloakVerifier();
export const authMiddleware = createAuthMiddleware(verifyAccessToken);
export const optionalAuthMiddleware = createOptionalAuthMiddleware(verifyAccessToken);
