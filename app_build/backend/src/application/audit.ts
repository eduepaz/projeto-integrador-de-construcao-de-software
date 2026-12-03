import crypto from 'crypto';
import { IDatabaseClient } from '../infrastructure/database/db-client.js';

export type AuditAction =
  | 'LOGIN_SUCESSO'
  | 'LOGIN_FALHA'
  | 'LOGOUT'
  | 'CADASTRO_CLIENTE'
  | 'USUARIO_CRIADO'
  | 'USUARIO_ATIVADO'
  | 'USUARIO_DESATIVADO';

export interface AuditEntry {
  usuarioId?: string | null;
  email: string;
  acao: AuditAction;
  recurso?: string | null;
  ip?: string | null;
  sucesso: boolean;
}

export async function recordAudit(db: IDatabaseClient, entry: AuditEntry): Promise<void> {
  await db.query(
    `INSERT INTO auditoria_logs (id, usuario_id, email, acao, recurso, ip, sucesso, criado_em)
     VALUES ($1, $2, $3, $4, $5, $6, $7, NOW())`,
    [crypto.randomUUID(), entry.usuarioId || null, entry.email, entry.acao, entry.recurso || null, entry.ip || null, entry.sucesso]
  );
}
