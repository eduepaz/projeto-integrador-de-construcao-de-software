import { createRemoteJWKSet, jwtVerify } from 'jose';
import { AccessTokenVerifier, AuthUser, mapClaimsToUser } from '../../application/identity.js';
import { ENV } from '../../config/env.js';

/**
 * Valida o access token RS256 emitido pelo Keycloak com as chaves públicas do JWKS do realm.
 * As chaves ficam em cache no processo, então a validação não faz chamada ao Keycloak a cada requisição.
 */
export function createKeycloakVerifier(
  baseUrl: string = ENV.KEYCLOAK_URL,
  realm: string = ENV.KEYCLOAK_REALM,
  issuer: string = ENV.KEYCLOAK_ISSUER,
  clientId: string = ENV.KEYCLOAK_CLIENT_ID
): AccessTokenVerifier {
  const jwks = createRemoteJWKSet(new URL(`${baseUrl}/realms/${realm}/protocol/openid-connect/certs`));

  return async (token: string): Promise<AuthUser> => {
    const { payload } = await jwtVerify(token, jwks, { issuer, algorithms: ['RS256'] });
    if (payload.azp !== clientId) throw new Error('Token emitido para outro cliente.');
    return mapClaimsToUser(payload as Record<string, any>);
  };
}
