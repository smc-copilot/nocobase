import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from 'jose';
import { describe, expect, it } from 'vitest';

import { clearDatabaseEnv } from '../../helpers/clear-db-env.js';
import { JwksCache } from '../../../server/adapters/jwks-cache.js';
import { createHttpOidcClient } from '../../../server/adapters/oidc-http-client.js';
import { OidcAdapter, verifyIdToken } from '../../../server/adapters/oidc.js';
import {
  createEnvSecretResolver,
  SecretResolveError,
} from '../../../server/adapters/secret-resolver.js';
import { oidcIdentityKey } from '../../../server/adapters/support.js';
import type { ProviderBinding } from '../../../server/adapters/types.js';

clearDatabaseEnv();

const ISSUER = 'https://idp.example';
const CLIENT_ID = 'hub-client';

async function rsaPair() {
  const { privateKey, publicKey } = await generateKeyPair('RS256', {
    extractable: true,
  });
  const jwk = await exportJWK(publicKey);
  jwk.kid = 'kid-1';
  jwk.alg = 'RS256';
  jwk.use = 'sig';
  return { privateKey, jwk };
}

async function signRs(input: {
  privateKey: CryptoKey;
  claims?: Record<string, unknown>;
  audience?: string | string[];
  subject?: string;
  kid?: string;
  exp?: string | number | false;
  iat?: number | false;
  issuer?: string | false;
  azp?: string;
  nonce?: string;
}): Promise<string> {
  const jwt = new SignJWT({
    ...(input.claims ?? {}),
    ...(input.azp ? { azp: input.azp } : {}),
    ...(input.nonce ? { nonce: input.nonce } : {}),
  }).setProtectedHeader({ alg: 'RS256', kid: input.kid ?? 'kid-1' });
  if (input.issuer !== false) jwt.setIssuer(input.issuer ?? ISSUER);
  jwt
    .setAudience(input.audience ?? CLIENT_ID)
    .setSubject(input.subject ?? 'user-1');
  if (input.iat !== false) jwt.setIssuedAt(input.iat);
  if (input.exp !== false) jwt.setExpirationTime(input.exp ?? '2h');
  return jwt.sign(input.privateKey);
}

describe('OIDC HTTP discovery', () => {
  it('rejects a discovery issuer that does not match the configured issuer', async () => {
    const fetchMock: typeof fetch = async () =>
      new Response(
        JSON.stringify({
          issuer: 'https://evil.example',
          authorization_endpoint: 'https://idp.example/auth',
          token_endpoint: 'https://idp.example/token',
          jwks_uri: 'https://idp.example/jwks',
          response_types_supported: ['code'],
          subject_types_supported: ['public'],
          id_token_signing_alg_values_supported: ['RS256'],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    const client = createHttpOidcClient({
      issuer: ISSUER,
      discoveryUrl: 'https://idp.example/.well-known/openid-configuration',
      clientId: CLIENT_ID,
      clientSecret: 'secret-value',
      redirectUri: 'https://app.example/callback',
      fetch: fetchMock,
    });
    await expect(client.fetchDiscovery()).rejects.toMatchObject({
      reason: 'IDENTITY_HUB_OIDC_DISCOVERY_ISSUER_MISMATCH',
    });
  });

  it('accepts a valid discovery document', async () => {
    const fetchMock: typeof fetch = async () =>
      new Response(
        JSON.stringify({
          issuer: ISSUER,
          authorization_endpoint: 'https://idp.example/auth',
          token_endpoint: 'https://idp.example/token',
          jwks_uri: 'https://idp.example/jwks',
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
    const client = createHttpOidcClient({
      issuer: ISSUER,
      discoveryUrl: 'https://idp.example/.well-known/openid-configuration',
      clientId: CLIENT_ID,
      clientSecret: 'secret-value',
      redirectUri: 'https://app.example/callback',
      fetch: fetchMock,
    });
    const discovery = await client.fetchDiscovery();
    expect(discovery.issuer).toBe(ISSUER);
    expect(discovery.jwksUri).toBe('https://idp.example/jwks');
  });

  it('rejects a trailing-slash issuer and a discovery document missing jwks_uri', async () => {
    const documents = [
      {
        issuer: `${ISSUER}/`,
        authorization_endpoint: 'https://idp.example/auth',
        token_endpoint: 'https://idp.example/token',
        jwks_uri: 'https://idp.example/jwks',
        response_types_supported: ['code'],
        subject_types_supported: ['public'],
        id_token_signing_alg_values_supported: ['RS256'],
      },
      {
        issuer: ISSUER,
        authorization_endpoint: 'https://idp.example/auth',
        token_endpoint: 'https://idp.example/token',
        response_types_supported: ['code'],
        subject_types_supported: ['public'],
        id_token_signing_alg_values_supported: ['RS256'],
      },
    ];
    const reasons = [
      'IDENTITY_HUB_OIDC_DISCOVERY_ISSUER_MISMATCH',
      'IDENTITY_HUB_OIDC_DISCOVERY_INVALID',
    ];
    for (const [index, document] of documents.entries()) {
      const fetchMock: typeof fetch = async () =>
        new Response(JSON.stringify(document), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      const client = createHttpOidcClient({
        issuer: ISSUER,
        discoveryUrl: 'https://idp.example/.well-known/openid-configuration',
        clientId: CLIENT_ID,
        clientSecret: 'secret-value',
        redirectUri: 'https://app.example/callback',
        fetch: fetchMock,
      });
      await expect(client.fetchDiscovery()).rejects.toMatchObject({
        reason: reasons[index],
      });
    }
  });

  it('posts the code with basic client auth and keeps the secret out of errors', async () => {
    const secret = 'oidc-test-secret-value';
    const requests: { url: string; init?: RequestInit }[] = [];
    const fetchMock: typeof fetch = async (input, init) => {
      const url = String(input);
      requests.push({ url, init });
      if (url.endsWith('/token')) {
        return new Response(
          JSON.stringify({
            error: 'invalid_grant',
            error_description: secret,
          }),
          { status: 400, headers: { 'content-type': 'application/json' } },
        );
      }
      return new Response(
        JSON.stringify({
          issuer: ISSUER,
          authorization_endpoint: 'https://idp.example/auth',
          token_endpoint: 'https://idp.example/token',
          jwks_uri: 'https://idp.example/jwks',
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
    };
    const client = createHttpOidcClient({
      issuer: ISSUER,
      discoveryUrl: 'https://idp.example/.well-known/openid-configuration',
      clientId: CLIENT_ID,
      clientSecret: secret,
      redirectUri: 'https://app.example/callback',
      fetch: fetchMock,
    });
    try {
      await client.exchangeCode({
        code: 'auth-code',
        codeVerifier: 'verifier',
        redirectUri: 'https://app.example/callback',
      });
      expect.fail('token endpoint errors must reject');
    } catch (error) {
      const rendered = `${String(error)} ${error instanceof Error ? error.message : ''} ${JSON.stringify(error)}`;
      expect(rendered).not.toContain(secret);
    }
    const tokenCall = requests.find((request) =>
      request.url.endsWith('/token'),
    );
    expect(tokenCall).toBeDefined();
    const body = String(tokenCall?.init?.body);
    expect(body).toContain('grant_type=authorization_code');
    expect(body).toContain('code=auth-code');
    expect(body).toContain('code_verifier=verifier');
    expect(body).not.toContain(secret);
    expect(tokenCall?.url).not.toContain(secret);
    const header = new Headers(tokenCall?.init?.headers).get('authorization');
    expect(header?.startsWith('Basic ')).toBe(true);
  });
});

describe('verifyIdToken strict checks', () => {
  it('rejects alg=none, missing exp/iat/sub, wrong iss/aud, azp, and expired tokens', async () => {
    const { privateKey, jwk } = await rsaPair();
    const getKey = createLocalJWKSet({ keys: [jwk] });

    const noneHeader = Buffer.from(
      JSON.stringify({ alg: 'none', typ: 'JWT' }),
    ).toString('base64url');
    const nonePayload = Buffer.from(
      JSON.stringify({
        sub: 'user-1',
        iss: ISSUER,
        aud: CLIENT_ID,
        exp: Math.floor(Date.now() / 1000) + 3600,
        iat: Math.floor(Date.now() / 1000),
      }),
    ).toString('base64url');
    await expect(
      verifyIdToken(`${noneHeader}.${nonePayload}.`, {
        getKey,
        issuer: ISSUER,
        audience: CLIENT_ID,
      }),
    ).rejects.toMatchObject({ reason: 'IDENTITY_HUB_OIDC_TOKEN_UNSIGNED' });

    await expect(
      verifyIdToken(
        await signRs({ privateKey, issuer: 'https://evil.example' }),
        { getKey, issuer: ISSUER, audience: CLIENT_ID },
      ),
    ).rejects.toMatchObject({ reason: 'IDENTITY_HUB_OIDC_ISSUER_MISMATCH' });

    await expect(
      verifyIdToken(await signRs({ privateKey, audience: 'other' }), {
        getKey,
        issuer: ISSUER,
        audience: CLIENT_ID,
      }),
    ).rejects.toMatchObject({ reason: 'IDENTITY_HUB_OIDC_AUDIENCE_MISMATCH' });

    await expect(
      verifyIdToken(
        await signRs({
          privateKey,
          audience: [CLIENT_ID, 'other'],
        }),
        { getKey, issuer: ISSUER, audience: CLIENT_ID },
      ),
    ).rejects.toMatchObject({ reason: 'IDENTITY_HUB_OIDC_AZP_MISMATCH' });

    await expect(
      verifyIdToken(
        await signRs({
          privateKey,
          audience: [CLIENT_ID, 'other'],
          azp: CLIENT_ID,
        }),
        { getKey, issuer: ISSUER, audience: CLIENT_ID },
      ),
    ).resolves.toMatchObject({ sub: 'user-1' });

    const past = Math.floor(Date.now() / 1000) - 120;
    await expect(
      verifyIdToken(await signRs({ privateKey, exp: past, iat: past - 10 }), {
        getKey,
        issuer: ISSUER,
        audience: CLIENT_ID,
      }),
    ).rejects.toMatchObject({ reason: 'IDENTITY_HUB_OIDC_TOKEN_EXPIRED' });

    await expect(
      verifyIdToken(await signRs({ privateKey, iat: false }), {
        getKey,
        issuer: ISSUER,
        audience: CLIENT_ID,
      }),
    ).rejects.toMatchObject({ reason: 'IDENTITY_HUB_OIDC_IAT_REQUIRED' });

    // Missing sub
    const noSub = await new SignJWT({})
      .setProtectedHeader({ alg: 'RS256', kid: 'kid-1' })
      .setIssuer(ISSUER)
      .setAudience(CLIENT_ID)
      .setIssuedAt()
      .setExpirationTime('2h')
      .sign(privateKey);
    await expect(
      verifyIdToken(noSub, { getKey, issuer: ISSUER, audience: CLIENT_ID }),
    ).rejects.toMatchObject({ reason: 'IDENTITY_HUB_OIDC_SUBJECT_REQUIRED' });

    await expect(
      verifyIdToken(await signRs({ privateKey, exp: false }), {
        getKey,
        issuer: ISSUER,
        audience: CLIENT_ID,
      }),
    ).rejects.toMatchObject({ reason: 'IDENTITY_HUB_OIDC_EXP_REQUIRED' });

    await expect(
      verifyIdToken(await signRs({ privateKey, issuer: false }), {
        getKey,
        issuer: ISSUER,
        audience: CLIENT_ID,
      }),
    ).rejects.toMatchObject({ reason: 'IDENTITY_HUB_OIDC_ISSUER_MISMATCH' });

    await expect(
      verifyIdToken(
        await signRs({ privateKey, claims: { nonce: 'from-token' } }),
        {
          getKey,
          issuer: ISSUER,
          audience: CLIENT_ID,
          nonce: 'from-client',
        },
      ),
    ).rejects.toMatchObject({ reason: 'IDENTITY_HUB_OIDC_NONCE_MISMATCH' });

    const preserved = await verifyIdToken(
      await signRs({ privateKey, subject: 'User-ABC' }),
      { getKey, issuer: ISSUER, audience: CLIENT_ID },
    );
    expect(preserved.sub).toBe('User-ABC');
    expect(oidcIdentityKey(preserved.iss, preserved.sub)).toBe(
      'https://idp.example|User-ABC',
    );
  });

  it('refreshes JWKS once for an unknown kid and fails if still unknown', async () => {
    const { privateKey, jwk } = await rsaPair();
    let jwksCalls = 0;
    const cache = new JwksCache({
      ttlMs: 60_000,
      fetchDiscovery: async () => ({ issuer: ISSUER }),
      fetchJwks: async () => {
        jwksCalls += 1;
        if (jwksCalls === 1) return { keys: [{ ...jwk, kid: 'other' }] };
        return { keys: [jwk] };
      },
    });

    const token = await signRs({ privateKey, kid: 'kid-1' });
    const verified = await verifyIdToken(token, {
      getKey: cache.createVerifyKey(),
      issuer: ISSUER,
      audience: CLIENT_ID,
    });
    expect(verified.sub).toBe('user-1');
    expect(jwksCalls).toBe(2);

    const unknown = await signRs({ privateKey, kid: 'missing' });
    await expect(
      verifyIdToken(unknown, {
        getKey: cache.createVerifyKey(),
        issuer: ISSUER,
        audience: CLIENT_ID,
      }),
    ).rejects.toMatchObject({ reason: 'IDENTITY_HUB_OIDC_KID_UNKNOWN' });
  });

  it('rejects the token when a JWKS refresh cannot reach the network', async () => {
    const { privateKey, jwk } = await rsaPair();
    let calls = 0;
    const cache = new JwksCache({
      fetchDiscovery: async () => ({ issuer: ISSUER }),
      fetchJwks: async () => {
        calls += 1;
        if (calls === 1) return { keys: [{ ...jwk, kid: 'other' }] };
        throw new Error('offline');
      },
    });
    await expect(
      verifyIdToken(await signRs({ privateKey }), {
        getKey: cache.createVerifyKey(),
        issuer: ISSUER,
        audience: CLIENT_ID,
      }),
    ).rejects.toThrow();
    expect(calls).toBe(2);
  });
});

describe('secret resolver', () => {
  it('resolves env secrets and never embeds the secret in errors', async () => {
    const secret = 'super-secret-client-value-xyz';
    const resolver = createEnvSecretResolver({
      CASDOOR_CLIENT_SECRET: secret,
    });
    await expect(resolver.resolve('env:CASDOOR_CLIENT_SECRET')).resolves.toBe(
      secret,
    );
    await expect(resolver.resolve('MISSING_SECRET')).rejects.toBeInstanceOf(
      SecretResolveError,
    );
    try {
      await resolver.resolve(secret);
      expect.fail('a secret pasted as a ref must not resolve');
    } catch (error) {
      const rendered = `${String(error)} ${error instanceof Error ? error.message : ''} ${error instanceof Error ? error.stack : ''} ${JSON.stringify(error)}`;
      expect(rendered).not.toContain(secret);
    }
  });
});

describe('OIDC adapter audience', () => {
  it('checks the ID token audience against clientId', async () => {
    const { privateKey, jwk } = await rsaPair();
    const binding: ProviderBinding = {
      providerId: 'casdoor-primary',
      providerType: 'oidc',
      issuer: ISSUER,
      discoveryUrl: null,
      endpoints: {
        clientId: CLIENT_ID,
        audience: 'https://api.example/resource',
      },
      claimMapping: null,
      syncPolicy: null,
    };
    const adapter = new OidcAdapter(binding, {
      oidc: {
        fetchJwks: async () => ({ keys: [jwk] }),
        exchangeCode: async () => ({
          idToken: await signRs({
            privateKey,
            subject: 'User-ABC',
            nonce: 'n1',
          }),
        }),
      },
    });
    const identity = await adapter.authenticate({
      code: 'code',
      codeVerifier: 'verifier',
      nonce: 'n1',
      state: 's',
      expectedState: 's',
    });
    expect(identity.subject).toBe('User-ABC');
    expect(identity.identityKey).toBe(oidcIdentityKey(ISSUER, 'User-ABC'));

    const resourceAdapter = new OidcAdapter(binding, {
      oidc: {
        fetchJwks: async () => ({ keys: [jwk] }),
        exchangeCode: async () => ({
          idToken: await signRs({
            privateKey,
            audience: 'https://api.example/resource',
            nonce: 'n1',
          }),
        }),
      },
    });
    await expect(
      resourceAdapter.authenticate({
        code: 'code',
        codeVerifier: 'verifier',
        nonce: 'n1',
        state: 's',
        expectedState: 's',
      }),
    ).rejects.toMatchObject({ reason: 'IDENTITY_HUB_OIDC_AUDIENCE_MISMATCH' });
  });
});
