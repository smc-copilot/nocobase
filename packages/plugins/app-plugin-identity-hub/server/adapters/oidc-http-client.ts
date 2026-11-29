import { hubError } from '../errors.js';
import type {
  OidcClient,
  OidcCodeExchange,
  OidcDiscoveryDocument,
} from './types.js';

const BASIC = 'client_secret_basic';
const POST = 'client_secret_post';
const OAUTH_ERROR_CODE = /^[a-z0-9_]+$/u;

export interface HttpOidcClientOptions {
  readonly issuer: string;
  readonly discoveryUrl: string;
  readonly clientId: string;
  readonly clientSecret: string;
  readonly redirectUri: string;
  readonly tokenEndpointAuthMethod?: string;
  readonly fetch?: typeof fetch;
}

export class HttpOidcClient implements OidcClient {
  readonly #issuer: string;
  readonly #discoveryUrl: string;
  readonly #clientId: string;
  readonly #clientSecret: string;
  readonly #redirectUri: string;
  readonly #tokenEndpointAuthMethod: string | undefined;
  readonly #fetch: typeof fetch;

  public constructor(options: HttpOidcClientOptions) {
    this.#issuer = requiredConfig(options.issuer, 'issuer');
    this.#discoveryUrl = requiredConfig(options.discoveryUrl, 'discovery URL');
    this.#clientId = requiredConfig(options.clientId, 'client id');
    this.#clientSecret = requiredConfig(options.clientSecret, 'client secret');
    this.#redirectUri = requiredConfig(options.redirectUri, 'redirect URI');
    const method = options.tokenEndpointAuthMethod?.trim();
    this.#tokenEndpointAuthMethod = method ? method : undefined;
    this.#fetch = options.fetch ?? globalThis.fetch;
  }

  public async fetchDiscovery(
    discoveryUrl: string = this.#discoveryUrl,
  ): Promise<OidcDiscoveryDocument> {
    assertHttpUrl(discoveryUrl, 'discovery URL');
    const body = await this.#request(
      discoveryUrl,
      { method: 'GET' },
      {
        status: 'FAILED_PRECONDITION',
        reason: 'IDENTITY_HUB_OIDC_DISCOVERY_INVALID',
      },
    );
    return parseDiscovery(body, this.#issuer);
  }

  public async exchangeCode(
    input: OidcCodeExchange,
  ): Promise<{ readonly idToken: string; readonly accessToken?: string }> {
    if (!input.code) {
      throw hubError(
        'INVALID_ARGUMENT',
        'IDENTITY_HUB_OIDC_CODE_REQUIRED',
        'OIDC authentication needs an authorization code.',
      );
    }
    if (!input.codeVerifier) {
      throw hubError(
        'INVALID_ARGUMENT',
        'IDENTITY_HUB_OIDC_CODE_VERIFIER_REQUIRED',
        'OIDC authentication needs a PKCE code verifier.',
      );
    }
    const discovery = await this.fetchDiscovery();
    const method = selectAuthMethod(discovery, this.#tokenEndpointAuthMethod);
    const redirectUri = input.redirectUri ?? this.#redirectUri;
    const fields = new URLSearchParams({
      grant_type: 'authorization_code',
      code: input.code,
      redirect_uri: redirectUri,
      code_verifier: input.codeVerifier,
    });
    const headers = new Headers({
      accept: 'application/json',
      'content-type': 'application/x-www-form-urlencoded',
    });
    // Always send client_id in the form body. Some AS (including Casdoor)
    // look up the application from the body even when Basic auth is used.
    fields.set('client_id', this.#clientId);
    if (method === BASIC) {
      headers.set(
        'authorization',
        basicAuthorization(this.#clientId, this.#clientSecret),
      );
    } else {
      fields.set('client_secret', this.#clientSecret);
    }
    const body = await this.#request(
      discovery.tokenEndpoint,
      { method: 'POST', headers, body: fields },
      {
        status: 'UNAUTHENTICATED',
        reason: 'IDENTITY_HUB_OIDC_TOKEN_ENDPOINT',
      },
    );
    if (
      !isRecord(body) ||
      typeof body.id_token !== 'string' ||
      !body.id_token
    ) {
      throw hubError(
        'UNAUTHENTICATED',
        'IDENTITY_HUB_OIDC_TOKEN_ENDPOINT',
        'The token response did not include an ID token.',
      );
    }
    const accessToken =
      typeof body.access_token === 'string' && body.access_token
        ? body.access_token
        : undefined;
    return accessToken
      ? { idToken: body.id_token, accessToken }
      : { idToken: body.id_token };
  }

  public async fetchJwks(): Promise<{ readonly keys: readonly unknown[] }> {
    const discovery = await this.fetchDiscovery();
    const body = await this.#request(
      discovery.jwksUri,
      { method: 'GET' },
      {
        status: 'UNAVAILABLE',
        reason: 'IDENTITY_HUB_OIDC_JWKS',
      },
    );
    if (!isRecord(body) || !Array.isArray(body.keys)) {
      throw hubError(
        'FAILED_PRECONDITION',
        'IDENTITY_HUB_OIDC_JWKS',
        'The JWKS response did not include keys.',
      );
    }
    return { keys: body.keys };
  }

  public async fetchUserInfo(
    accessToken: string,
  ): Promise<Readonly<Record<string, unknown>>> {
    if (!accessToken) {
      throw hubError(
        'INVALID_ARGUMENT',
        'IDENTITY_HUB_OIDC_USERINFO',
        'UserInfo needs an access token.',
      );
    }
    const discovery = await this.fetchDiscovery();
    if (!discovery.userInfoEndpoint) {
      throw hubError(
        'FAILED_PRECONDITION',
        'IDENTITY_HUB_OIDC_USERINFO',
        'The discovery document has no userinfo endpoint.',
      );
    }
    const body = await this.#request(
      discovery.userInfoEndpoint,
      {
        method: 'GET',
        headers: {
          accept: 'application/json',
          authorization: `Bearer ${accessToken}`,
        },
      },
      { status: 'UNAUTHENTICATED', reason: 'IDENTITY_HUB_OIDC_USERINFO' },
    );
    if (!isRecord(body)) {
      throw hubError(
        'UNAUTHENTICATED',
        'IDENTITY_HUB_OIDC_USERINFO',
        'The userinfo response was not an object.',
      );
    }
    return body;
  }

  async #request(
    url: string,
    init: RequestInit,
    failure: {
      readonly status:
        'FAILED_PRECONDITION' | 'UNAUTHENTICATED' | 'UNAVAILABLE';
      readonly reason: string;
    },
  ): Promise<unknown> {
    let response: Response;
    try {
      response = await this.#fetch(url, init);
    } catch {
      throw hubError(
        'UNAVAILABLE',
        'IDENTITY_HUB_OIDC_NETWORK',
        'The OIDC endpoint could not be reached.',
      );
    }
    const body = await readJson(response);
    if (response.ok) return body;
    const oauthError =
      isRecord(body) && typeof body.error === 'string' ? body.error : undefined;
    const oauthDescription =
      isRecord(body) && typeof body.error_description === 'string'
        ? body.error_description.trim()
        : '';
    const suffix =
      oauthError && OAUTH_ERROR_CODE.test(oauthError) ? ` (${oauthError})` : '';
    const detail =
      oauthDescription && oauthDescription.length <= 200
        ? ` ${oauthDescription}`
        : '';
    throw hubError(
      failure.status,
      failure.reason,
      redact(
        `The OIDC request failed with status ${response.status}${suffix}.${detail}`,
        this.#clientSecret,
      ),
    );
  }
}

export function createHttpOidcClient(
  options: HttpOidcClientOptions,
): HttpOidcClient {
  return new HttpOidcClient(options);
}

function requiredConfig(value: string, label: string): string {
  if (typeof value !== 'string' || value.length === 0) {
    throw hubError(
      'FAILED_PRECONDITION',
      'IDENTITY_HUB_OIDC_CLIENT_CONFIG',
      `The OIDC client needs a ${label}.`,
    );
  }
  return value;
}

function parseDiscovery(
  body: unknown,
  expectedIssuer: string,
): OidcDiscoveryDocument {
  if (!isRecord(body)) {
    throw hubError(
      'FAILED_PRECONDITION',
      'IDENTITY_HUB_OIDC_DISCOVERY_INVALID',
      'The discovery document is not an object.',
    );
  }
  const issuer = requireString(body, 'issuer');
  if (issuer !== expectedIssuer) {
    throw hubError(
      'FAILED_PRECONDITION',
      'IDENTITY_HUB_OIDC_DISCOVERY_ISSUER_MISMATCH',
      'The discovery issuer does not match the configured issuer.',
    );
  }
  const userInfoEndpoint = optionalString(body, 'userinfo_endpoint');
  if (userInfoEndpoint !== undefined)
    assertHttpUrl(userInfoEndpoint, 'userinfo_endpoint');
  const authorizationEndpoint = requireHttpString(
    body,
    'authorization_endpoint',
  );
  const tokenEndpoint = requireHttpString(body, 'token_endpoint');
  const jwksUri = requireHttpString(body, 'jwks_uri');
  return {
    issuer,
    authorizationEndpoint,
    tokenEndpoint,
    jwksUri,
    ...(userInfoEndpoint !== undefined ? { userInfoEndpoint } : {}),
    responseTypesSupported: requireStringArray(
      body,
      'response_types_supported',
    ),
    subjectTypesSupported: requireStringArray(body, 'subject_types_supported'),
    idTokenSigningAlgValuesSupported: requireStringArray(
      body,
      'id_token_signing_alg_values_supported',
    ),
    ...authMethods(body),
  };
}

function authMethods(
  body: Record<string, unknown>,
): Pick<OidcDiscoveryDocument, 'tokenEndpointAuthMethodsSupported'> {
  if (
    !Object.hasOwn(body, 'token_endpoint_auth_methods_supported') ||
    body.token_endpoint_auth_methods_supported === undefined
  ) {
    return {};
  }
  return {
    tokenEndpointAuthMethodsSupported: requireStringArray(
      body,
      'token_endpoint_auth_methods_supported',
      true,
    ),
  };
}

function selectAuthMethod(
  discovery: OidcDiscoveryDocument,
  configured: string | undefined,
): typeof BASIC | typeof POST {
  const supported = discovery.tokenEndpointAuthMethodsSupported;
  const allows = (method: string): boolean =>
    supported === undefined || supported.includes(method);
  if (configured !== undefined) {
    if (configured !== BASIC && configured !== POST) {
      throw unsupportedAuthMethod();
    }
    if (!allows(configured)) throw unsupportedAuthMethod();
    return configured;
  }
  if (allows(BASIC)) return BASIC;
  if (allows(POST)) return POST;
  throw unsupportedAuthMethod();
}

function unsupportedAuthMethod(): ReturnType<typeof hubError> {
  return hubError(
    'FAILED_PRECONDITION',
    'IDENTITY_HUB_OIDC_AUTH_METHOD',
    'The token endpoint auth method is not supported.',
  );
}

function requireString(body: Record<string, unknown>, key: string): string {
  const value = body[key];
  if (typeof value !== 'string' || value.length === 0) {
    throw hubError(
      'FAILED_PRECONDITION',
      'IDENTITY_HUB_OIDC_DISCOVERY_INVALID',
      `The discovery document is missing ${key}.`,
    );
  }
  return value;
}

function optionalString(
  body: Record<string, unknown>,
  key: string,
): string | undefined {
  if (!Object.hasOwn(body, key) || body[key] === undefined) return undefined;
  return requireString(body, key);
}

function requireHttpString(body: Record<string, unknown>, key: string): string {
  const value = requireString(body, key);
  assertHttpUrl(value, key);
  return value;
}

function requireStringArray(
  body: Record<string, unknown>,
  key: string,
  allowEmpty = false,
): readonly string[] {
  const value = body[key];
  if (!Array.isArray(value) || (!allowEmpty && value.length === 0)) {
    throw hubError(
      'FAILED_PRECONDITION',
      'IDENTITY_HUB_OIDC_DISCOVERY_INVALID',
      `The discovery document is missing ${key}.`,
    );
  }
  const strings: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string' || item.length === 0) {
      throw hubError(
        'FAILED_PRECONDITION',
        'IDENTITY_HUB_OIDC_DISCOVERY_INVALID',
        `The discovery document is missing ${key}.`,
      );
    }
    strings.push(item);
  }
  return strings;
}

function assertHttpUrl(value: string, field: string): void {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw hubError(
      'FAILED_PRECONDITION',
      'IDENTITY_HUB_OIDC_DISCOVERY_INVALID',
      `The discovery document has an invalid ${field}.`,
    );
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw hubError(
      'FAILED_PRECONDITION',
      'IDENTITY_HUB_OIDC_DISCOVERY_INVALID',
      `The discovery document has an invalid ${field}.`,
    );
  }
}

function basicAuthorization(clientId: string, clientSecret: string): string {
  const encoded = `${formEncode(clientId)}:${formEncode(clientSecret)}`;
  return `Basic ${Buffer.from(encoded, 'utf8').toString('base64')}`;
}

function formEncode(value: string): string {
  return encodeURIComponent(value).replaceAll('%20', '+');
}

function redact(message: string, secret: string): string {
  if (secret.length < 8 || !message.includes(secret)) return message;
  return message.split(secret).join('[redacted]');
}

async function readJson(response: Response): Promise<unknown> {
  const text = await response.text();
  if (text.trim() === '') return undefined;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
