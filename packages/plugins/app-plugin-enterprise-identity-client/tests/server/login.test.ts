import { fileURLToPath } from 'node:url';

import { createDatabaseTest } from '@nocobase/app-testing/server';
import type { DatabaseConnection, DatabaseManager } from '@nocobase/db';
import { generateKeyPair, SignJWT } from 'jose';
import { expect } from 'vitest';

import { resolveEnterpriseIdentityConfig } from '../../server/config.js';
import { verifyIdToken } from '../../server/oidc/verify.js';
import {
  EnterpriseIdentityClientService,
  type EnterpriseIdentityClientDeps,
} from '../../server/services/enterprise-identity-client.js';
import { tables } from '../../server/tables.js';
import { clearDatabaseEnv } from '../helpers/clear-db-env.js';

clearDatabaseEnv();

const issuer = 'https://idp.example';
const clientId = 'client-1';
const keys = await generateKeyPair('RS256');

const test = createDatabaseTest({
  migrations: [
    {
      packageName: '@nocobase/app-plugin-enterprise-identity-client',
      directory: fileURLToPath(
        new URL('../../database/migrations', import.meta.url),
      ),
    },
  ],
});

test('first login creates one user and a repeat login reuses it', async ({
  database,
}) => {
  const harness = createHarness(database);
  const first = await signIn(harness, 'subject-1');
  expect(first.status).toBe(302);
  expect(first.headers.get('location')).toBe('/records');
  expect(first.headers.get('set-cookie')).toContain('session_token');
  expect(harness.created).toEqual(['user-1']);

  const second = await signIn(harness, 'subject-1');
  expect(second.status).toBe(302);
  expect(harness.created).toEqual(['user-1']);
  const rows = await bindings(database);
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({
    personId: 'person-1',
    localUserId: 'user-1',
    status: 'active',
  });

  await harness.service.logout('user-1');
  expect(harness.revoked).toEqual(['user-1']);

  harness.membership = [
    {
      personId: 'person-1',
      personStatus: 'active',
      membershipStatus: 'active',
      personVersion: 9,
      membershipRevision: 3,
    },
  ];
  expect(await harness.service.reconcile()).toEqual({
    checked: 1,
    active: 1,
    revoked: 0,
  });
  expect(harness.revoked).toEqual(['user-1']);

  harness.membership = [
    {
      personId: 'person-1',
      personStatus: 'disabled',
      membershipStatus: 'revoked',
      personVersion: 10,
      membershipRevision: 4,
    },
  ];
  expect(await harness.service.reconcile()).toEqual({
    checked: 1,
    active: 0,
    revoked: 1,
  });
  expect(harness.revoked).toEqual(['user-1', 'user-1']);
  expect((await bindings(database))[0]).toMatchObject({ status: 'revoked' });
});

test('a disabled person or inactive membership does not create a session', async ({
  database,
}) => {
  const harness = createHarness(database);
  harness.resolveStatus = 403;
  harness.resolveReason = 'IDENTITY_HUB_PERSON_NOT_ACTIVE';
  await expect(signIn(harness, 'subject-1')).rejects.toMatchObject({
    reason: 'IDENTITY_HUB_PERSON_NOT_ACTIVE',
  });
  expect(harness.signedIn).toEqual([]);
  expect(await bindings(database)).toHaveLength(0);

  harness.resolveReason = 'IDENTITY_HUB_MEMBERSHIP_NOT_ACTIVE';
  await expect(signIn(harness, 'subject-2')).rejects.toMatchObject({
    reason: 'IDENTITY_HUB_MEMBERSHIP_NOT_ACTIVE',
  });
  expect(harness.signedIn).toEqual([]);
});

test('rejects a callback state that was not issued here', async ({
  database,
}) => {
  const harness = createHarness(database);
  await expect(
    harness.service.completeLogin({
      request: new Request(
        'https://app.example/main/api/identityClient/callback',
      ),
      code: 'code-1',
      state: 'not-issued',
    }),
  ).rejects.toMatchObject({ reason: 'IDENTITY_CLIENT_STATE_MISMATCH' });
  expect(harness.signedIn).toEqual([]);
});

test('concurrent first login keeps a single local user', async ({
  database,
}) => {
  const harness = createHarness(database);
  const [left, right] = await Promise.all([
    signIn(harness, 'subject-race'),
    signIn(harness, 'subject-race'),
  ]);
  expect(left.status).toBe(302);
  expect(right.status).toBe(302);
  expect(new Set(harness.signedIn).size).toBe(1);
  const rows = await bindings(database);
  expect(rows).toHaveLength(1);
  expect(rows[0]?.localUserId).toBe(harness.signedIn[0]);
});

test('a duplicate e-mail is not merged into an existing local user', async ({
  database,
}) => {
  const harness = createHarness(database, { emailConflict: true });
  await expect(signIn(harness, 'subject-mail')).rejects.toMatchObject({
    reason: 'IDENTITY_CLIENT_EMAIL_CONFLICT',
  });
  expect(await bindings(database)).toHaveLength(0);
  expect(harness.signedIn).toEqual([]);
});

test('the person id unique constraint accepts only one binding', async ({
  database,
}) => {
  const now = new Date();
  const insert = (bindingId: string, localUserId: string) =>
    database
      .connection()
      .query.insertInto(tables.bindings)
      .values({
        bindingId,
        personId: 'person-unique',
        localUserId,
        appId: 'meeting',
        deploymentId: 'meeting-dev',
        issuer,
        subject: 'subject-unique',
        status: 'active',
        personRevision: 1,
        membershipRevision: 1,
        sourceRevision: null,
        lastSyncedAt: now,
        createdAt: now,
        updatedAt: now,
      })
      .execute();
  const results = await Promise.allSettled([
    insert('binding-a', 'user-a'),
    insert('binding-b', 'user-b'),
  ]);
  expect(
    results.filter((result) => result.status === 'fulfilled'),
  ).toHaveLength(1);
  expect(await bindings(database)).toHaveLength(1);
});

test('health reports a missing configuration without calling the hub', async ({
  database,
}) => {
  const harness = createHarness(database, { configured: false });
  await expect(harness.service.health()).resolves.toEqual({
    configured: false,
    hubReachable: null,
    bindings: 0,
  });
  expect(harness.fetched).toEqual([]);
});

interface Harness {
  service: EnterpriseIdentityClientService;
  readonly created: string[];
  readonly revoked: string[];
  readonly signedIn: string[];
  readonly fetched: string[];
  resolveStatus: number;
  resolveReason: string;
  membership: unknown[];
}

function createHarness(
  database: DatabaseManager,
  options: { emailConflict?: boolean; configured?: boolean } = {},
): Harness {
  const created: string[] = [];
  const revoked: string[] = [];
  const signedIn: string[] = [];
  const fetched: string[] = [];
  const harness = {
    created,
    revoked,
    signedIn,
    fetched,
    resolveStatus: 200,
    resolveReason: '',
    membership: [
      {
        personId: 'person-1',
        personStatus: 'active',
        membershipStatus: 'active',
        personVersion: 4,
        membershipRevision: 2,
      },
    ],
  } as Harness;
  const config = resolveEnterpriseIdentityConfig(
    options.configured === false
      ? {}
      : {
          issuer,
          clientId,
          clientSecret: 'client-secret',
          identityHubUrl: 'https://hub.example/main/api',
          deploymentId: 'meeting-dev',
          deploymentKey: 'deployment-key',
          appId: 'meeting',
        },
  );
  const deps: EnterpriseIdentityClientDeps = {
    database: () => database,
    accounts: () => ({
      async createUser(_connection: DatabaseConnection) {
        if (options.emailConflict) throw { code: '23505' };
        const id = `user-${created.length + 1}`;
        created.push(id);
        return { id };
      },
      async signIn(userId: string) {
        signedIn.push(userId);
        const headers = new Headers();
        headers.append('set-cookie', 'session_token=abc; Path=/');
        return new Response(null, { status: 200, headers });
      },
      async revokeSessions(userId: string) {
        revoked.push(userId);
      },
    }),
    config: () => config,
    publicBasePath: () => '/main',
    fetch: async (input, init) => {
      const url = String(input);
      fetched.push(url);
      if (url.includes('openid-configuration')) {
        return json({
          issuer,
          authorization_endpoint: 'https://idp.example/authorize',
          token_endpoint: 'https://idp.example/token',
          jwks_uri: 'https://idp.example/jwks',
        });
      }
      if (url.endsWith('/token')) {
        const code = new URLSearchParams(String(init?.body ?? '')).get('code');
        return json({ id_token: await idToken(code ?? 'nonce') });
      }
      if (url.endsWith('/identityHub/resolve')) {
        if (harness.resolveStatus !== 200) {
          return json(
            { error: { reason: harness.resolveReason } },
            harness.resolveStatus,
          );
        }
        const body = JSON.parse(String(init?.body ?? '{}')) as {
          subject?: string;
        };
        return json({
          data: {
            personId: 'person-1',
            displayName: 'Ada',
            email: 'ada@example.com',
            personRevision: 4,
            membershipRevision: 2,
            deploymentId: 'meeting-dev',
            appId: 'meeting',
            status: 'active',
            subject: body.subject,
          },
        });
      }
      if (url.endsWith('/identityHub/membership-status')) {
        return json({ data: harness.membership });
      }
      return new Response('ok', { status: 200 });
    },
    verify: (token, expected) =>
      verifyIdToken(token, {
        ...expected,
        getKey: async () => keys.publicKey,
      }),
  };
  harness.service = new EnterpriseIdentityClientService(deps);
  return harness;
}

async function signIn(harness: Harness, subject: string): Promise<Response> {
  currentSubject = subject;
  const started = await harness.service.startLogin({
    request: new Request(
      'https://app.example/main/api/identityClient/login?returnTo=%2Frecords',
    ),
    returnTo: '/records',
  });
  const url = new URL(started.authorizationUrl);
  expect(url.searchParams.get('code_challenge_method')).toBe('S256');
  const state = url.searchParams.get('state') ?? '';
  const nonce = url.searchParams.get('nonce') ?? '';
  return harness.service.completeLogin({
    request: new Request(
      `https://app.example/main/api/identityClient/callback?code=${nonce}&state=${state}`,
    ),
    code: nonce,
    state,
  });
}

let currentSubject = 'subject-1';

function idToken(nonce: string): Promise<string> {
  return new SignJWT({ nonce })
    .setProtectedHeader({ alg: 'RS256' })
    .setIssuer(issuer)
    .setAudience(clientId)
    .setSubject(currentSubject)
    .setIssuedAt()
    .setExpirationTime('1h')
    .sign(keys.privateKey);
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function bindings(database: DatabaseManager) {
  return database
    .connection()
    .query.selectFrom(tables.bindings)
    .selectAll()
    .execute();
}
