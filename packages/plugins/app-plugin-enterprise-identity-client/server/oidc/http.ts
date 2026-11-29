import { clientError } from '../errors.js';
import { randomToken, sha256Base64Url } from './seal.js';

export interface OidcDiscovery {
  readonly issuer: string;
  readonly authorizationEndpoint: string;
  readonly tokenEndpoint: string;
  readonly jwksUri: string;
}

export interface OidcAuthorizeRequest {
  readonly authorizationEndpoint: string;
  readonly clientId: string;
  readonly redirectUri: string;
  readonly scopes: string;
  readonly state: string;
  readonly nonce: string;
  readonly codeChallenge: string;
}

export function createPkce(): {
  readonly verifier: string;
  readonly challenge: string;
} {
  const verifier = randomToken();
  return { verifier, challenge: sha256Base64Url(verifier) };
}

export function authorizationUrl(input: OidcAuthorizeRequest): string {
  const url = new URL(input.authorizationEndpoint);
  url.searchParams.set('client_id', input.clientId);
  url.searchParams.set('redirect_uri', input.redirectUri);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('scope', input.scopes);
  url.searchParams.set('state', input.state);
  url.searchParams.set('nonce', input.nonce);
  url.searchParams.set('code_challenge', input.codeChallenge);
  url.searchParams.set('code_challenge_method', 'S256');
  return url.toString();
}

export async function fetchDiscovery(
  issuer: string,
  fetchImpl: typeof fetch,
): Promise<OidcDiscovery> {
  const url = `${issuer.replace(/\/+$/u, '')}/.well-known/openid-configuration`;
  const body = await requestJson(fetchImpl, url, { method: 'GET' });
  if (!isRecord(body)) {
    throw clientError(
      'FAILED_PRECONDITION',
      'IDENTITY_CLIENT_DISCOVERY_INVALID',
      'The OpenID discovery document was not an object.',
    );
  }
  const discoveredIssuer = requiredString(body.issuer, 'issuer');
  if (discoveredIssuer.replace(/\/+$/u, '') !== issuer.replace(/\/+$/u, '')) {
    throw clientError(
      'FAILED_PRECONDITION',
      'IDENTITY_CLIENT_DISCOVERY_INVALID',
      'The discovery issuer does not match the configured issuer.',
    );
  }
  return {
    issuer: discoveredIssuer,
    authorizationEndpoint: requiredString(
      body.authorization_endpoint,
      'authorization endpoint',
    ),
    tokenEndpoint: requiredString(body.token_endpoint, 'token endpoint'),
    jwksUri: requiredString(body.jwks_uri, 'jwks uri'),
  };
}

export async function exchangeCode(
  input: {
    readonly tokenEndpoint: string;
    readonly clientId: string;
    readonly clientSecret: string;
    readonly redirectUri: string;
    readonly code: string;
    readonly codeVerifier: string;
  },
  fetchImpl: typeof fetch,
): Promise<{ readonly idToken: string }> {
  const fields = new URLSearchParams({
    grant_type: 'authorization_code',
    code: input.code,
    redirect_uri: input.redirectUri,
    code_verifier: input.codeVerifier,
    client_id: input.clientId,
    client_secret: input.clientSecret,
  });
  const body = await requestJson(fetchImpl, input.tokenEndpoint, {
    method: 'POST',
    headers: {
      accept: 'application/json',
      'content-type': 'application/x-www-form-urlencoded',
    },
    body: fields,
  });
  if (!isRecord(body) || typeof body.id_token !== 'string' || !body.id_token) {
    throw clientError(
      'UNAUTHENTICATED',
      'IDENTITY_CLIENT_TOKEN_ENDPOINT',
      'The token response did not include an ID token.',
    );
  }
  return { idToken: body.id_token };
}

async function requestJson(
  fetchImpl: typeof fetch,
  url: string,
  init: RequestInit,
): Promise<unknown> {
  let response: Response;
  try {
    response = await fetchImpl(url, init);
  } catch {
    throw clientError(
      'UNAVAILABLE',
      'IDENTITY_CLIENT_OIDC_NETWORK',
      'The identity provider could not be reached.',
    );
  }
  const text = await response.text();
  if (!response.ok) {
    throw clientError(
      'UNAVAILABLE',
      'IDENTITY_CLIENT_OIDC_ENDPOINT',
      'The identity provider rejected the request.',
    );
  }
  try {
    return text ? (JSON.parse(text) as unknown) : undefined;
  } catch {
    throw clientError(
      'FAILED_PRECONDITION',
      'IDENTITY_CLIENT_OIDC_ENDPOINT',
      'The identity provider response was not JSON.',
    );
  }
}

function requiredString(value: unknown, label: string): string {
  if (typeof value !== 'string' || !value.trim()) {
    throw clientError(
      'FAILED_PRECONDITION',
      'IDENTITY_CLIENT_DISCOVERY_INVALID',
      `The discovery document is missing ${label}.`,
    );
  }
  return value;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
