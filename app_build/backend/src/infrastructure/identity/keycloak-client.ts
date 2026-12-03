import { IIdentityProvider, NewIdentity, TokenSet } from '../../application/identity.js';
import { AppError, ConflictError } from '../../application/errors.js';
import { ENV } from '../../config/env.js';

interface KeycloakTokenResponse {
  access_token: string;
  refresh_token: string;
  expires_in: number;
  refresh_expires_in: number;
}

/**
 * Integração com o Keycloak via OpenID Connect (password grant e refresh) e Admin REST API
 * (service account do cliente pulsepass-api com manage-users).
 */
export class KeycloakClient implements IIdentityProvider {
  private adminToken: { value: string; expiresAt: number } | null = null;

  constructor(
    private readonly baseUrl: string = ENV.KEYCLOAK_URL,
    private readonly realm: string = ENV.KEYCLOAK_REALM,
    private readonly clientId: string = ENV.KEYCLOAK_CLIENT_ID,
    private readonly clientSecret: string = ENV.KEYCLOAK_CLIENT_SECRET
  ) {}

  private get oidcUrl(): string {
    return `${this.baseUrl}/realms/${this.realm}/protocol/openid-connect`;
  }

  private get adminUrl(): string {
    return `${this.baseUrl}/admin/realms/${this.realm}`;
  }

  async passwordLogin(email: string, password: string): Promise<TokenSet> {
    const response = await this.tokenRequest({ grant_type: 'password', username: email, password, scope: 'openid profile email' });
    if (response.status === 400 || response.status === 401) {
      throw new AppError(401, 'CREDENCIAIS_INVALIDAS', 'E-mail ou senha incorretos, ou conta desativada.');
    }
    return await this.parseTokens(response);
  }

  async refresh(refreshToken: string): Promise<TokenSet> {
    const response = await this.tokenRequest({ grant_type: 'refresh_token', refresh_token: refreshToken });
    return await this.parseTokens(response);
  }

  async logout(refreshToken: string): Promise<void> {
    await fetch(`${this.oidcUrl}/logout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: this.clientId, client_secret: this.clientSecret, refresh_token: refreshToken }),
    });
  }

  async createUser(identity: NewIdentity): Promise<string> {
    const [firstName, ...rest] = identity.nome.split(/\s+/);
    const response = await this.adminRequest('/users', 'POST', {
      username: identity.email,
      email: identity.email,
      firstName,
      lastName: rest.join(' ') || firstName,
      enabled: true,
      emailVerified: true,
      credentials: [{ type: 'password', value: identity.senha, temporary: false }],
    });
    if (response.status === 409) {
      throw new ConflictError('EMAIL_EM_USO', 'Já existe uma conta com este e-mail.');
    }
    if (response.status !== 201) {
      throw new Error(`Keycloak recusou a criação do usuário (HTTP ${response.status}).`);
    }

    const userId = response.headers.get('location')!.split('/').pop()!;

    const roleResponse = await this.adminRequest(`/roles/${identity.role}`, 'GET');
    const role = await roleResponse.json();
    const mapping = await this.adminRequest(`/users/${userId}/role-mappings/realm`, 'POST', [role]);
    if (!mapping.ok) throw new Error(`Falha ao atribuir o papel ${identity.role} (HTTP ${mapping.status}).`);

    return userId;
  }

  async setUserEnabled(userId: string, enabled: boolean): Promise<void> {
    const response = await this.adminRequest(`/users/${userId}`, 'PUT', { enabled });
    if (!response.ok) throw new Error(`Falha ao alterar o status do usuário (HTTP ${response.status}).`);
  }

  private async tokenRequest(params: Record<string, string>): Promise<Response> {
    return await fetch(`${this.oidcUrl}/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: this.clientId, client_secret: this.clientSecret, ...params }),
      signal: AbortSignal.timeout(5000),
    });
  }

  private async parseTokens(response: Response): Promise<TokenSet> {
    if (!response.ok) throw new Error(`Keycloak respondeu HTTP ${response.status}`);
    const body = (await response.json()) as KeycloakTokenResponse;
    return {
      accessToken: body.access_token,
      refreshToken: body.refresh_token,
      expiresIn: body.expires_in,
      refreshExpiresIn: body.refresh_expires_in,
    };
  }

  private async adminRequest(path: string, method: string, body?: unknown): Promise<Response> {
    const token = await this.getAdminToken();
    return await fetch(`${this.adminUrl}${path}`, {
      method,
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(5000),
    });
  }

  private async getAdminToken(): Promise<string> {
    if (this.adminToken && this.adminToken.expiresAt > Date.now()) return this.adminToken.value;
    const response = await this.tokenRequest({ grant_type: 'client_credentials' });
    const tokens = await this.parseTokens(response);
    this.adminToken = { value: tokens.accessToken, expiresAt: Date.now() + (tokens.expiresIn - 30) * 1000 };
    return tokens.accessToken;
  }
}
