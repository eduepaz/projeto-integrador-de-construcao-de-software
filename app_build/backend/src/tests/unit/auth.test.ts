import { describe, it, expect, vi } from 'vitest';
import { FakeDb } from './helpers/fakes.js';
import { AuthUseCase } from '../../application/use-cases/auth-use-case.js';
import { UserAdminUseCase } from '../../application/use-cases/user-admin-use-case.js';
import { AuthUser, IIdentityProvider, ISessionStore, SessionData, TokenSet } from '../../application/identity.js';
import { AppError, ValidationError } from '../../application/errors.js';

const alice: AuthUser = { id: 'u-1', email: 'alice@email.com', nome: 'Alice Silva', role: 'CLIENT' };
const admin: AuthUser = { id: 'adm', email: 'admin@pulsepass.com', nome: 'Juliana Mendes', role: 'ADMIN' };
let counter = 0;
const tokens = (): TokenSet => ({ accessToken: `access-${++counter}`, refreshToken: `refresh-${counter}`, expiresIn: 900, refreshExpiresIn: 1800 });

function idp(overrides: Partial<IIdentityProvider> = {}): IIdentityProvider & Record<string, any> {
  return {
    passwordLogin: vi.fn(async () => tokens()),
    refresh: vi.fn(async () => tokens()),
    logout: vi.fn(async () => {}),
    createUser: vi.fn(async () => 'novo-id'),
    setUserEnabled: vi.fn(async () => {}),
    ...overrides,
  };
}

class MemorySessions implements ISessionStore {
  data = new Map<string, SessionData>();
  async save(id: string, data: SessionData) { this.data.set(id, data); }
  async get(id: string) { return this.data.get(id) ?? null; }
  async delete(id: string) { this.data.delete(id); }
}

const verify = vi.fn(async () => alice);
const audits = (db: FakeDb) => db.executed('insert into auditoria_logs').map((c) => c.params[3]);

describe('AuthUseCase (Keycloak + refresh token no Redis)', () => {
  it('deve autenticar, sincronizar o usuario local, guardar o refresh token e auditar', async () => {
    const db = new FakeDb();
    const sessions = new MemorySessions();

    const result = await new AuthUseCase(idp(), sessions, db, verify).login(' Alice@Email.com ', 'segredo123', '10.0.0.1');

    expect(result.user).toEqual(alice);
    expect(result).not.toHaveProperty('refreshToken');
    expect(sessions.data.get(result.sessionId)?.refreshToken).toMatch(/^refresh-/);
    expect(db.executed('insert into usuarios')[0].sql).toContain('on conflict (id) do update');
    expect(audits(db)).toEqual(['LOGIN_SUCESSO']);
  });

  it('deve auditar a falha de login e repassar o erro', async () => {
    const db = new FakeDb();
    const failing = idp({ passwordLogin: vi.fn(async () => { throw new AppError(401, 'CREDENCIAIS_INVALIDAS', 'x'); }) });

    await expect(new AuthUseCase(failing, new MemorySessions(), db, verify).login('a@b.com', 'errada')).rejects.toMatchObject({ status: 401 });
    expect(audits(db)).toEqual(['LOGIN_FALHA']);
  });

  it('deve renovar o access token rotacionando o refresh token da sessao', async () => {
    const sessions = new MemorySessions();
    await sessions.save('sess-1', { refreshToken: 'refresh-antigo', userId: alice.id });
    const provider = idp();

    const result = await new AuthUseCase(provider, sessions, new FakeDb(), verify).refresh('sess-1');

    expect(provider.refresh).toHaveBeenCalledWith('refresh-antigo');
    expect(result.sessionId).toBe('sess-1');
    expect(sessions.data.get('sess-1')?.refreshToken).not.toBe('refresh-antigo');
  });

  it('deve encerrar a sessao quando o refresh falha ou a sessao nao existe', async () => {
    const sessions = new MemorySessions();
    await sessions.save('sess-2', { refreshToken: 'revogado', userId: alice.id });
    const provider = idp({ refresh: vi.fn(async () => { throw new Error('invalid_grant'); }) });
    const useCase = new AuthUseCase(provider, sessions, new FakeDb(), verify);

    await expect(useCase.refresh('sess-2')).rejects.toMatchObject({ code: 'SESSAO_EXPIRADA' });
    expect(sessions.data.has('sess-2')).toBe(false);
    await expect(useCase.refresh('inexistente')).rejects.toMatchObject({ status: 401 });
  });

  it('deve fazer logout no Keycloak, apagar a sessao e auditar', async () => {
    const db = new FakeDb();
    const sessions = new MemorySessions();
    await sessions.save('sess-3', { refreshToken: 'r', userId: alice.id });
    const provider = idp();

    await new AuthUseCase(provider, sessions, db, verify).logout('sess-3', alice);

    expect(provider.logout).toHaveBeenCalledWith('r');
    expect(sessions.data.size).toBe(0);
    expect(audits(db)).toEqual(['LOGOUT']);
  });

  it('deve cadastrar cliente no Keycloak com papel CLIENT e ja entrar', async () => {
    const db = new FakeDb();
    const provider = idp();

    const result = await new AuthUseCase(provider, new MemorySessions(), db, verify).register({ nome: 'Alice Silva', email: 'alice@email.com', senha: '12345678' });

    expect(provider.createUser).toHaveBeenCalledWith(expect.objectContaining({ role: 'CLIENT', email: 'alice@email.com' }));
    expect(audits(db)).toEqual(['CADASTRO_CLIENTE', 'LOGIN_SUCESSO']);
    expect(result.accessToken).toBeDefined();
  });

  it('deve validar dados do cadastro', async () => {
    const useCase = new AuthUseCase(idp(), new MemorySessions(), new FakeDb(), verify);
    await expect(useCase.register({ nome: 'A', email: 'invalido', senha: '12345678' })).rejects.toBeInstanceOf(ValidationError);
    await expect(useCase.register({ nome: 'A', email: 'a@b.com', senha: 'curta' })).rejects.toBeInstanceOf(ValidationError);
    await expect(useCase.login('', '')).rejects.toBeInstanceOf(ValidationError);
  });
});

describe('UserAdminUseCase (gestao cadastral)', () => {
  it('deve criar organizador no Keycloak e na base local, com auditoria', async () => {
    const db = new FakeDb();
    const provider = idp();

    const created = await new UserAdminUseCase(provider, db).createStaffUser(admin, { nome: 'Marcos Valente', email: 'MARCOS@arena.com', senha: '12345678', role: 'ORGANIZER' });

    expect(created).toMatchObject({ id: 'novo-id', email: 'marcos@arena.com', role: 'ORGANIZER' });
    expect(audits(db)).toEqual(['USUARIO_CRIADO']);
  });

  it('nao deve criar cliente pela area administrativa', async () => {
    await expect(
      new UserAdminUseCase(idp(), new FakeDb()).createStaffUser(admin, { nome: 'X', email: 'x@x.com', senha: '12345678', role: 'CLIENT' })
    ).rejects.toBeInstanceOf(ValidationError);
  });

  it('deve desativar usuario no Keycloak e impedir que o admin desative a si mesmo', async () => {
    const db = new FakeDb().on('select id, email from usuarios', [{ id: 'u-1', email: 'alice@email.com' }]);
    const provider = idp();
    const useCase = new UserAdminUseCase(provider, db);

    await useCase.setUserStatus(admin, 'u-1', false);
    expect(provider.setUserEnabled).toHaveBeenCalledWith('u-1', false);
    expect(audits(db)).toEqual(['USUARIO_DESATIVADO']);

    const selfDb = new FakeDb().on('select id, email from usuarios', [{ id: 'adm', email: admin.email }]);
    await expect(new UserAdminUseCase(idp(), selfDb).setUserStatus(admin, 'adm', false)).rejects.toBeInstanceOf(ValidationError);
  });
});
