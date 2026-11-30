import { randomUUID } from 'node:crypto';

import {
  DEFAULT_ADMIN_CREDENTIALS,
  signIn,
} from '@nocobase/app-plugin-authentication/testing';
import { enterpriseDeploymentAccessToken } from '@nocobase/app-plugin-enterprise-deployment/server/tokens';
import { releasesAccessToken } from '@nocobase/app-plugin-releases/server/tokens';
import { createAppTest } from '@nocobase/app-testing/server';
import { databaseManagerToken, type DatabaseManager } from '@nocobase/db';
import { expect } from 'vitest';

import {
  OBSERVER_SET,
  PUBLISHER_SET,
} from '../../server/lib/enterprise-deployment-permissions.js';
import { createStandaloneServer } from '../../server/standalone.js';

const test = createAppTest({
  createServer: createStandaloneServer,
  config: {
    app: { publicOrigin: 'http://localhost' },
    auth: { secret: 'test-auth-secret-at-least-32-characters' },
  },
});

/**
 * AC-P01..P06, and the permission half of AC-P07. The managed-operation gate
 * that rejects a direct Releases call without an Enterprise Deployment
 * operation is a later module.
 */
test('binding publishers isolate view and operate', async ({
  testApp,
  app,
}) => {
  const admin = await signIn(testApp, DEFAULT_ADMIN_CREDENTIALS);
  const publisherA = await createUser(admin, 'publishera', [PUBLISHER_SET]);
  const publisherB = await createUser(admin, 'publisherb', [PUBLISHER_SET]);
  const observer = await createUser(admin, 'observera', [OBSERVER_SET]);
  const platformAdmin = await createUser(admin, 'platformadmin', [
    'platform-admin',
  ]);

  const owned = {
    appId: 'managed-a',
    bindingId: 'bind-a',
    logicalAppId: 'logical-a',
  };
  const other = {
    appId: 'managed-b',
    bindingId: 'bind-b',
    logicalAppId: 'logical-b',
  };
  const database = app.container.resolve(databaseManagerToken);
  await insertManaged(database, owned);
  await insertManaged(database, other);

  expect(
    (
      await admin.fetch(
        `/enterpriseDeployment/bindings/${owned.bindingId}/publishers`,
        json('POST', { userId: publisherA.id, role: 'publisher' }),
      )
    ).status,
  ).toBe(201);
  expect(
    (
      await admin.fetch(
        `/enterpriseDeployment/bindings/${other.bindingId}/publishers`,
        json('POST', { userId: publisherB.id, role: 'publisher' }),
      )
    ).status,
  ).toBe(201);
  expect(
    (
      await admin.fetch(
        `/enterpriseDeployment/bindings/${owned.bindingId}/publishers`,
        json('POST', { userId: observer.id, role: 'observer' }),
      )
    ).status,
  ).toBe(201);

  const sessionA = await signIn(testApp, publisherA.credentials);
  const sessionB = await signIn(testApp, publisherB.credentials);
  const sessionObserver = await signIn(testApp, observer.credentials);
  const sessionAdmin = await signIn(testApp, platformAdmin.credentials);

  expect(
    (
      await sessionA.fetch(
        `/enterpriseDeployment/bindings/${other.bindingId}/operations`,
        operation('a-on-b'),
      )
    ).status,
  ).toBe(403);
  expect(
    (await sessionA.fetch(`/enterpriseDeployment/bindings/${other.bindingId}`))
      .status,
  ).toBe(403);
  expect(
    (
      await sessionA.fetch(
        `/enterpriseDeployment/bindings/${owned.bindingId}/operations`,
        operation('a-on-a'),
      )
    ).status,
  ).toBe(202);

  const listed = await sessionA.fetch('/enterpriseDeployment/bindings');
  expect(listed.status).toBe(200);
  const listedBody = (await listed.json()) as {
    data: { bindingId: string }[];
  };
  expect(listedBody.data.map((item) => item.bindingId)).toEqual([
    owned.bindingId,
  ]);
  expect(
    (
      await sessionA.fetch(
        `/enterpriseDeployment/bindings/${owned.bindingId}/publishers`,
        json('POST', { userId: publisherB.id, role: 'observer' }),
      )
    ).status,
  ).toBe(403);

  expect(
    (
      await sessionObserver.fetch(
        `/enterpriseDeployment/bindings/${owned.bindingId}`,
      )
    ).status,
  ).toBe(200);
  expect(
    (
      await sessionObserver.fetch(
        `/enterpriseDeployment/bindings/${owned.bindingId}/operations`,
        operation('observer-operate'),
      )
    ).status,
  ).toBe(403);
  expect(
    (
      await sessionObserver.fetch(
        `/enterpriseDeployment/bindings/${other.bindingId}`,
      )
    ).status,
  ).toBe(403);

  expect(
    (await admin.fetch(`/enterpriseDeployment/bindings/${other.bindingId}`))
      .status,
  ).toBe(200);
  expect((await createBinding(admin, 'logical-root')).status).not.toBe(403);
  expect(
    (await createBinding(sessionAdmin, 'logical-platform')).status,
  ).not.toBe(403);
  expect(
    (
      await sessionAdmin.fetch(
        `/enterpriseDeployment/bindings/${other.bindingId}`,
      )
    ).status,
  ).toBe(200);
  const listedB = await sessionB.fetch('/enterpriseDeployment/bindings');
  expect(listedB.status).toBe(200);
  const listedBBody = (await listedB.json()) as {
    data: { bindingId: string }[];
  };
  expect(listedBBody.data.map((item) => item.bindingId)).toEqual([
    other.bindingId,
  ]);

  const releases = app.container.resolve(releasesAccessToken);
  expect(
    await releases.isRelated?.(owned.appId, [publisherA.id], 'operate'),
  ).toBe(true);
  expect(
    await releases.isRelated?.(other.appId, [publisherA.id], 'operate'),
  ).toBe(false);
  expect(await releases.isRelated?.(owned.appId, [observer.id], 'view')).toBe(
    true,
  );
  expect(
    await releases.isRelated?.(owned.appId, [observer.id], 'operate'),
  ).toBe(false);
  expect(await releases.relatedAppIds?.([publisherA.id], 'view')).toEqual([
    owned.appId,
  ]);

  expect(
    (await sessionA.fetch(`/releases/apps/${other.appId}/start`, post()))
      .status,
  ).toBe(403);
  expect(
    (await sessionA.fetch(`/releases/apps/${owned.appId}/start`, post()))
      .status,
  ).not.toBe(403);
  expect(
    (await sessionObserver.fetch(`/releases/apps/${owned.appId}`)).status,
  ).toBe(200);
  expect(
    (await sessionObserver.fetch(`/releases/apps/${owned.appId}/start`, post()))
      .status,
  ).toBe(403);

  expect(
    (
      await admin.fetch(
        `/enterpriseDeployment/bindings/${owned.bindingId}/publishers/${encodeURIComponent(publisherA.id)}`,
        { method: 'DELETE', headers: { origin: 'http://localhost' } },
      )
    ).status,
  ).toBe(200);
  const deployment = app.container.resolve(enterpriseDeploymentAccessToken);
  expect(
    await deployment.allows({
      userId: publisherA.id,
      action: 'operate',
      bindingId: owned.bindingId,
    }),
  ).toBe(false);
  expect(
    (
      await sessionA.fetch(
        `/enterpriseDeployment/bindings/${owned.bindingId}/operations`,
        operation('a-after-revoke'),
      )
    ).status,
  ).toBe(403);
  expect(
    await releases.isRelated?.(owned.appId, [publisherA.id], 'operate'),
  ).toBe(false);
  expect(
    (await sessionA.fetch(`/releases/apps/${owned.appId}/start`, post()))
      .status,
  ).toBe(403);
});

type Session = Awaited<ReturnType<typeof signIn>>;

async function createUser(
  admin: Session,
  username: string,
  sets: readonly string[],
): Promise<{
  id: string;
  credentials: { username: string; password: string };
}> {
  const password = 'Publisher-test-123!';
  const created = await admin.fetch(
    '/users',
    json('POST', {
      name: username,
      username,
      email: `${username}@example.test`,
      password,
      roleScopes: { app: [...sets] },
    }),
  );
  expect(created.status).toBe(201);
  const user = (await created.json()).data as { id: string };
  return { id: user.id, credentials: { username, password } };
}

function createBinding(session: Session, appId: string): Promise<Response> {
  return session.fetch(
    '/enterpriseDeployment/bindings',
    json('POST', {
      appId,
      environmentId: 'env-missing',
      identityMode: 'local',
      publicBaseUrl: `https://${appId}.example`,
    }),
  );
}

async function insertManaged(
  database: DatabaseManager,
  input: { appId: string; bindingId: string; logicalAppId: string },
): Promise<void> {
  const now = new Date();
  const query = database.connection().query;
  await query
    .insertInto('relApps')
    .values({
      id: input.appId,
      environmentId: 'env-unmapped',
      name: input.appId,
      description: null,
      currentDeploymentId: null,
      enabled: false,
      activation: 'eager',
      idleStopMinutes: null,
      dormantAfterHours: null,
      labels: JSON.stringify([]),
      previewOf: null,
      createdBy: null,
      createdVia: 'system',
      createdAt: now,
      updatedAt: now,
    })
    .execute();
  await query
    .insertInto('enterpriseDeploymentBindings')
    .values({
      bindingId: input.bindingId,
      logicalAppId: input.logicalAppId,
      environmentId: 'env-test',
      releaseAppId: input.appId,
      hostScopeId: 'host',
      hubDeploymentId: null,
      hubEnvironment: null,
      hubPolicySnapshot: null,
      identityMode: 'local',
      identityState: 'pending',
      configRevision: 1,
      lifecycleRevision: 1,
      status: 'pending',
      createdAt: now,
      updatedAt: now,
    })
    .execute();
}

function json(method: 'POST', body: unknown): RequestInit {
  return {
    method,
    headers: {
      'content-type': 'application/json',
      origin: 'http://localhost',
      'Idempotency-Key': `${Date.now()}.${randomUUID()}`,
    },
    body: JSON.stringify(body),
  };
}

function operation(key: string): RequestInit {
  return json('POST', {
    type: 'stop',
    expectedRevision: 1,
    parameters: { reason: `access ${key}` },
  });
}

function post(): RequestInit {
  return {
    method: 'POST',
    headers: { origin: 'http://localhost' },
  };
}
