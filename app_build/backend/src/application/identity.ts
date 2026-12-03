export type Role = 'CLIENT' | 'ORGANIZER' | 'OPERATOR' | 'ADMIN';
export const ROLES: Role[] = ['CLIENT', 'ORGANIZER', 'OPERATOR', 'ADMIN'];
// Quando o usuário tem mais de um papel, vale o de maior privilégio.
const ROLE_PRIORITY: Role[] = ['ADMIN', 'ORGANIZER', 'OPERATOR', 'CLIENT'];

export interface AuthUser {
  id: string;
  email: string;
  role: Role;
  nome: string;
}

export interface TokenSet {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
  refreshExpiresIn: number;
}

export interface NewIdentity {
  nome: string;
  email: string;
  senha: string;
  role: Role;
}

export interface IIdentityProvider {
  passwordLogin(email: string, password: string): Promise<TokenSet>;
  refresh(refreshToken: string): Promise<TokenSet>;
  logout(refreshToken: string): Promise<void>;
  createUser(identity: NewIdentity): Promise<string>;
  setUserEnabled(userId: string, enabled: boolean): Promise<void>;
}

export interface SessionData {
  refreshToken: string;
  userId: string;
}

export interface ISessionStore {
  save(sessionId: string, data: SessionData, ttlSeconds: number): Promise<void>;
  get(sessionId: string): Promise<SessionData | null>;
  delete(sessionId: string): Promise<void>;
}

export type AccessTokenVerifier = (token: string) => Promise<AuthUser>;

/**
 * Converte as claims do access token do Keycloak no usuário da aplicação.
 */
export function mapClaimsToUser(claims: Record<string, any>): AuthUser {
  const realmRoles: string[] = claims.realm_access?.roles || [];
  const role = ROLE_PRIORITY.find((r) => realmRoles.includes(r));
  if (!claims.sub || !role) {
    throw new Error('Token sem identificador ou sem papel da plataforma.');
  }
  return {
    id: claims.sub,
    email: claims.email || claims.preferred_username,
    nome: claims.name || claims.preferred_username,
    role,
  };
}
