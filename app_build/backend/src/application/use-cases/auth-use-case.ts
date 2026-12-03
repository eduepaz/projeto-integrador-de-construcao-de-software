import crypto from 'crypto';
import { IDatabaseClient } from '../../infrastructure/database/db-client.js';
import { AccessTokenVerifier, AuthUser, IIdentityProvider, ISessionStore, TokenSet } from '../identity.js';
import { recordAudit } from '../audit.js';
import { AppError, ValidationError } from '../errors.js';

export interface LoginResult {
  accessToken: string;
  expiresIn: number;
  sessionId: string;
  user: AuthUser;
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Autenticação delegada ao Keycloak. O refresh token nunca sai do backend:
 * fica no Redis sob um id de sessão opaco, que é o que o SPA guarda.
 */
export class AuthUseCase {
  constructor(
    private readonly idp: IIdentityProvider,
    private readonly sessions: ISessionStore,
    private readonly db: IDatabaseClient,
    private readonly verify: AccessTokenVerifier
  ) {}

  public async login(email: string, password: string, ip?: string): Promise<LoginResult> {
    if (!email || !password) throw new ValidationError('E-mail e senha são obrigatórios.');
    const normalized = email.trim().toLowerCase();

    let tokens: TokenSet;
    try {
      tokens = await this.idp.passwordLogin(normalized, password);
    } catch (err) {
      await recordAudit(this.db, { email: normalized, acao: 'LOGIN_FALHA', ip, sucesso: false });
      throw err;
    }

    const user = await this.verify(tokens.accessToken);
    await this.syncUser(user);

    const sessionId = crypto.randomUUID();
    await this.sessions.save(sessionId, { refreshToken: tokens.refreshToken, userId: user.id }, tokens.refreshExpiresIn);
    await recordAudit(this.db, { usuarioId: user.id, email: user.email, acao: 'LOGIN_SUCESSO', ip, sucesso: true });

    return { accessToken: tokens.accessToken, expiresIn: tokens.expiresIn, sessionId, user };
  }

  public async refresh(sessionId: string): Promise<LoginResult> {
    const session = sessionId ? await this.sessions.get(sessionId) : null;
    if (!session) throw new AppError(401, 'SESSAO_EXPIRADA', 'Sessão expirada. Entre novamente.');

    let tokens: TokenSet;
    try {
      tokens = await this.idp.refresh(session.refreshToken);
    } catch {
      await this.sessions.delete(sessionId);
      throw new AppError(401, 'SESSAO_EXPIRADA', 'Sessão expirada. Entre novamente.');
    }

    const user = await this.verify(tokens.accessToken);
    // Rotação: o refresh token antigo é substituído pelo novo a cada renovação.
    await this.sessions.save(sessionId, { refreshToken: tokens.refreshToken, userId: user.id }, tokens.refreshExpiresIn);
    return { accessToken: tokens.accessToken, expiresIn: tokens.expiresIn, sessionId, user };
  }

  public async logout(sessionId: string, user: AuthUser, ip?: string): Promise<void> {
    const session = sessionId ? await this.sessions.get(sessionId) : null;
    if (session) {
      try {
        await this.idp.logout(session.refreshToken);
      } catch (err) {
        console.warn('Falha ao encerrar sessão no Keycloak (sessão local removida mesmo assim):', err);
      }
      await this.sessions.delete(sessionId);
    }
    await recordAudit(this.db, { usuarioId: user.id, email: user.email, acao: 'LOGOUT', ip, sucesso: true });
  }

  public async register(input: { nome: string; email: string; senha: string }, ip?: string): Promise<LoginResult> {
    const nome = input.nome?.trim();
    const email = input.email?.trim().toLowerCase();
    if (!nome || !email || !EMAIL_PATTERN.test(email)) throw new ValidationError('Informe nome e um e-mail válido.');
    if (!input.senha || input.senha.length < 8) throw new ValidationError('A senha precisa ter ao menos 8 caracteres.');

    const id = await this.idp.createUser({ nome, email, senha: input.senha, role: 'CLIENT' });
    await this.db.query(
      `INSERT INTO usuarios (id, nome, email, role) VALUES ($1, $2, $3, 'CLIENT') ON CONFLICT (id) DO NOTHING`,
      [id, nome, email]
    );
    await recordAudit(this.db, { usuarioId: id, email, acao: 'CADASTRO_CLIENTE', ip, sucesso: true });

    return await this.login(email, input.senha, ip);
  }

  /**
   * Provisionamento sob demanda: a cópia local do usuário (usada em chaves estrangeiras e relatórios)
   * acompanha nome, e-mail e papel do Keycloak a cada login.
   */
  private async syncUser(user: AuthUser): Promise<void> {
    await this.db.query(
      `INSERT INTO usuarios (id, nome, email, role) VALUES ($1, $2, $3, $4)
       ON CONFLICT (id) DO UPDATE SET nome = EXCLUDED.nome, email = EXCLUDED.email, role = EXCLUDED.role, atualizado_em = NOW()`,
      [user.id, user.nome, user.email, user.role]
    );
  }
}
