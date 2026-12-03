import { IDatabaseClient } from '../../infrastructure/database/db-client.js';
import { AuthUser, IIdentityProvider, Role } from '../identity.js';
import { recordAudit } from '../audit.js';
import { NotFoundError, ValidationError } from '../errors.js';

const STAFF_ROLES: Role[] = ['ORGANIZER', 'OPERATOR', 'ADMIN'];

/**
 * Gestão cadastral feita pelo admin: organizadores, operadores e outros admins.
 */
export class UserAdminUseCase {
  constructor(
    private readonly idp: IIdentityProvider,
    private readonly db: IDatabaseClient
  ) {}

  public async createStaffUser(admin: AuthUser, input: { nome: string; email: string; senha: string; role: Role }, ip?: string) {
    const nome = input.nome?.trim();
    const email = input.email?.trim().toLowerCase();
    if (!STAFF_ROLES.includes(input.role)) throw new ValidationError(`Papel deve ser um de: ${STAFF_ROLES.join(', ')}.`);
    if (!nome || !email) throw new ValidationError('Nome e e-mail são obrigatórios.');
    if (!input.senha || input.senha.length < 8) throw new ValidationError('A senha inicial precisa ter ao menos 8 caracteres.');

    const id = await this.idp.createUser({ nome, email, senha: input.senha, role: input.role });
    await this.db.query('INSERT INTO usuarios (id, nome, email, role) VALUES ($1, $2, $3, $4)', [id, nome, email, input.role]);
    await recordAudit(this.db, { usuarioId: admin.id, email: admin.email, acao: 'USUARIO_CRIADO', recurso: `${input.role}:${email}`, ip, sucesso: true });

    return { id, nome, email, role: input.role, ativo: true };
  }

  public async setUserStatus(admin: AuthUser, userId: string, ativo: boolean, ip?: string) {
    const { rows } = await this.db.query('SELECT id, email FROM usuarios WHERE id = $1', [userId]);
    if (!rows.length) throw new NotFoundError('Usuário não encontrado.');
    if (userId === admin.id && !ativo) throw new ValidationError('Você não pode desativar a própria conta.');

    await this.idp.setUserEnabled(userId, ativo);
    await this.db.query('UPDATE usuarios SET ativo = $1, atualizado_em = NOW() WHERE id = $2', [ativo, userId]);
    await recordAudit(this.db, {
      usuarioId: admin.id,
      email: admin.email,
      acao: ativo ? 'USUARIO_ATIVADO' : 'USUARIO_DESATIVADO',
      recurso: rows[0].email,
      ip,
      sucesso: true,
    });

    return { id: userId, ativo };
  }
}
