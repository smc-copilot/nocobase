import '../helpers/clear-db-env.js';

import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

import { createDatabaseTest } from '@nocobase/app-testing/server';
import { type DatabaseConnection, type DatabaseManager } from '@nocobase/db';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import { expect } from 'vitest';

import { createEnvSecretResolver } from '../../server/adapters/secret-resolver.js';
import { oidcIdentityKey } from '../../server/adapters/support.js';
import type { VerifiedIdentity } from '../../server/adapters/types.js';
import { InMemoryOutboxPublisher } from '../../server/outbox.js';
import { HubRuntime } from '../../server/runtime.js';
import {
  createIdentityHubServices,
  type IdentityHubServices,
} from '../../server/services/create.js';
import type { AuditDraft } from '../../server/services/audit.js';
import { IdentityAuditLog } from '../../server/services/audit.js';
import { OidcFlowService } from '../../server/services/oidc-flow.js';
import { OidcPersonResolveService } from '../../server/services/oidc-resolve.js';
import { tables } from '../../server/tables.js';

const ISSUER = 'https://idp.example';
const CLIENT_ID = 'hub-client';
const REDIRECT = 'https://app.example/cb';
const SECRET = 'test-only-oidc-client-secret';
const LEAK = 'LEAK-OIDC-SECRET-9f3a';

process.env.OIDC_FLOW_TEST_SECRET = SECRET;
process.env.IDENTITY_HUB_OIDC_TX_SEED = 'identity-hub-oidc-flow-test';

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

function hub(database: DatabaseManager): IdentityHubServices & {
  outbox: InMemoryOutboxPublisher;
} {
  const outbox = new InMemoryOutboxPublisher();
  return {
    outbox,
    ...createIdentityHubServices(new HubRuntime(database, outbox)),
  };
}

function verified(
  subject: string,
  claims: Partial<VerifiedIdentity['claims']> = {},
): VerifiedIdentity {
  return {
    providerId: 'casdoor-primary',
    providerType: 'oidc',
    issuer: ISSUER,
    subject,
    identityKey: oidcIdentityKey(ISSUER, subject),
    claims: {
      issuer: ISSUER,
      subject,
      emailVerified: true,
      groups: [],
      attributes: {},
      name: subject,
      ...claims,
    },
  };
}

async function registerProvider(
  services: IdentityHubServices,
  options: {
    readonly providerId?: string;
    readonly enabled?: boolean;
    readonly allowSubjects?: readonly string[];
  } = {},
): Promise<void> {
  await services.providers.create({
    providerId: options.providerId ?? 'casdoor-primary',
    providerType: 'oidc',
    displayName: 'Casdoor',
    enabled: options.enabled ?? true,
    issuer: ISSUER,
    discoveryUrl: `${ISSUER}/.well-known/openid-configuration`,
    secretRef: 'env:OIDC_FLOW_TEST_SECRET',
    endpoints: {
      clientId: CLIENT_ID,
      redirectUri: REDIRECT,
      scope: 'openid profile email',
    },
    admissionPolicy: {
      allowSubjects: options.allowSubjects ?? ['user-1', 'user-2', 'user-abc'],
    },
  });
}

async function personCount(services: IdentityHubServices): Promise<number> {
  return (await services.persons.list()).total;
}

async function identityCount(database: DatabaseManager): Promise<number> {
  const rows = await database
    .connection()
    .query.selectFrom(tables.identities)
    .select('identityId')
    .execute();
  return rows.length;
}

async function auditText(
  services: IdentityHubServices & { outbox?: InMemoryOutboxPublisher },
): Promise<string> {
  const page = await services.audit.list({ pageSize: 100 });
  return `${JSON.stringify(page.items)} ${JSON.stringify(services.outbox?.messages ?? [])}`;
}

class AuditThatFailsOnCreate extends IdentityAuditLog {
  public override async append(
    event: AuditDraft,
    connection: DatabaseConnection,
  ): Promise<Awaited<ReturnType<IdentityAuditLog['append']>>> {
    if (event.action === 'oidc.person.create') {
      throw new Error('forced audit failure');
    }
    return super.append(event, connection);
  }
}

interface Capture {
  nonce: string;
  verifier?: string;
  idToken?: string;
  tokenCalls: number;
}

async function signingKey(): Promise<{
  privateKey: globalThis.CryptoKey;
  jwk: Record<string, unknown>;
}> {
  const { privateKey, publicKey } = await generateKeyPair('RS256', {
    extractable: true,
  });
  const jwk = await exportJWK(publicKey);
  jwk.kid = 'kid-1';
  jwk.alg = 'RS256';
  jwk.use = 'sig';
  return { privateKey, jwk };
}

function oidcFetch(
  jwk: Record<string, unknown>,
  privateKey: globalThis.CryptoKey,
  capture: Capture,
): typeof fetch {
  return async (input, init) => {
    const url = String(input);
    if (url.endsWith('/.well-known/openid-configuration')) {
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
    if (url.endsWith('/jwks')) {
      return new Response(JSON.stringify({ keys: [jwk] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }
    if (url.endsWith('/token')) {
      capture.tokenCalls += 1;
      const params = new URLSearchParams(String(init?.body ?? ''));
      capture.verifier = params.get('code_verifier') ?? undefined;
      const idToken = await new SignJWT({
        nonce: capture.nonce,
        email: 'ada@example.com',
        name: 'Ada Lovelace',
        email_verified: true,
      })
        .setProtectedHeader({ alg: 'RS256', kid: 'kid-1' })
        .setIssuer(ISSUER)
        .setAudience(CLIENT_ID)
        .setSubject('User-ABC')
        .setIssuedAt()
        .setExpirationTime('2h')
        .sign(privateKey);
      capture.idToken = idToken;
      return new Response(
        JSON.stringify({ id_token: idToken, access_token: LEAK }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }
    return new Response('missing', { status: 404 });
  };
}

function flowFor(
  services: IdentityHubServices,
  fetchImpl: typeof fetch,
): OidcFlowService {
  return new OidcFlowService(
    services.runtime,
    services.providers,
    createEnvSecretResolver(),
    services.oidcPersons,
    fetchImpl,
  );
}

// IAM-001 IAM-002 PG-009
test('first login creates one person and one OIDC identity', async ({
  database,
}) => {
  const services = hub(database);
  await registerProvider(services);
  const result = await services.oidcPersons.resolve(
    verified('user-1', { name: 'Ada Lovelace', email: 'ada@example.com' }),
  );
  expect(result.firstLogin).toBe(true);
  expect(result.personId.length).toBeGreaterThan(0);
  expect(await personCount(services)).toBe(1);
  expect(await identityCount(database)).toBe(1);
  const person = await services.persons.get(result.personId);
  expect(person).toMatchObject({
    displayName: 'Ada Lovelace',
    email: 'ada@example.com',
    status: 'active',
  });
  const identities = await services.identities.listForPerson(result.personId);
  expect(identities).toHaveLength(1);
  expect(identities[0]).toMatchObject({
    providerId: 'casdoor-primary',
    providerType: 'oidc',
    issuer: ISSUER,
    subject: 'user-1',
    identityKey: oidcIdentityKey(ISSUER, 'user-1'),
    status: 'active',
  });
  expect(identities[0]?.verifiedAt).toEqual(expect.any(String));
  expect(identities[0]?.lastAuthenticatedAt).toEqual(expect.any(String));
  const events = await services.audit.list({ pageSize: 20 });
  expect(
    events.items.some((event) => event.action === 'oidc.person.create'),
  ).toBe(true);
});

// IAM-003
test('repeat login returns the same person', async ({ database }) => {
  const services = hub(database);
  await registerProvider(services);
  const first = await services.oidcPersons.resolve(verified('user-1'));
  const second = await services.oidcPersons.resolve(verified('user-1'));
  expect(second).toEqual({ personId: first.personId, firstLogin: false });
  expect(await personCount(services)).toBe(1);
  expect(await identityCount(database)).toBe(1);
  const events = await services.audit.list({ pageSize: 20 });
  expect(
    events.items.some((event) => event.action === 'oidc.person.resolve'),
  ).toBe(true);
});

// IAM-004
test('same email and a different subject does not merge', async ({
  database,
}) => {
  const services = hub(database);
  await registerProvider(services);
  const first = await services.oidcPersons.resolve(
    verified('user-1', { email: 'shared@example.com', name: 'Ada' }),
  );
  const second = await services.oidcPersons.resolve(
    verified('user-2', { email: 'shared@example.com', name: 'Grace' }),
  );
  expect(second.personId).not.toBe(first.personId);
  expect(await personCount(services)).toBe(2);
  const people = await services.persons.list();
  expect(people.items.map((person) => person.email).sort()).toEqual([
    'shared@example.com',
    'shared@example.com',
  ]);
  const left = await services.identities.listForPerson(first.personId);
  const right = await services.identities.listForPerson(second.personId);
  expect(left[0]?.identityKey).not.toContain('shared@example.com');
  expect(right[0]?.identityKey).not.toContain('shared@example.com');
  expect(left[0]?.subject).toBe('user-1');
  expect(right[0]?.subject).toBe('user-2');
});

// IAM-007
test('a disabled or archived person cannot sign in', async ({ database }) => {
  const services = hub(database);
  await registerProvider(services);
  const disabled = await services.oidcPersons.resolve(verified('user-1'));
  await services.persons.disable(disabled.personId);
  await expect(
    services.oidcPersons.resolve(verified('user-1')),
  ).rejects.toMatchObject({ reason: 'IDENTITY_HUB_PERSON_NOT_ACTIVE' });
  const archived = await services.oidcPersons.resolve(verified('user-2'));
  await services.persons.archive(archived.personId);
  await expect(
    services.oidcPersons.resolve(verified('user-2')),
  ).rejects.toMatchObject({ reason: 'IDENTITY_HUB_PERSON_NOT_ACTIVE' });
  expect(await personCount(services)).toBe(2);
  expect(await identityCount(database)).toBe(2);
});

// IAM-008
test('a disabled provider cannot sign a person in', async ({ database }) => {
  const services = hub(database);
  await registerProvider(services, { enabled: false });
  await expect(
    services.oidcPersons.resolve(verified('user-1')),
  ).rejects.toMatchObject({ reason: 'IDENTITY_HUB_PROVIDER_DISABLED' });
  expect(await personCount(services)).toBe(0);
  expect(await identityCount(database)).toBe(0);
});

// IAM-005 PG-006 PG-007
test('concurrent first login creates one person', async ({ database }) => {
  const services = hub(database);
  await registerProvider(services);
  const results = await Promise.all([
    services.oidcPersons.resolve(verified('user-1', { name: 'Ada' })),
    services.oidcPersons.resolve(verified('user-1', { name: 'Ada' })),
  ]);
  const personIds = new Set(results.map((result) => result.personId));
  expect(personIds.size).toBe(1);
  expect(results.filter((result) => result.firstLogin)).toHaveLength(1);
  expect(results.filter((result) => !result.firstLogin)).toHaveLength(1);
  expect(await personCount(services)).toBe(1);
  expect(await identityCount(database)).toBe(1);
});

// IAM-006
test('an identity outside the admission policy is rejected', async ({
  database,
}) => {
  const services = hub(database);
  await registerProvider(services, { allowSubjects: ['someone-else'] });
  await expect(
    services.oidcPersons.resolve(
      verified('user-1', { email: 'ada@example.com' }),
    ),
  ).rejects.toMatchObject({ reason: 'IDENTITY_HUB_ADMISSION_DENIED' });
  expect(await personCount(services)).toBe(0);
  expect(await identityCount(database)).toBe(0);
});

// IAM-009 PG-008
test('a transaction failure leaves no orphan person', async ({ database }) => {
  const outbox = new InMemoryOutboxPublisher();
  const runtime = new HubRuntime(database, outbox);
  const audit = new AuditThatFailsOnCreate(runtime);
  const services = createIdentityHubServices(runtime);
  const resolve = new OidcPersonResolveService(
    runtime,
    services.providers,
    services.admission,
    audit,
  );
  await services.providers.create({
    providerId: 'casdoor-primary',
    providerType: 'oidc',
    displayName: 'Casdoor',
    issuer: ISSUER,
    admissionPolicy: { allowSubjects: ['user-1'] },
  });
  await expect(resolve.resolve(verified('user-1'))).rejects.toThrow(
    'forced audit failure',
  );
  expect(await personCount(services)).toBe(0);
  expect(await identityCount(database)).toBe(0);
});

// IAM-010
test('audit details do not contain token or secret strings', async ({
  database,
}) => {
  const services = hub(database);
  await registerProvider(services);
  const idToken = 'eyJhbGciOiJIUzI1NiJ9.leak-payload.sig';
  await services.oidcPersons.resolve(
    verified('user-1', {
      email: 'ada@example.com',
      attributes: { access_token: LEAK, id_token: idToken },
    }),
  );
  const rendered = await auditText(services);
  expect(rendered).not.toContain(LEAK);
  expect(rendered).not.toContain(idToken);
  expect(rendered).not.toContain(SECRET);
});

test('start returns a PKCE authorization URL and callback resolves one person', async ({
  database,
}) => {
  const services = hub(database);
  await registerProvider(services);
  const { privateKey, jwk } = await signingKey();
  const capture: Capture = { nonce: '', tokenCalls: 0 };
  const flow = flowFor(services, oidcFetch(jwk, privateKey, capture));
  const started = await flow.start('casdoor-primary', {
    actorId: 'operator-1',
  });
  const url = new URL(started.authorizationUrl);
  expect(url.searchParams.get('response_type')).toBe('code');
  expect(url.searchParams.get('code_challenge_method')).toBe('S256');
  expect(url.searchParams.get('client_id')).toBe(CLIENT_ID);
  expect(url.searchParams.get('redirect_uri')).toBe(REDIRECT);
  expect(url.searchParams.get('scope')).toBe('openid profile email');
  expect(started.authorizationUrl).not.toContain(SECRET);
  expect(started.authorizationUrl).not.toContain('code_verifier');
  const state = url.searchParams.get('state') ?? '';
  const nonce = url.searchParams.get('nonce') ?? '';
  expect(state.length).toBeGreaterThan(20);
  expect(nonce.length).toBeGreaterThan(20);
  capture.nonce = nonce;
  const stored = await database
    .connection()
    .query.selectFrom(tables.oidcTransactions)
    .selectAll()
    .where('transactionId', '=', started.transactionId)
    .executeTakeFirst();
  expect(stored?.stateHash).not.toBe(state);
  expect(String(stored?.codeVerifierCiphertext ?? '')).not.toBe(state);
  expect(String(stored?.codeVerifierCiphertext ?? '')).not.toContain(SECRET);

  const result = await flow.callback('casdoor-primary', {
    code: 'auth-code-1',
    state,
  });
  expect(result).toMatchObject({
    providerId: 'casdoor-primary',
    firstLogin: true,
    issuerFingerprint: createHash('sha256').update(ISSUER).digest('hex'),
    subjectFingerprint: createHash('sha256').update('User-ABC').digest('hex'),
  });
  const verifier = capture.verifier ?? '';
  expect(verifier.length).toBeGreaterThan(20);
  expect(url.searchParams.get('code_challenge')).toBe(
    createHash('sha256').update(verifier).digest('base64url'),
  );
  expect(String(stored?.codeVerifierCiphertext ?? '')).not.toContain(verifier);
  const idToken = capture.idToken ?? '';
  expect(idToken.length).toBeGreaterThan(20);
  const rendered = JSON.stringify(result);
  expect(rendered).not.toContain(LEAK);
  expect(rendered).not.toContain(SECRET);
  expect(rendered).not.toContain(idToken);
  expect(rendered).not.toContain(verifier);
  const person = await services.persons.get(result.personId);
  expect(person).toMatchObject({
    displayName: 'Ada Lovelace',
    email: 'ada@example.com',
    status: 'active',
  });
  const identities = await services.identities.listForPerson(result.personId);
  expect(identities).toHaveLength(1);
  expect(identities[0]).toMatchObject({
    subject: 'User-ABC',
    issuer: ISSUER,
    providerType: 'oidc',
  });

  const againUrl = new URL(
    (await flow.start('casdoor-primary')).authorizationUrl,
  );
  capture.nonce = againUrl.searchParams.get('nonce') ?? '';
  const repeat = await flow.callback('casdoor-primary', {
    code: 'auth-code-2',
    state: againUrl.searchParams.get('state') ?? '',
  });
  expect(repeat).toMatchObject({
    personId: result.personId,
    firstLogin: false,
  });
  expect(await personCount(services)).toBe(1);
  expect(await identityCount(database)).toBe(1);
  const secondToken = capture.idToken ?? '';
  const trail = `${rendered} ${JSON.stringify(repeat)} ${await auditText(services)}`;
  expect(trail).not.toContain(LEAK);
  expect(trail).not.toContain(SECRET);
  expect(trail).not.toContain(idToken);
  expect(trail).not.toContain(secondToken);
});

test('callback rejects a missing state, a replay, and an expired transaction', async ({
  database,
}) => {
  const services = hub(database);
  await registerProvider(services);
  const { privateKey, jwk } = await signingKey();
  const capture: Capture = { nonce: '', tokenCalls: 0 };
  const flow = flowFor(services, oidcFetch(jwk, privateKey, capture));
  const started = await flow.start('casdoor-primary');
  const url = new URL(started.authorizationUrl);
  const state = url.searchParams.get('state') ?? '';
  capture.nonce = url.searchParams.get('nonce') ?? '';

  await expect(
    flow.callback('casdoor-primary', {
      code: 'auth-code-1',
      state: 'not-the-state',
    }),
  ).rejects.toMatchObject({ reason: 'IDENTITY_HUB_STATE_MISMATCH' });
  expect(capture.tokenCalls).toBe(0);

  const result = await flow.callback('casdoor-primary', {
    code: 'auth-code-1',
    state,
  });
  expect(result.firstLogin).toBe(true);
  expect(capture.tokenCalls).toBe(1);
  await expect(
    flow.callback('casdoor-primary', { code: 'auth-code-1', state }),
  ).rejects.toMatchObject({ reason: 'IDENTITY_HUB_OIDC_TRANSACTION_CONSUMED' });
  expect(capture.tokenCalls).toBe(1);

  const expired = await flow.start('casdoor-primary');
  await database
    .connection()
    .query.updateTable(tables.oidcTransactions)
    .set({ expiresAt: new Date(Date.now() - 60_000) })
    .where('transactionId', '=', expired.transactionId)
    .execute();
  const expiredUrl = new URL(expired.authorizationUrl);
  await expect(
    flow.callback('casdoor-primary', {
      code: 'auth-code-3',
      state: expiredUrl.searchParams.get('state') ?? '',
    }),
  ).rejects.toMatchObject({ reason: 'IDENTITY_HUB_OIDC_TRANSACTION_EXPIRED' });
  expect(capture.tokenCalls).toBe(1);
  expect(await personCount(services)).toBe(1);
});
