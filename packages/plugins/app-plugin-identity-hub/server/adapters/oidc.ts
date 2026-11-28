import { ApiError } from '@nocobase/app-server/router';
import {
  decodeProtectedHeader,
  errors,
  jwtVerify,
  type JWTVerifyGetKey,
} from 'jose';

import { hubError } from '../errors.js';
import { claimMappingFrom, extractIdentity } from './claim-mapping.js';
import { JwksCache } from './jwks-cache.js';
import {
  assertMatchingState,
  capabilities,
  healthResult,
  notConfigured,
  oidcIdentityKey,
  readConfigString,
} from './support.js';
import type {
  AdapterDependencies,
  AuthenticationInput,
  IdentityProviderAdapter,
  IdentityResolveInput,
  OidcClient,
  OidcVerifyChecks,
  ProviderBinding,
  ProviderCapabilities,
  ProviderHealth,
  VerifiedIdentity,
  VerifiedIdToken,
} from './types.js';

export interface VerifyIdTokenOptions extends OidcVerifyChecks {
  readonly getKey: JWTVerifyGetKey;
}

/**
 * Verifies an OIDC ID token. `getKey` is injected so tests can pass a known key.
 * `alg=none` and unsigned tokens are rejected before the signature check.
 * `exp` and `iat` must be present; `iss` is never filled from configuration.
 */
export async function verifyIdToken(
  token: string,
  options: VerifyIdTokenOptions,
): Promise<VerifiedIdToken> {
  let header: { alg?: string; kid?: string };
  try {
    header = decodeProtectedHeader(token);
  } catch {
    throw oidcError(
      'IDENTITY_HUB_OIDC_TOKEN_MALFORMED',
      'The ID token could not be read.',
    );
  }
  if (!header.alg || header.alg.toLowerCase() === 'none') {
    throw oidcError(
      'IDENTITY_HUB_OIDC_TOKEN_UNSIGNED',
      'Unsigned ID tokens are rejected.',
    );
  }

  try {
    const { payload } = await jwtVerify(token, options.getKey, {
      issuer: options.issuer,
      audience: options.audience,
      requiredClaims: ['exp', 'iat', 'sub'],
    });

    if (typeof payload.iss !== 'string' || payload.iss !== options.issuer) {
      throw oidcError(
        'IDENTITY_HUB_OIDC_ISSUER_MISMATCH',
        'The ID token issuer does not match the provider.',
      );
    }
    if (typeof payload.sub !== 'string' || payload.sub.trim() === '') {
      throw oidcError(
        'IDENTITY_HUB_OIDC_SUBJECT_REQUIRED',
        'The ID token needs a subject.',
      );
    }

    assertAudienceAndAzp(payload.aud, payload.azp, options.audience);

    if (options.nonce !== undefined && payload.nonce !== options.nonce) {
      throw oidcError(
        'IDENTITY_HUB_OIDC_NONCE_MISMATCH',
        'The ID token nonce does not match.',
      );
    }

    return {
      iss: payload.iss,
      sub: payload.sub,
      claims: { ...payload },
    };
  } catch (error) {
    if (error instanceof ApiError) throw error;
    if (error instanceof errors.JWTExpired) {
      throw oidcError(
        'IDENTITY_HUB_OIDC_TOKEN_EXPIRED',
        'The ID token is not currently valid.',
      );
    }
    if (error instanceof errors.JWKSNoMatchingKey) {
      throw oidcError(
        'IDENTITY_HUB_OIDC_KID_UNKNOWN',
        'The ID token key id is not present in the provider JWKS.',
      );
    }
    if (error instanceof errors.JWTClaimValidationFailed) {
      if (error.claim === 'iss') {
        throw oidcError(
          'IDENTITY_HUB_OIDC_ISSUER_MISMATCH',
          'The ID token issuer does not match the provider.',
        );
      }
      if (error.claim === 'aud') {
        throw oidcError(
          'IDENTITY_HUB_OIDC_AUDIENCE_MISMATCH',
          'The ID token audience does not match the client.',
        );
      }
      if (error.claim === 'exp' && error.reason === 'missing') {
        throw oidcError(
          'IDENTITY_HUB_OIDC_EXP_REQUIRED',
          'The ID token needs an expiration.',
        );
      }
      if (error.claim === 'iat' && error.reason === 'missing') {
        throw oidcError(
          'IDENTITY_HUB_OIDC_IAT_REQUIRED',
          'The ID token needs an issued-at time.',
        );
      }
      if (error.claim === 'sub') {
        throw oidcError(
          'IDENTITY_HUB_OIDC_SUBJECT_REQUIRED',
          'The ID token needs a subject.',
        );
      }
      if (error.claim === 'exp' || error.claim === 'nbf') {
        throw oidcError(
          'IDENTITY_HUB_OIDC_TOKEN_EXPIRED',
          'The ID token is not currently valid.',
        );
      }
    }
    throw oidcError(
      'IDENTITY_HUB_OIDC_TOKEN_REJECTED',
      'The ID token was rejected.',
    );
  }
}

function assertAudienceAndAzp(
  aud: unknown,
  azp: unknown,
  expectedClientId: string,
): void {
  const audiences = Array.isArray(aud)
    ? aud
    : typeof aud === 'string'
      ? [aud]
      : [];
  if (!audiences.includes(expectedClientId)) {
    throw oidcError(
      'IDENTITY_HUB_OIDC_AUDIENCE_MISMATCH',
      'The ID token audience does not match the client.',
    );
  }
  if (Array.isArray(aud) && aud.length > 1 && azp !== expectedClientId) {
    throw oidcError(
      'IDENTITY_HUB_OIDC_AZP_MISMATCH',
      'The ID token authorized party does not match the client.',
    );
  }
}

export class OidcAdapter implements IdentityProviderAdapter {
  public readonly providerType = 'oidc' as const;
  private cachedJwks?: JwksCache;

  public constructor(
    private readonly provider: ProviderBinding,
    private readonly deps: AdapterDependencies = {},
  ) {}

  public capabilities(): ProviderCapabilities {
    return capabilities({
      authenticate: true,
      resolveIdentity: true,
      userInfo: true,
    });
  }

  public async healthCheck(): Promise<ProviderHealth> {
    const client = this.deps.oidc;
    if (!client) throw notConfigured('OIDC client');
    if (client.fetchDiscovery) {
      await client.fetchDiscovery();
      return healthResult(true, this.now, 'discovery');
    }
    await client.fetchJwks();
    return healthResult(true, this.now, 'jwks');
  }

  public async authenticate(
    input: AuthenticationInput,
  ): Promise<VerifiedIdentity> {
    assertMatchingState(input);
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
    if (!input.nonce) {
      throw hubError(
        'INVALID_ARGUMENT',
        'IDENTITY_HUB_OIDC_NONCE_REQUIRED',
        'OIDC authentication needs a nonce.',
      );
    }
    const exchanged = await this.client().exchangeCode({
      code: input.code,
      codeVerifier: input.codeVerifier,
      redirectUri: input.redirectUri,
    });
    return this.identityFromToken(exchanged.idToken, input.nonce);
  }

  public async resolveIdentity(
    input: IdentityResolveInput,
  ): Promise<VerifiedIdentity> {
    if (!input.idToken) {
      throw hubError(
        'INVALID_ARGUMENT',
        'IDENTITY_HUB_OIDC_TOKEN_REQUIRED',
        'OIDC identity resolution needs an ID token.',
      );
    }
    return this.identityFromToken(input.idToken, input.nonce);
  }

  private get now(): () => Date {
    return this.deps.now ?? (() => new Date());
  }

  private client(): OidcClient {
    if (!this.deps.oidc) throw notConfigured('OIDC client');
    return this.deps.oidc;
  }

  private expectedIssuer(): string {
    const issuer = this.provider.issuer?.trim();
    if (!issuer) {
      throw hubError(
        'FAILED_PRECONDITION',
        'IDENTITY_HUB_OIDC_ISSUER_REQUIRED',
        'The OIDC provider needs an issuer.',
      );
    }
    return issuer;
  }

  /** ID Token audience must be the OIDC client id, never a resource audience. */
  private expectedAudience(): string {
    const clientId =
      readConfigString(this.provider.endpoints, 'clientId') ??
      readConfigString(this.provider.endpoints, 'audience');
    if (!clientId) {
      throw hubError(
        'FAILED_PRECONDITION',
        'IDENTITY_HUB_OIDC_AUDIENCE_REQUIRED',
        'The OIDC provider needs a client id.',
      );
    }
    return clientId;
  }

  private async identityFromToken(
    token: string,
    nonce?: string,
  ): Promise<VerifiedIdentity> {
    const checks = {
      issuer: this.expectedIssuer(),
      audience: this.expectedAudience(),
      ...(nonce !== undefined ? { nonce } : {}),
    };
    const verified = this.deps.oidcVerifier
      ? await this.deps.oidcVerifier.verifyIdToken(token, checks)
      : await verifyIdToken(token, {
          ...checks,
          getKey: this.jwks().createVerifyKey(),
        });
    return this.toIdentity(verified);
  }

  private jwks(): JwksCache {
    if (!this.cachedJwks) {
      this.cachedJwks = new JwksCache({
        fetchDiscovery: async () => {
          const client = this.client();
          if (!client.fetchDiscovery) throw notConfigured('OIDC discovery');
          return client.fetchDiscovery();
        },
        fetchJwks: () => this.client().fetchJwks(),
      });
    }
    return this.cachedJwks;
  }

  private toIdentity(verified: VerifiedIdToken): VerifiedIdentity {
    const claims = extractIdentity(
      verified.iss,
      verified.sub,
      verified.claims,
      claimMappingFrom(this.provider.claimMapping),
    );
    return {
      providerId: this.provider.providerId,
      providerType: 'oidc',
      issuer: verified.iss,
      subject: verified.sub,
      externalId: verified.sub,
      identityKey: oidcIdentityKey(verified.iss, verified.sub),
      claims,
    };
  }
}

function oidcError(reason: string, message: string): ApiError {
  return hubError('UNAUTHENTICATED', reason, message);
}
