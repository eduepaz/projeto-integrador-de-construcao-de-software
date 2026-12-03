import { Request, Response } from 'express';
import { db } from '../../../infrastructure/database/db-client.js';
import { KeycloakClient } from '../../../infrastructure/identity/keycloak-client.js';
import { UserAdminUseCase } from '../../../application/use-cases/user-admin-use-case.js';
import { sendError } from '../http-error.js';

export class AdminController {
  private users = new UserAdminUseCase(new KeycloakClient(), db);

  public async listUsers(req: Request, res: Response): Promise<void> {
    const role = typeof req.query.role === 'string' ? req.query.role : null;
    const { rows } = await db.query(
      `SELECT id, nome, email, role, ativo, criado_em FROM usuarios
       WHERE ($1::text IS NULL OR role = $1) ORDER BY criado_em DESC LIMIT 200`,
      [role]
    );
    res.json({ data: rows });
  }

  public async createUser(req: Request, res: Response): Promise<void> {
    try {
      res.status(201).json({ data: await this.users.createStaffUser(req.user!, req.body, req.ip) });
    } catch (err) {
      sendError(res, err);
    }
  }

  public async setUserStatus(req: Request, res: Response): Promise<void> {
    try {
      res.json({ data: await this.users.setUserStatus(req.user!, req.params.id, Boolean(req.body.ativo), req.ip) });
    } catch (err) {
      sendError(res, err);
    }
  }

  public async listAudit(_req: Request, res: Response): Promise<void> {
    const { rows } = await db.query(
      `SELECT a.id, a.criado_em, a.email, u.nome, a.acao, a.recurso, a.ip, a.sucesso
       FROM auditoria_logs a LEFT JOIN usuarios u ON u.id = a.usuario_id
       ORDER BY a.criado_em DESC LIMIT 200`
    );
    res.json({ data: rows });
  }
}
