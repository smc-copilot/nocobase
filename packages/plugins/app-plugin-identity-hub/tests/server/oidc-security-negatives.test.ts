import '../helpers/clear-db-env.js';

import { fileURLToPath } from 'node:url';

import { createDatabaseTest } from '@nocobase/app-testing/server';
import type { DatabaseManager } from '@nocobase/db';
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from 'jose';
import { describe, expect, it } from 'vitest';

import { JwksCache } from '../../server/adapters/jwks-cache.js';
import { verifyIdToken } from '../../server/adapters/oidc.js';
import { createEnvSecretResolver } from '../../server/adapters/secret-resolver.js';
import { InMemoryOutboxPublisher } from '../../server/outbox.js';
import { HubRuntime } from '../../server/runtime.js';
import { createIdentityHubServices } from '../../server/services/create.js';
import type { IdentityHubServices } from '../../server/services/create.js';
import { OidcFlowService } from '../../server/services/oidc-flow.js';

const ISSUER = 'https://idp.example';
const CLIENT_ID = 'hub-client';
const REDIRECT = 'https://app.example/cb';
const SECRET = 'test-only-oidc-client-secret';
const LEAK = 'LEAK-OIDC-SECRET-9f3a';

process.env.OIDC_FLOW_TEST_SECRET = SECRET;
process.env.IDENTITY_HUB_OIDC_TX_SEED = 'identity-hub-oidc-flow-test';

async function rsa(kid: string) {
  const { privateKey, publicKey } = await generateKeyPair('RS256', {
    extractable: true,
  });
  const jwk = await exportJWK(publicKey);
  jwk.kid = kid;
  jwk.alg = 'RS256';
  jwk.use = 'sig';
  return { privateKey, jwk };
}

function sign(
  privateKey: globalThis.CryptoKey,
  input: {
    readonly kid?: string;
    readonly subject?: string | false;
    readonly issuer?: string | false;
    readonly audience?: string | string[];
    readonly exp?: number | false;
    readonly iat?: number | false;
    readonly azp?: string;
    readonly nonce?: string;
    readonly claims?: Record<string, unknown>;
  } = {},
): Promise<string> {
  const jwt = new SignJWT({
    ...(input.claims ?? {}),
    ...(input.azp ? { azp: input.azp } : {}),
    ...(input.nonce ? { nonce: input.nonce } : {}),
  }).setProtectedHeader({ alg: 'RS256', kid: input.kid ?? 'kid-1' });
  if (input.issuer !== false) jwt.setIssuer(input.issuer ?? ISSUER);
  if (input.subject !== false) jwt.setSubject(input.subject ?? 'user-1');
  jwt.setAudience(input.audience ?? CLIENT_ID);
  if (input.iat !== false) jwt.setIssuedAt(input.iat);
  if (input.exp !== false) jwt.setExpirationTime(input.exp ?? '2h');
  return jwt.sign(privateKey);
}

describe('OIDC token rejection', () => {
  // OIDC-014
  it('rejects a nonce that does not match', async () => {
    const { privateKey, jwk } = await rsa('kid-1');
    const getKey = createLocalJWKSet({ keys: [jwk] });
    await expect(
      verifyIdToken(await sign(privateKey, { nonce: 'from-token' }), {
        getKey,
        issuer: ISSUER,
        audience: CLIENT_ID,
        nonce: 'from-client',
      }),
    ).rejects.toMatchObject({ reason: 'IDENTITY_HUB_OIDC_NONCE_MISMATCH' });
  });

  // OIDC-016
  it('rejects a signature from a different key', async () => {
    const trusted = await rsa('kid-1');
    const other = await rsa('kid-1');
    const getKey = createLocalJWKSet({ keys: [trusted.jwk] });
    await expect(
      verifyIdToken(await sign(other.privateKey), {
        getKey,
        issuer: ISSUER,
        audience: CLIENT_ID,
      }),
    ).rejects.toMatchObject({ reason: 'IDENTITY_HUB_OIDC_TOKEN_REJECTED' });
  });

  // OIDC-017
  it('rejects alg=none', async () => {
    const { jwk } = await rsa('kid-1');
    const getKey = createLocalJWKSet({ keys: [jwk] });
    const header = Buffer.from(
      JSON.stringify({ alg: 'none', typ: 'JWT' }),
    ).toString('base64url');
    const payload = Buffer.from(
      JSON.stringify({
        sub: 'user-1',
        iss: ISSUER,
        aud: CLIENT_ID,
        exp: Math.floor(Date.now() / 1000) + 3600,
        iat: Math.floor(Date.now() / 1000),
      }),
    ).toString('base64url');
    await expect(
      verifyIdToken(`${header}.${payload}.`, {
        getKey,
        issuer: ISSUER,
        audience: CLIENT_ID,
      }),
    ).rejects.toMatchObject({ reason: 'IDENTITY_HUB_OIDC_TOKEN_UNSIGNED' });
  });

  // OIDC-018
  it('rejects the wrong issuer', async () => {
    const { privateKey, jwk } = await rsa('kid-1');
    await expect(
      verifyIdToken(
        await sign(privateKey, { issuer: 'https://evil.example' }),
        {
          getKey: createLocalJWKSet({ keys: [jwk] }),
          issuer: ISSUER,
          audience: CLIENT_ID,
        },
      ),
    ).rejects.toMatchObject({ reason: 'IDENTITY_HUB_OIDC_ISSUER_MISMATCH' });
  });

  // OIDC-019
  it('rejects the wrong audience', async () => {
    const { privateKey, jwk } = await rsa('kid-1');
    await expect(
      verifyIdToken(await sign(privateKey, { audience: 'other-client' }), {
        getKey: createLocalJWKSet({ keys: [jwk] }),
        issuer: ISSUER,
        audience: CLIENT_ID,
      }),
    ).rejects.toMatchObject({ reason: 'IDENTITY_HUB_OIDC_AUDIENCE_MISMATCH' });
  });

  // OIDC-020
  it('rejects the wrong azp when the token has several audiences', async () => {
    const { privateKey, jwk } = await rsa('kid-1');
    await expect(
      verifyIdToken(
        await sign(privateKey, {
          audience: [CLIENT_ID, 'other-client'],
          azp: 'other-client',
        }),
        {
          getKey: createLocalJWKSet({ keys: [jwk] }),
          issuer: ISSUER,
          audience: CLIENT_ID,
        },
      ),
    ).rejects.toMatchObject({ reason: 'IDENTITY_HUB_OIDC_AZP_MISMATCH' });
  });

  // OIDC-021
  it('rejects an expired token', async () => {
    const { privateKey, jwk } = await rsa('kid-1');
    const past = Math.floor(Date.now() / 1000) - 120;
    await expect(
      verifyIdToken(await sign(privateKey, { exp: past, iat: past - 10 }), {
        getKey: createLocalJWKSet({ keys: [jwk] }),
        issuer: ISSUER,
        audience: CLIENT_ID,
      }),
    ).rejects.toMatchObject({ reason: 'IDENTITY_HUB_OIDC_TOKEN_EXPIRED' });
  });

  // OIDC-022
  it('rejects a token without exp', async () => {
    const { privateKey, jwk } = await rsa('kid-1');
    await expect(
      verifyIdToken(await sign(privateKey, { exp: false }), {
        getKey: createLocalJWKSet({ keys: [jwk] }),
        issuer: ISSUER,
        audience: CLIENT_ID,
      }),
    ).rejects.toMatchObject({ reason: 'IDENTITY_HUB_OIDC_EXP_REQUIRED' });
  });

  // OIDC-023
  it('rejects a token without iat', async () => {
    const { privateKey, jwk } = await rsa('kid-1');
    await expect(
      verifyIdToken(await sign(privateKey, { iat: false }), {
        getKey: createLocalJWKSet({ keys: [jwk] }),
        issuer: ISSUER,
        audience: CLIENT_ID,
      }),
    ).rejects.toMatchObject({ reason: 'IDENTITY_HUB_OIDC_IAT_REQUIRED' });
  });

  // OIDC-024
  it('rejects a token without sub', async () => {
    const { privateKey, jwk } = await rsa('kid-1');
    const token = await new SignJWT({})
      .setProtectedHeader({ alg: 'RS256', kid: 'kid-1' })
      .setIssuer(ISSUER)
      .setAudience(CLIENT_ID)
      .setIssuedAt()
      .setExpirationTime('2h')
      .sign(privateKey);
    await expect(
      verifyIdToken(token, {
        getKey: createLocalJWKSet({ keys: [jwk] }),
        issuer: ISSUER,
        audience: CLIENT_ID,
      }),
    ).rejects.toMatchObject({ reason: 'IDENTITY_HUB_OIDC_SUBJECT_REQUIRED' });
  });

  // OIDC-026
  it('verifies a token after the JWKS cache refreshes a rotated key', async () => {
    const previous = await rsa('kid-old');
    const current = await rsa('kid-new');
    let calls = 0;
    const cache = new JwksCache({
      fetchDiscovery: async () => ({ issuer: ISSUER }),
      fetchJwks: async () => {
        calls += 1;
        return { keys: [calls === 1 ? previous.jwk : current.jwk] };
      },
    });
    const token = await sign(current.privateKey, { kid: 'kid-new' });
    const verified = await verifyIdToken(token, {
      getKey: cache.createVerifyKey(),
      issuer: ISSUER,
      audience: CLIENT_ID,
    });
    expect(verified.sub).toBe('user-1');
    expect(calls).toBe(2);
  });
});

const test = createDatabaseTest({
  migrations: [
    {
      packageName: '@nocobase/app-plugin-identity-hub',
      directory: fileURLToPath(
        new URL('../../database/migrations', import.meta.url),
      ),
    },
  ],
});

function hub(database: DatabaseManager): IdentityHubServices {
  return createIdentityHubServices(
    new HubRuntime(database, new InMemoryOutboxPublisher()),
  );
}

function discoveryResponse(): Response {
  return new Response(
    JSON.stringify({
      issuer: ISSUER,
      authorization_endpoint: `${ISSUER}/auth`,
      token_endpoint: `${ISSUER}/token`,
      jwks_uri: `${ISSUER}/jwks`,
      response_types_supported: ['code'],
      subject_types_supported: ['public'],
      id_token_signing_alg_values_supported: ['RS256'],
      token_endpoint_auth_methods_supported: [
        'client_secret_basic',
        'client_secret_post',
      ],
    }),
    { status: 200, headers: { 'content-type': 'application/json' } },
  );
}

// OIDC-012
test('rejects a callback state that was not issued', async ({ database }) => {
  const services = hub(database);
  await services.providers.create({
    providerId: 'casdoor-primary',
    providerType: 'oidc',
    displayName: 'Casdoor',
    issuer: ISSUER,
    discoveryUrl: `${ISSUER}/.well-known/openid-configuration`,
    secretRef: 'env:OIDC_FLOW_TEST_SECRET',
    endpoints: { clientId: CLIENT_ID, redirectUri: REDIRECT },
    admissionPolicy: { allowSubjects: ['user-1'] },
  });
  const flow = new OidcFlowService(
    services.runtime,
    services.providers,
    createEnvSecretResolver(),
    services.oidcPersons,
    async (input) => {
      if (String(input).endsWith('/token')) {
        throw new Error('token endpoint must not be called');
      }
      return discoveryResponse();
    },
    services.audit,
  );
  await flow.start('casdoor-primary');
  await expect(
    flow.callback('casdoor-primary', {
      code: 'code-1',
      state: 'not-the-issued-state',
    }),
  ).rejects.toMatchObject({ reason: 'IDENTITY_HUB_STATE_MISMATCH' });
  await expect(services.oidcFlow.session('missing-tx')).rejects.toMatchObject({
    reason: 'IDENTITY_HUB_OIDC_TRANSACTION_NOT_FOUND',
  });
});

// OIDC-013 OIDC-015 OIDC-025
test('rejects a replayed state, nonce, and authorization code', async ({
  database,
}) => {
  const { privateKey, jwk } = await rsa('kid-1');
  const services = hub(database);
  await services.providers.create({
    providerId: 'casdoor-primary',
    providerType: 'oidc',
    displayName: 'Casdoor',
    issuer: ISSUER,
    discoveryUrl: `${ISSUER}/.well-known/openid-configuration`,
    secretRef: 'env:OIDC_FLOW_TEST_SECRET',
    endpoints: { clientId: CLIENT_ID, redirectUri: REDIRECT },
    admissionPolicy: { allowSubjects: ['user-1'] },
  });
  let nonce = '';
  let tokenCalls = 0;
  let idToken = '';
  const flow = new OidcFlowService(
    services.runtime,
    services.providers,
    createEnvSecretResolver(),
    services.oidcPersons,
    async (input, init) => {
      const url = String(input);
      if (url.endsWith('/.well-known/openid-configuration')) {
        return discoveryResponse();
      }
      if (url.endsWith('/jwks')) {
        return new Response(JSON.stringify({ keys: [jwk] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      tokenCalls += 1;
      idToken = await sign(privateKey, { nonce, subject: 'user-1' });
      expect(String(init?.body ?? '')).toContain('code=');
      return new Response(
        JSON.stringify({ id_token: idToken, access_token: LEAK }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    },
    services.audit,
  );
  const started = await flow.start('casdoor-primary');
  const url = new URL(started.authorizationUrl);
  nonce = url.searchParams.get('nonce') ?? '';
  const state = url.searchParams.get('state') ?? '';
  const result = await flow.callback('casdoor-primary', {
    code: 'same-code',
    state,
  });
  expect(result.firstLogin).toBe(true);
  expect(tokenCalls).toBe(1);
  await expect(
    flow.callback('casdoor-primary', { code: 'same-code', state }),
  ).rejects.toMatchObject({
    reason: 'IDENTITY_HUB_OIDC_TRANSACTION_CONSUMED',
  });
  expect(tokenCalls).toBe(1);
  const session = await flow.session(started.transactionId);
  expect(session).toMatchObject({
    status: 'consumed',
    personId: result.personId,
    firstLogin: true,
    repeatLogin: false,
    issuerFingerprint: result.issuerFingerprint,
    subjectFingerprint: result.subjectFingerprint,
  });
  const rendered = JSON.stringify(session);
  expect(rendered).not.toContain(LEAK);
  expect(rendered).not.toContain(SECRET);
  expect(rendered).not.toContain(idToken);
});
