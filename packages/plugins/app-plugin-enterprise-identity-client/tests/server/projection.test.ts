import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';

import { createDatabaseTest } from '@nocobase/app-testing/server';
import type { DatabaseManager } from '@nocobase/db';
import { expect } from 'vitest';

import type { ResolvedEnterpriseIdentityConfig } from '../../server/config.js';
import { sha256Hex } from '../../server/oidc/seal.js';
import type { LocalAccounts } from '../../server/services/accounts.js';
import {
  EnterpriseIdentityClientService,
  type EnterpriseIdentityClientDeps,
} from '../../server/services/enterprise-identity-client.js';
import type { VerifiedIdToken } from '../../server/oidc/verify.js';
import { tables } from '../../server/tables.js';
import '../helpers/clear-db-env.js';

const migrations = [
  {
    packageName: '@nocobase/app-plugin-enterprise-identity-client',
    directory: fileURLToPath(
      new URL('../../database/migrations', import.meta.url),
    ),
  },
];

const test = createDatabaseTest({ migrations });

const config: ResolvedEnterpriseIdentityConfig = {
  issuer: 'https://idp.example',
  clientId: 'client-1',
  clientSecret: 'secret-1',
  identityHubUrl: 'https://hub.example/main',
  deploymentId: 'dep-1',
  deploymentKey: 'key-1',
  appId: 'app-1',
  callbackPath: '/api/identityClient/callback',
  scopes: 'openid profile email',
  linkMode: false,
};

interface Harness {
  readonly service: EnterpriseIdentityClientService;
  readonly created: string[];
  readonly signedIn: string[];
  readonly revoked: string[];
  readonly mode: { hub: 'ok' | 'revoked'; subject: string };
  readonly accounts: LocalAccounts;
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function createHarness(
  database: DatabaseManager,
  accounts?: LocalAccounts,
  configOverride: Partial<ResolvedEnterpriseIdentityConfig> = {},
): Harness {
  const created: string[] = [];
  const signedIn: string[] = [];
  const revoked: string[] = [];
  const mode = { hub: 'ok' as 'ok' | 'revoked', subject: 'subject-1' };
  const resolved: ResolvedEnterpriseIdentityConfig = {
    ...config,
    ...configOverride,
  };
  const localAccounts: LocalAccounts = accounts ?? {
    async createUser() {
      const id = `user-${created.length + 1}`;
      created.push(id);
      return { id };
    },
    async signIn(userId) {
      signedIn.push(userId);
      return new Response(null, {
        status: 200,
        headers: { 'set-cookie': `sid=${userId}` },
      });
    },
    async revokeSessions(userId) {
      revoked.push(userId);
    },
  };
  const identity = (): VerifiedIdToken => ({
    issuer: resolved.issuer,
    subject: mode.subject,
    email: 'ada@example.com',
    emailVerified: true,
    name: 'Ada Lovelace',
    claims: {},
  });
  const deps: EnterpriseIdentityClientDeps = {
    database: () => database,
    accounts: () => localAccounts,
    config: () => resolved,
    publicBasePath: () => '',
    fetch: async (url, init) => {
      const href = String(url);
      if (href.endsWith('/.well-known/openid-configuration')) {
        return json({
          issuer: resolved.issuer,
          authorization_endpoint: `${resolved.issuer}/authorize`,
          token_endpoint: `${resolved.issuer}/token`,
          jwks_uri: `${resolved.issuer}/jwks`,
        });
      }
      if (href.endsWith('/token')) return json({ id_token: 'token' });
      if (href.endsWith('/identityHub/membership-status')) {
        const body = JSON.parse(String(init?.body ?? '{}')) as {
          personIds?: string[];
        };
        const revokedStatus = mode.hub === 'revoked';
        return json({
          data: (body.personIds ?? []).map((personId) => ({
            personId,
            personStatus: revokedStatus ? 'disabled' : 'active',
            membershipStatus: revokedStatus ? 'revoked' : 'active',
            personVersion: 3,
            membershipRevision: 4,
          })),
        });
      }
      if (href.endsWith('/api/identityHub/resolve')) {
        const header = new Headers(init?.headers).get(
          'x-identity-hub-deployment-key',
        );
        if (header !== resolved.deploymentKey) {
          return json(
            { error: { reason: 'IDENTITY_HUB_DEPLOYMENT_KEY_INVALID' } },
            401,
          );
        }
        if (mode.hub === 'revoked') {
          return json(
            { error: { reason: 'IDENTITY_HUB_MEMBERSHIP_REVOKED' } },
            403,
          );
        }
        const body = JSON.parse(String(init?.body)) as { subject?: string };
        const personId = body.subject === 'other' ? 'person-2' : 'person-1';
        return json({
          data: {
            personId,
            personRevision: 3,
            membershipRevision: 4,
            deploymentId: resolved.deploymentId,
            appId: resolved.appId,
            displayName: 'Ada Lovelace',
            email: 'ada@example.com',
          },
        });
      }
      return new Response(null, { status: 404 });
    },
    verify: async () => identity(),
  };
  return {
    service: new EnterpriseIdentityClientService(deps),
    created,
    signedIn,
    revoked,
    mode,
    accounts: localAccounts,
  };
}

async function bindingRows(database: DatabaseManager) {
  return database
    .connection()
    .query.selectFrom('appUserBindings')
    .selectAll()
    .execute();
}

async function signIn(
  harness: Harness,
): Promise<{ response: Response; state: string }> {
  const started = await harness.service.startLogin({
    request: new Request('http://app.example/api/identityClient/login'),
    returnTo: '/home',
  });
  const state = new URL(started.authorizationUrl).searchParams.get('state');
  if (!state) throw new Error('missing state');
  const response = await harness.service.completeLogin({
    request: new Request('http://app.example/api/identityClient/callback'),
    code: 'code-1',
    state,
  });
  return { response, state };
}

test('stores a hashed state and sends PKCE without the client secret', async ({
  database,
}) => {
  const harness = createHarness(database);
  const started = await harness.service.startLogin({
    request: new Request(
      'http://app.example/api/identityClient/login?returnTo=/home',
    ),
    returnTo: '/home',
  });
  const url = new URL(started.authorizationUrl);
  expect(url.searchParams.get('code_challenge_method')).toBe('S256');
  expect(url.searchParams.get('response_type')).toBe('code');
  expect(started.authorizationUrl).not.toContain('secret-1');
  expect(started.authorizationUrl).not.toContain('client_secret');
  const state = url.searchParams.get('state') ?? '';
  const row = await database
    .connection()
    .query.selectFrom(tables.transactions)
    .selectAll()
    .executeTakeFirst();
  expect(row?.stateHash).toBe(sha256Hex(state));
  expect(String(row?.codeVerifierCiphertext)).not.toBe(state);
  expect(String(row?.codeVerifierCiphertext)).not.toContain(
    url.searchParams.get('code_challenge') ?? 'missing',
  );
});

test('creates one local user on first login and reuses it on the second', async ({
  database,
}) => {
  const harness = createHarness(database);
  const first = await signIn(harness);
  const second = await signIn(harness);
  expect(harness.created).toEqual(['user-1']);
  expect(harness.signedIn).toEqual(['user-1', 'user-1']);
  expect(first.response.status).toBe(302);
  expect(first.response.headers.get('location')).toBe('/home');
  expect(first.response.headers.get('set-cookie')).toBe('sid=user-1');
  expect(second.response.headers.get('set-cookie')).toBe('sid=user-1');
  const rows = await bindingRows(database);
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({
    personId: 'person-1',
    localUserId: 'user-1',
    personRevision: 3,
    membershipRevision: 4,
    status: 'active',
    issuer: config.issuer,
  });
});

test('does not merge two persons that share an email', async ({ database }) => {
  const harness = createHarness(database);
  await signIn(harness);
  harness.mode.subject = 'other';
  await signIn(harness);
  expect(harness.created).toEqual(['user-1', 'user-2']);
  const rows = await bindingRows(database);
  expect(rows.map((row) => row.personId).sort()).toEqual([
    'person-1',
    'person-2',
  ]);
});

test('re-reads the winning binding when two first logins insert together', async ({
  database,
}) => {
  const created: string[] = [];
  let pending = 0;
  let release = (): void => undefined;
  const both = new Promise<void>((resolve) => {
    release = resolve;
  });
  const timer = setTimeout(() => release(), 300);
  const accounts: LocalAccounts = {
    async createUser() {
      pending += 1;
      if (pending >= 2) {
        clearTimeout(timer);
        release();
      }
      await both;
      const id = randomUUID();
      created.push(id);
      return { id };
    },
    async signIn(userId) {
      return new Response(null, {
        status: 200,
        headers: { 'set-cookie': `sid=${userId}` },
      });
    },
    async revokeSessions() {
      return undefined;
    },
  };
  const harness = createHarness(database, accounts);
  const first = await harness.service.startLogin({
    request: new Request('http://app.example/api/identityClient/login'),
  });
  const second = await harness.service.startLogin({
    request: new Request('http://app.example/api/identityClient/login'),
  });
  const stateA =
    new URL(first.authorizationUrl).searchParams.get('state') ?? '';
  const stateB =
    new URL(second.authorizationUrl).searchParams.get('state') ?? '';
  const [left, right] = await Promise.all([
    harness.service.completeLogin({
      request: new Request('http://app.example/cb'),
      code: 'a',
      state: stateA,
    }),
    harness.service.completeLogin({
      request: new Request('http://app.example/cb'),
      code: 'b',
      state: stateB,
    }),
  ]);
  const rows = await bindingRows(database);
  expect(rows).toHaveLength(1);
  const userId = String(rows[0]?.localUserId);
  expect(left.headers.get('set-cookie')).toBe(`sid=${userId}`);
  expect(right.headers.get('set-cookie')).toBe(`sid=${userId}`);
  expect(created).toContain(userId);
});

test('refuses login when Identity Hub rejects the membership', async ({
  database,
}) => {
  const harness = createHarness(database);
  harness.mode.hub = 'revoked';
  const started = await harness.service.startLogin({
    request: new Request('http://app.example/api/identityClient/login'),
  });
  const state = new URL(started.authorizationUrl).searchParams.get('state');
  await expect(
    harness.service.completeLogin({
      request: new Request('http://app.example/cb'),
      code: 'code-1',
      state: state ?? '',
    }),
  ).rejects.toMatchObject({ reason: 'IDENTITY_HUB_MEMBERSHIP_REVOKED' });
  expect(harness.created).toEqual([]);
  expect(harness.signedIn).toEqual([]);
  expect(await bindingRows(database)).toHaveLength(0);
});

test('refuses a callback whose state was not issued', async ({ database }) => {
  const harness = createHarness(database);
  await expect(
    harness.service.completeLogin({
      request: new Request('http://app.example/cb'),
      code: 'code-1',
      state: 'not-issued',
    }),
  ).rejects.toMatchObject({ reason: 'IDENTITY_CLIENT_STATE_MISMATCH' });
  expect(harness.created).toEqual([]);
  expect(harness.signedIn).toEqual([]);
});

test('does not create a user when the email already belongs to someone else', async ({
  database,
}) => {
  const accounts: LocalAccounts = {
    async createUser() {
      const error = new Error('duplicate email') as Error & { code: string };
      error.code = '23505';
      throw error;
    },
    async signIn() {
      throw new Error('session must not be created');
    },
    async revokeSessions() {
      return undefined;
    },
  };
  const harness = createHarness(database, accounts);
  await expect(signIn(harness)).rejects.toMatchObject({
    reason: 'IDENTITY_CLIENT_EMAIL_CONFLICT',
  });
  expect(await bindingRows(database)).toHaveLength(0);
});

test('revokes only the requested local user and reconcile marks a refused binding', async ({
  database,
}) => {
  const harness = createHarness(database);
  await signIn(harness);
  harness.mode.subject = 'other';
  await signIn(harness);
  await harness.service.logout('user-1');
  expect(harness.revoked).toEqual(['user-1']);
  harness.mode.hub = 'revoked';
  const report = await harness.service.reconcile();
  expect(report.checked).toBe(2);
  expect(report.revoked).toBe(2);
  expect(harness.revoked).toEqual(['user-1', 'user-1', 'user-2']);
  const rows = await bindingRows(database);
  expect(rows.every((row) => row.status === 'revoked')).toBe(true);
});

test('linkMode binds a Hub person to the authenticated local user without creating one', async ({
  database,
}) => {
  const harness = createHarness(database, undefined, { linkMode: true });
  const started = await harness.service.startLogin({
    request: new Request('http://app.example/api/identityClient/login?link=1'),
    link: true,
    localUserId: 'portal-user-1',
  });
  const state = new URL(started.authorizationUrl).searchParams.get('state');
  const response = await harness.service.completeLogin({
    request: new Request('http://app.example/api/identityClient/callback'),
    code: 'code-1',
    state: state ?? '',
  });
  expect(response.status).toBe(302);
  expect(harness.created).toEqual([]);
  expect(harness.signedIn).toEqual(['portal-user-1']);
  const rows = await bindingRows(database);
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({
    personId: 'person-1',
    localUserId: 'portal-user-1',
    status: 'active',
  });
  expect(await harness.service.reconcile()).toEqual({
    checked: 1,
    active: 1,
    revoked: 0,
  });
  expect(harness.created).toEqual([]);
  expect(harness.revoked).toEqual([]);
});

test('linkMode rejects an unauthenticated link attempt and never creates a user', async ({
  database,
}) => {
  const harness = createHarness(database, undefined, { linkMode: true });
  await expect(
    harness.service.startLogin({
      request: new Request(
        'http://app.example/api/identityClient/login?link=1',
      ),
      link: true,
    }),
  ).rejects.toMatchObject({ reason: 'IDENTITY_LINK_REQUIRED' });
  const started = await harness.service.startLogin({
    request: new Request('http://app.example/api/identityClient/login'),
  });
  const state = new URL(started.authorizationUrl).searchParams.get('state');
  await expect(
    harness.service.completeLogin({
      request: new Request('http://app.example/api/identityClient/callback'),
      code: 'code-1',
      state: state ?? '',
    }),
  ).rejects.toMatchObject({ reason: 'IDENTITY_LINK_REQUIRED' });
  expect(harness.created).toEqual([]);
  expect(harness.signedIn).toEqual([]);
  expect(await bindingRows(database)).toHaveLength(0);
});

test('linkMode refuses when the person is already bound to another local user', async ({
  database,
}) => {
  const first = createHarness(database, undefined, { linkMode: true });
  const firstStarted = await first.service.startLogin({
    request: new Request('http://app.example/api/identityClient/login?link=1'),
    link: true,
    localUserId: 'portal-user-1',
  });
  const firstToken =
    new URL(firstStarted.authorizationUrl).searchParams.get('state') ?? '';
  await first.service.completeLogin({
    request: new Request('http://app.example/cb'),
    code: 'code-1',
    state: firstToken,
  });

  const second = createHarness(database, undefined, { linkMode: true });
  const started = await second.service.startLogin({
    request: new Request('http://app.example/api/identityClient/login?link=1'),
    link: true,
    localUserId: 'portal-user-2',
  });
  const state = new URL(started.authorizationUrl).searchParams.get('state');
  await expect(
    second.service.completeLogin({
      request: new Request('http://app.example/cb'),
      code: 'code-2',
      state: state ?? '',
    }),
  ).rejects.toMatchObject({ reason: 'IDENTITY_CLIENT_PERSON_BOUND' });
  expect(second.created).toEqual([]);
});

test('linkMode refuses when the local user is already bound to another person', async ({
  database,
}) => {
  const harness = createHarness(database, undefined, { linkMode: true });
  const firstStarted = await harness.service.startLogin({
    request: new Request('http://app.example/api/identityClient/login?link=1'),
    link: true,
    localUserId: 'portal-user-1',
  });
  const firstState = new URL(firstStarted.authorizationUrl).searchParams.get(
    'state',
  );
  await harness.service.completeLogin({
    request: new Request('http://app.example/cb'),
    code: 'code-1',
    state: firstState ?? '',
  });

  harness.mode.subject = 'other';
  const secondStarted = await harness.service.startLogin({
    request: new Request('http://app.example/api/identityClient/login?link=1'),
    link: true,
    localUserId: 'portal-user-1',
  });
  const secondState = new URL(secondStarted.authorizationUrl).searchParams.get(
    'state',
  );
  await expect(
    harness.service.completeLogin({
      request: new Request('http://app.example/cb'),
      code: 'code-2',
      state: secondState ?? '',
    }),
  ).rejects.toMatchObject({ reason: 'IDENTITY_CLIENT_USER_BOUND' });
  expect(harness.created).toEqual([]);
});

test('linkMode reuses an existing binding for the same person and local user', async ({
  database,
}) => {
  const harness = createHarness(database, undefined, { linkMode: true });
  for (let i = 0; i < 2; i += 1) {
    const started = await harness.service.startLogin({
      request: new Request(
        'http://app.example/api/identityClient/login?link=1',
      ),
      link: true,
      localUserId: 'portal-user-1',
    });
    const state = new URL(started.authorizationUrl).searchParams.get('state');
    await harness.service.completeLogin({
      request: new Request('http://app.example/cb'),
      code: `code-${i}`,
      state: state ?? '',
    });
  }
  expect(harness.created).toEqual([]);
  expect(harness.signedIn).toEqual(['portal-user-1', 'portal-user-1']);
  expect(await bindingRows(database)).toHaveLength(1);

  const anonymous = await harness.service.startLogin({
    request: new Request('http://app.example/api/identityClient/login'),
  });
  const anonymousState =
    new URL(anonymous.authorizationUrl).searchParams.get('state') ?? '';
  const reused = await harness.service.completeLogin({
    request: new Request('http://app.example/cb'),
    code: 'code-reuse',
    state: anonymousState,
  });
  expect(reused.status).toBe(302);
  expect(harness.created).toEqual([]);
  expect(harness.signedIn).toEqual([
    'portal-user-1',
    'portal-user-1',
    'portal-user-1',
  ]);
  expect(await bindingRows(database)).toHaveLength(1);
});

test('link mode off still creates a local user when no binding exists', async ({
  database,
}) => {
  const harness = createHarness(database);
  const started = await harness.service.startLogin({
    request: new Request('http://app.example/api/identityClient/login?link=1'),
    link: true,
    localUserId: 'should-not-bind',
  });
  const state = new URL(started.authorizationUrl).searchParams.get('state');
  const response = await harness.service.completeLogin({
    request: new Request('http://app.example/cb'),
    code: 'code-1',
    state: state ?? '',
  });
  expect(response.status).toBe(302);
  expect(harness.created).toEqual(['user-1']);
  expect(harness.signedIn).toEqual(['user-1']);
  const rows = await bindingRows(database);
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({
    personId: 'person-1',
    localUserId: 'user-1',
  });
});

test('inbox person.disabled revokes this application session only', async ({
  database,
}) => {
  const harness = createHarness(database);
  await signIn(harness);
  const first = await harness.service.ingestEvent({
    eventId: 'evt-1',
    eventType: 'person.disabled',
    personId: 'person-1',
    payload: { reason: 'left' },
  });
  expect(first).toEqual({ duplicate: false, processed: true });
  expect(harness.revoked).toEqual(['user-1']);
  const again = await harness.service.ingestEvent({
    eventId: 'evt-1',
    eventType: 'person.disabled',
    personId: 'person-1',
    payload: { reason: 'left' },
  });
  expect(again).toEqual({ duplicate: true, processed: true });
  expect(harness.revoked).toEqual(['user-1']);
});
