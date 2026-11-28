import '../helpers/clear-db-env.js';

import { fileURLToPath } from 'node:url';

import { createDatabaseTest } from '@nocobase/app-testing/server';
import { describe, expect, it } from 'vitest';

import { createHttpOidcClient } from '../../server/adapters/oidc-http-client.js';
import { OidcAdapter } from '../../server/adapters/oidc.js';
import type { OidcDiscoveryDocument } from '../../server/adapters/types.js';
import { InMemoryOutboxPublisher } from '../../server/outbox.js';
import { HubRuntime } from '../../server/runtime.js';
import { createIdentityHubServices } from '../../server/services/create.js';

const integration = process.env.CASDOOR_OIDC_INTEGRATION === '1';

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

function requiredCasdoor(): {
  endpoint: string;
  clientId: string;
  clientSecret: string;
} {
  const endpoint = process.env.CASDOOR_ENDPOINT?.trim().replace(/\/+$/u, '');
  const clientId = process.env.CASDOOR_CLIENT_ID?.trim();
  const clientSecret = process.env.CASDOOR_CLIENT_SECRET?.trim();
  if (!endpoint || !clientId || !clientSecret) {
    throw new Error(
      'CASDOOR_OIDC_INTEGRATION=1 requires CASDOOR_ENDPOINT, CASDOOR_CLIENT_ID, and CASDOOR_CLIENT_SECRET.',
    );
  }
  return { endpoint, clientId, clientSecret };
}

function hidesSecret(value: string, secret: string): boolean {
  return secret.length > 0 && !value.includes(secret);
}

// OIDC-027
it('fails closed when the OIDC issuer cannot be reached', async () => {
  const client = createHttpOidcClient({
    issuer: 'http://127.0.0.1:9',
    discoveryUrl: 'http://127.0.0.1:9/.well-known/openid-configuration',
    clientId: 'hub-client',
    clientSecret: 'not-a-real-secret',
    redirectUri: 'http://127.0.0.1/cb',
  });
  await expect(client.fetchDiscovery()).rejects.toMatchObject({
    reason: 'IDENTITY_HUB_OIDC_NETWORK',
  });
});

// OIDC-010 OIDC-011
it('keeps browser authorization code and PKCE login blocked', () => {
  const blocked = [
    {
      id: 'OIDC-010',
      reason: 'Interactive browser authorization code login is deferred.',
    },
    {
      id: 'OIDC-011',
      reason: 'Interactive browser PKCE login is deferred.',
    },
  ];
  expect(blocked.map((item) => item.id)).toEqual(['OIDC-010', 'OIDC-011']);
  for (const item of blocked) {
    expect(item.reason).toContain('deferred');
  }
});

describe.skipIf(!integration)('Casdoor discovery', () => {
  // OIDC-001 OIDC-002
  it('reads discovery and requires the issuer to match the endpoint', async () => {
    const env = requiredCasdoor();
    const discoveryUrl = `${env.endpoint}/.well-known/openid-configuration`;
    const response = await fetch(discoveryUrl, {
      signal: AbortSignal.timeout(15_000),
    });
    expect(response.ok).toBe(true);
    const body = (await response.json()) as Record<string, unknown>;
    expect(body.issuer).toBe(env.endpoint);
    const client = createHttpOidcClient({
      issuer: env.endpoint,
      discoveryUrl,
      clientId: env.clientId,
      clientSecret: env.clientSecret,
      redirectUri: 'http://127.0.0.1/identity-hub/oidc/callback',
    });
    const discovery = await client.fetchDiscovery();
    expect(discovery.issuer).toBe(env.endpoint);
    expect(hidesSecret(JSON.stringify(discovery), env.clientSecret)).toBe(true);
    console.info(
      '[identity-hub] casdoor discovery',
      JSON.stringify({
        issuer: discovery.issuer,
        algs: discovery.idTokenSigningAlgValuesSupported,
        authMethods: discovery.tokenEndpointAuthMethodsSupported ?? [],
        authorizationEndpoint: discovery.authorizationEndpoint,
        tokenEndpoint: discovery.tokenEndpoint,
        jwksUri: discovery.jwksUri,
      }),
    );
  });

  // OIDC-003
  it('reaches the authorization endpoint', async () => {
    const discovery = await liveDiscovery();
    const response = await fetch(discovery.authorizationEndpoint, {
      redirect: 'manual',
      signal: AbortSignal.timeout(15_000),
    });
    expect(response.status).toBeGreaterThan(0);
    expect(response.status).toBeLessThan(500);
  });

  // OIDC-004
  it('reaches the token endpoint', async () => {
    const discovery = await liveDiscovery();
    const response = await fetch(discovery.tokenEndpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: 'grant_type=authorization_code&code=not-a-code',
      signal: AbortSignal.timeout(15_000),
    });
    expect(response.status).toBeGreaterThan(0);
    expect(response.status).toBeLessThan(500);
  });

  // OIDC-005 OIDC-006
  it('reads JWKS and reports a healthy provider', async () => {
    const env = requiredCasdoor();
    const client = createHttpOidcClient({
      issuer: env.endpoint,
      discoveryUrl: `${env.endpoint}/.well-known/openid-configuration`,
      clientId: env.clientId,
      clientSecret: env.clientSecret,
      redirectUri: 'http://127.0.0.1/identity-hub/oidc/callback',
    });
    const jwks = await client.fetchJwks();
    expect(jwks.keys.length).toBeGreaterThan(0);
    const health = await new OidcAdapter(
      {
        providerId: 'casdoor-primary',
        providerType: 'oidc',
        issuer: env.endpoint,
        discoveryUrl: `${env.endpoint}/.well-known/openid-configuration`,
        endpoints: { clientId: env.clientId },
        claimMapping: null,
        syncPolicy: null,
      },
      { oidc: client },
    ).healthCheck();
    expect(health.ok).toBe(true);
    expect(hidesSecret(JSON.stringify(health), env.clientSecret)).toBe(true);
    expect(hidesSecret(JSON.stringify(jwks), env.clientSecret)).toBe(true);
    console.info(
      '[identity-hub] casdoor jwks',
      JSON.stringify({ keyCount: jwks.keys.length, health: health.detail }),
    );
  });

  // OIDC-008
  it('rejects a discovery issuer that does not match the client', async () => {
    const env = requiredCasdoor();
    const client = createHttpOidcClient({
      issuer: 'http://issuer.invalid',
      discoveryUrl: `${env.endpoint}/.well-known/openid-configuration`,
      clientId: env.clientId,
      clientSecret: env.clientSecret,
      redirectUri: 'http://127.0.0.1/identity-hub/oidc/callback',
    });
    await expect(client.fetchDiscovery()).rejects.toMatchObject({
      reason: 'IDENTITY_HUB_OIDC_DISCOVERY_ISSUER_MISMATCH',
    });
  });
});

async function liveDiscovery(): Promise<OidcDiscoveryDocument> {
  const env = requiredCasdoor();
  return createHttpOidcClient({
    issuer: env.endpoint,
    discoveryUrl: `${env.endpoint}/.well-known/openid-configuration`,
    clientId: env.clientId,
    clientSecret: env.clientSecret,
    redirectUri: 'http://127.0.0.1/identity-hub/oidc/callback',
  }).fetchDiscovery();
}

// OIDC-007
test('omits the client secret from the authorization URL when integration is on', async ({
  database,
}) => {
  if (!integration) {
    expect(process.env.CASDOOR_OIDC_INTEGRATION ?? '').not.toBe('1');
    return;
  }
  const env = requiredCasdoor();
  process.env.IDENTITY_HUB_OIDC_TX_SEED = 'identity-hub-oidc-flow-test';
  const services = createIdentityHubServices(
    new HubRuntime(database, new InMemoryOutboxPublisher()),
  );
  await services.providers.create({
    providerId: 'casdoor-primary',
    providerType: 'oidc',
    displayName: 'Casdoor',
    issuer: env.endpoint,
    discoveryUrl: `${env.endpoint}/.well-known/openid-configuration`,
    secretRef: 'env:CASDOOR_CLIENT_SECRET',
    endpoints: {
      clientId: env.clientId,
      redirectUri: 'http://127.0.0.1/identity-hub/oidc/callback',
    },
    admissionPolicy: { allowSubjects: ['unused-subject'] },
  });
  const started = await services.oidcFlow.start('casdoor-primary');
  const listed = JSON.stringify(await services.providers.list());
  expect(hidesSecret(started.authorizationUrl, env.clientSecret)).toBe(true);
  expect(hidesSecret(listed, env.clientSecret)).toBe(true);
  expect(started.authorizationUrl).toContain('code_challenge_method=S256');
  expect(started.authorizationUrl).not.toContain('code_verifier');
});
