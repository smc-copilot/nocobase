import {
  decodeProtectedHeader,
  errors,
  jwtVerify,
  type JWTVerifyGetKey,
} from 'jose';

import { clientError } from '../errors.js';

export interface VerifiedIdToken {
  readonly issuer: string;
  readonly subject: string;
  readonly email: string | undefined;
  readonly emailVerified: boolean;
  readonly name: string | undefined;
  readonly claims: Readonly<Record<string, unknown>>;
}

export interface VerifyIdTokenOptions {
  readonly issuer: string;
  readonly audience: string;
  readonly nonce: string;
  readonly getKey: JWTVerifyGetKey;
}

/**
 * Verifies an ID Token signature and the `iss`, `aud`, `exp`, and `nonce` claims.
 * Unsigned tokens are rejected before the signature check.
 */
export async function verifyIdToken(
  token: string,
  options: VerifyIdTokenOptions,
): Promise<VerifiedIdToken> {
  let header: { alg?: string };
  try {
    header = decodeProtectedHeader(token);
  } catch {
    throw clientError(
      'UNAUTHENTICATED',
      'IDENTITY_CLIENT_TOKEN_MALFORMED',
      'The ID token could not be read.',
    );
  }
  if (!header.alg || header.alg.toLowerCase() === 'none') {
    throw clientError(
      'UNAUTHENTICATED',
      'IDENTITY_CLIENT_TOKEN_UNSIGNED',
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
      throw clientError(
        'UNAUTHENTICATED',
        'IDENTITY_CLIENT_ISSUER_MISMATCH',
        'The ID token issuer does not match this application.',
      );
    }
    if (!audienceMatches(payload.aud, options.audience)) {
      throw clientError(
        'UNAUTHENTICATED',
        'IDENTITY_CLIENT_AUDIENCE_MISMATCH',
        'The ID token audience does not match this application.',
      );
    }
    if (typeof payload.sub !== 'string' || payload.sub.trim() === '') {
      throw clientError(
        'UNAUTHENTICATED',
        'IDENTITY_CLIENT_SUBJECT_REQUIRED',
        'The ID token needs a subject.',
      );
    }
    if (payload.nonce !== options.nonce) {
      throw clientError(
        'UNAUTHENTICATED',
        'IDENTITY_CLIENT_NONCE_MISMATCH',
        'The ID token nonce does not match this sign-in.',
      );
    }
    const email = claimString(payload.email);
    return {
      issuer: payload.iss,
      subject: payload.sub,
      email,
      emailVerified: payload.email_verified === true && email !== undefined,
      name: claimString(payload.name),
      claims: { ...payload },
    };
  } catch (error) {
    if (isClientError(error)) throw error;
    if (error instanceof errors.JWTExpired) {
      throw clientError(
        'UNAUTHENTICATED',
        'IDENTITY_CLIENT_TOKEN_EXPIRED',
        'The ID token has expired.',
      );
    }
    if (error instanceof errors.JWTClaimValidationFailed) {
      if (error.claim === 'iss') {
        throw clientError(
          'UNAUTHENTICATED',
          'IDENTITY_CLIENT_ISSUER_MISMATCH',
          'The ID token issuer does not match this application.',
        );
      }
      if (error.claim === 'aud') {
        throw clientError(
          'UNAUTHENTICATED',
          'IDENTITY_CLIENT_AUDIENCE_MISMATCH',
          'The ID token audience does not match this application.',
        );
      }
    }
    throw clientError(
      'UNAUTHENTICATED',
      'IDENTITY_CLIENT_TOKEN_INVALID',
      'The ID token could not be verified.',
    );
  }
}

function audienceMatches(audience: unknown, expected: string): boolean {
  if (typeof audience === 'string') return audience === expected;
  return Array.isArray(audience) && audience.includes(expected);
}

function claimString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function isClientError(error: unknown): error is { readonly domain: string } {
  return (
    typeof error === 'object' &&
    error !== null &&
    'domain' in error &&
    (error as { domain?: string }).domain === 'identityClient'
  );
}
