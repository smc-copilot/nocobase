import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from 'jose';
import { describe, expect, it } from 'vitest';

import { ApiError } from '@nocobase/app-server/router';

import { safeReturnTo } from '../../server/rows.js';
import { verifyIdToken } from '../../server/oidc/verify.js';
import {
  defineEnterpriseIdentityClientConfig,
  resolveEnterpriseIdentityConfig,
} from '../../server/config.js';

const issuer = 'https://idp.example';
const audience = 'client-1';

async function signedToken(
  claims: {
    readonly iss?: string;
    readonly aud?: string;
    readonly sub?: string;
    readonly nonce?: string;
    readonly exp?: number;
  } = {},
): Promise<{ token: string; getKey: ReturnType<typeof createLocalJWKSet> }> {
  const { publicKey, privateKey } = await generateKeyPair('RS256', {
    extractable: true,
  });
  const jwk = await exportJWK(publicKey);
  jwk.alg = 'RS256';
  jwk.kid = 'test-key';
  const now = Math.floor(Date.now() / 1000);
  const token = await new SignJWT({ nonce: claims.nonce ?? 'nonce-1' })
    .setProtectedHeader({ alg: 'RS256', kid: 'test-key' })
    .setIssuer(claims.iss ?? issuer)
    .setAudience(claims.aud ?? audience)
    .setSubject(claims.sub ?? 'subject-1')
    .setIssuedAt(claims.exp ? claims.exp - 60 : now)
    .setExpirationTime(claims.exp ?? now + 120)
    .sign(privateKey);
  return { token, getKey: createLocalJWKSet({ keys: [jwk] }) };
}

describe('ID token verification', () => {
  it('accepts a token with the expected issuer, audience, and nonce', async () => {
    const { token, getKey } = await signedToken();
    const verified = await verifyIdToken(token, {
      issuer,
      audience,
      nonce: 'nonce-1',
      getKey,
    });
    expect(verified).toMatchObject({ issuer, subject: 'subject-1' });
  });

  it('rejects a token from the wrong issuer', async () => {
    const { token, getKey } = await signedToken({
      iss: 'https://other.example',
    });
    await expect(
      verifyIdToken(token, { issuer, audience, nonce: 'nonce-1', getKey }),
    ).rejects.toMatchObject({ reason: 'IDENTITY_CLIENT_ISSUER_MISMATCH' });
  });

  it('rejects a token for the wrong audience', async () => {
    const { token, getKey } = await signedToken({ aud: 'other-client' });
    await expect(
      verifyIdToken(token, { issuer, audience, nonce: 'nonce-1', getKey }),
    ).rejects.toMatchObject({ reason: 'IDENTITY_CLIENT_AUDIENCE_MISMATCH' });
  });

  it('rejects an expired token', async () => {
    const { token, getKey } = await signedToken({
      exp: Math.floor(Date.now() / 1000) - 120,
    });
    await expect(
      verifyIdToken(token, { issuer, audience, nonce: 'nonce-1', getKey }),
    ).rejects.toMatchObject({ reason: 'IDENTITY_CLIENT_TOKEN_EXPIRED' });
  });

  it('rejects a token with the wrong nonce', async () => {
    const { token, getKey } = await signedToken({ nonce: 'other-nonce' });
    await expect(
      verifyIdToken(token, { issuer, audience, nonce: 'nonce-1', getKey }),
    ).rejects.toMatchObject({ reason: 'IDENTITY_CLIENT_NONCE_MISMATCH' });
  });

  it('rejects an unsigned token', async () => {
    const header = Buffer.from(JSON.stringify({ alg: 'none' })).toString(
      'base64url',
    );
    const payload = Buffer.from(
      JSON.stringify({ iss: issuer, sub: 'subject-1', nonce: 'nonce-1' }),
    ).toString('base64url');
    await expect(
      verifyIdToken(`${header}.${payload}.`, {
        issuer,
        audience,
        nonce: 'nonce-1',
        getKey: () => {
          throw new Error('unsigned tokens are not verified');
        },
      }),
    ).rejects.toBeInstanceOf(ApiError);
  });
});

describe('enterprise identity configuration', () => {
  it('defaults the callback path and scopes and maps environment variables', () => {
    const factory = defineEnterpriseIdentityClientConfig();
    expect(factory({} as never)).toMatchObject({
      callbackPath: '/api/identityClient/callback',
      scopes: 'openid profile email',
      linkMode: false,
    });
    expect(factory.rules?.env?.ENTERPRISE_IDENTITY_ISSUER).toMatchObject({
      path: 'issuer',
    });
    expect(
      factory.rules?.env?.ENTERPRISE_IDENTITY_DEPLOYMENT_KEY,
    ).toMatchObject({
      path: 'deploymentKey',
      secret: true,
    });
  });

  it('resolves a client secret from the named environment variable', () => {
    const resolved = resolveEnterpriseIdentityConfig(
      {
        issuer: 'https://idp.example/',
        clientId: 'client-1',
        clientSecretRef: 'OIDC_SECRET',
        identityHubUrl: 'https://hub.example/main/',
        deploymentId: 'dep-1',
        deploymentKey: 'key-1',
        appId: 'app-1',
      },
      { OIDC_SECRET: 'from-env' },
    );
    expect(resolved).toMatchObject({
      issuer: 'https://idp.example',
      clientSecret: 'from-env',
      identityHubUrl: 'https://hub.example/main',
    });
  });

  it('keeps return targets on this application', () => {
    expect(safeReturnTo('/records/1', '/')).toBe('/records/1');
    expect(safeReturnTo('https://evil.example', '/')).toBe('/');
    expect(safeReturnTo('//evil.example', '/')).toBe('/');
  });
});
