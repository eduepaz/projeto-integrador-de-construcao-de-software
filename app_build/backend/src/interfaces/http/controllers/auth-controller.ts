import { Request, Response } from 'express';
import { db } from '../../../infrastructure/database/db-client.js';
import { redis } from '../../../infrastructure/cache/redis-client.js';
import { KeycloakClient } from '../../../infrastructure/identity/keycloak-client.js';
import { RedisSessionStore } from '../../../infrastructure/identity/redis-session-store.js';
import { AuthUseCase } from '../../../application/use-cases/auth-use-case.js';
import { verifyAccessToken } from '../../../application/middleware/auth-middleware.js';
import { sendError } from '../http-error.js';

export class AuthController {
  private auth = new AuthUseCase(new KeycloakClient(), new RedisSessionStore(redis), db, verifyAccessToken);

  public async login(req: Request, res: Response): Promise<void> {
    try {
      res.json(await this.auth.login(req.body.email, req.body.password, req.ip));
    } catch (err) {
      sendError(res, err);
    }
  }

  public async register(req: Request, res: Response): Promise<void> {
    try {
      res.status(201).json(await this.auth.register(req.body, req.ip));
    } catch (err) {
      sendError(res, err);
    }
  }

  public async refresh(req: Request, res: Response): Promise<void> {
    try {
      res.json(await this.auth.refresh(req.body.sessionId));
    } catch (err) {
      sendError(res, err);
    }
  }

  public async logout(req: Request, res: Response): Promise<void> {
    try {
      await this.auth.logout(req.body.sessionId, req.user!, req.ip);
      res.status(204).end();
    } catch (err) {
      sendError(res, err);
    }
  }

  public async me(req: Request, res: Response): Promise<void> {
    res.json({ user: req.user });
  }
}
