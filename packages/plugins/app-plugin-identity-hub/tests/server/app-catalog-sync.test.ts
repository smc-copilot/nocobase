import { fileURLToPath } from 'node:url';

import { createDatabaseTest } from '@nocobase/app-testing/server';
import type { DatabaseManager } from '@nocobase/db';
import { expect } from 'vitest';

import { InMemoryOutboxPublisher } from '../../server/outbox.js';
import { HubRuntime } from '../../server/runtime.js';
import {
  createIdentityHubServices,
  type IdentityHubServices,
} from '../../server/services/create.js';
import { clearDatabaseEnv } from '../helpers/clear-db-env.js';

clearDatabaseEnv();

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

const COMMIT = 'a'.repeat(40);
const NEXT_COMMIT = 'b'.repeat(40);

function meeting(sourceVersion = '0.1.0', sourceCommit = COMMIT) {
  return {
    appId: 'meeting',
    sourcePath: 'packages/apps/app-meeting',
    packageName: '@nocobase/app-meeting',
    sourceVersion,
    sourceCommit,
  };
}

function hub(database: DatabaseManager): IdentityHubServices {
  let tick = 0;
  return createIdentityHubServices(
    new HubRuntime(
      database,
      new InMemoryOutboxPublisher(),
      () => new Date(Date.UTC(2026, 10, 29, 0, 0, tick++)),
    ),
  );
}

test('creates a catalog app suspended and leaves a second sync unchanged', async ({
  database,
}) => {
  const services = hub(database);
  const manual = await services.apps.register({
    appId: 'legacy',
    displayName: 'Legacy',
  });
  expect(manual).toMatchObject({
    status: 'active',
    sourcePath: null,
    sourceVersion: null,
    sourceCommit: null,
  });
  const before = (await services.audit.list({ pageSize: 100 })).total;
  const created = await services.catalogSync.sync(
    { schemaVersion: 1, sourceCommit: COMMIT, apps: [meeting()] },
    { actorId: 'publisher-1' },
  );
  expect(created).toEqual({
    sourceCommit: COMMIT,
    created: ['meeting'],
    updated: [],
    unchanged: [],
    conflicts: [],
  });
  const app = await services.apps.get('meeting');
  expect(app).toMatchObject({
    appId: 'meeting',
    displayName: 'meeting',
    packageName: '@nocobase/app-meeting',
    sourcePath: 'packages/apps/app-meeting',
    sourceVersion: '0.1.0',
    sourceCommit: COMMIT,
    status: 'suspended',
    owner: null,
  });
  const again = await services.catalogSync.sync({
    apps: [meeting()],
  });
  expect(again).toEqual({
    sourceCommit: COMMIT,
    created: [],
    updated: [],
    unchanged: ['meeting'],
    conflicts: [],
  });
  expect((await services.apps.get('meeting')).updatedAt).toBe(app.updatedAt);
  expect((await services.apps.get('legacy')).status).toBe('active');
  expect((await services.audit.list({ pageSize: 100 })).total).toBe(before + 1);
});

test('updates source fields without granting access or changing the release', async ({
  database,
}) => {
  const services = hub(database);
  await services.catalogSync.sync({ apps: [meeting()] });
  await services.apps.update('meeting', { status: 'active', owner: 'ada' });
  const deployment = await services.deployments.create({
    appId: 'meeting',
    environment: 'prod',
    releaseId: 'rel-1',
  });
  const person = await services.persons.create({ displayName: 'Grace' });
  const membership = await services.memberships.grant({
    personId: person.personId,
    deploymentId: deployment.deploymentId,
  });
  const updated = await services.catalogSync.sync({
    sourceCommit: NEXT_COMMIT,
    apps: [meeting('0.2.0', NEXT_COMMIT)],
  });
  expect(updated.updated).toEqual(['meeting']);
  expect(updated.conflicts).toEqual([]);
  const app = await services.apps.get('meeting');
  expect(app).toMatchObject({
    status: 'active',
    owner: 'ada',
    displayName: 'meeting',
    sourceVersion: '0.2.0',
    sourceCommit: NEXT_COMMIT,
  });
  expect(
    (await services.deployments.get(deployment.deploymentId)).releaseId,
  ).toBe('rel-1');
  expect(
    await services.memberships.find(person.personId, deployment.deploymentId),
  ).toMatchObject({
    membershipId: membership.membershipId,
    status: 'active',
    revision: membership.revision,
  });
});

test('rejects a package conflict without creating the other snapshot rows', async ({
  database,
}) => {
  const services = hub(database);
  await services.apps.register({
    appId: 'meeting',
    displayName: 'Meeting',
    packageName: '@nocobase/app-meeting',
    status: 'active',
  });
  const summary = await services.catalogSync.sync({
    apps: [
      {
        ...meeting(),
        packageName: '@nocobase/app-other',
      },
      {
        appId: 'enterprise-portal',
        sourcePath: 'packages/apps/app-enterprise-portal',
        packageName: '@superice/app-enterprise-portal',
        sourceVersion: '0.1.0',
        sourceCommit: COMMIT,
      },
    ],
  });
  expect(summary.conflicts).toEqual([
    expect.objectContaining({
      appId: 'meeting',
      packageName: '@nocobase/app-other',
      reason: 'PACKAGE_NAME_MISMATCH',
      existingAppId: 'meeting',
      existingPackageName: '@nocobase/app-meeting',
    }),
  ]);
  expect(summary.created).toEqual([]);
  expect((await services.apps.get('meeting')).status).toBe('active');
  expect((await services.apps.get('meeting')).packageName).toBe(
    '@nocobase/app-meeting',
  );
  await expect(services.apps.get('enterprise-portal')).rejects.toMatchObject({
    reason: 'IDENTITY_HUB_APP_NOT_FOUND',
  });
});

test('rejects a package name owned by a different application', async ({
  database,
}) => {
  const services = hub(database);
  await services.apps.register({
    appId: 'portal',
    displayName: 'Portal',
    packageName: '@nocobase/app-meeting',
  });
  const summary = await services.catalogSync.sync({ apps: [meeting()] });
  expect(summary.conflicts).toEqual([
    expect.objectContaining({
      appId: 'meeting',
      reason: 'PACKAGE_NAME_OWNED',
      existingAppId: 'portal',
    }),
  ]);
  await expect(services.apps.get('meeting')).rejects.toMatchObject({
    reason: 'IDENTITY_HUB_APP_NOT_FOUND',
  });
  expect((await services.apps.get('portal')).packageName).toBe(
    '@nocobase/app-meeting',
  );
});

test('does not guess a package name for a manual application', async ({
  database,
}) => {
  const services = hub(database);
  await services.apps.register({
    appId: 'meeting',
    displayName: 'Meeting',
  });
  const summary = await services.catalogSync.sync({ apps: [meeting()] });
  expect(summary.conflicts[0]).toMatchObject({
    reason: 'PACKAGE_NAME_MISMATCH',
    existingPackageName: null,
  });
  expect((await services.apps.get('meeting')).packageName).toBeNull();
  expect((await services.apps.get('meeting')).sourceCommit).toBeNull();
});

test('stores classification on metadata and updates it without changing access', async ({
  database,
}) => {
  const services = hub(database);
  const created = await services.catalogSync.sync({
    apps: [
      {
        ...meeting(),
        appKind: 'business',
        releaseEligible: true,
        deploymentProfile: 'meeting',
      },
    ],
  });
  expect(created.created).toEqual(['meeting']);
  const app = await services.apps.get('meeting');
  expect(app.metadata).toEqual({
    appKind: 'business',
    releaseEligible: true,
    deploymentProfile: 'meeting',
  });
  expect(app.status).toBe('suspended');
  expect(app.appKind).toBe('business');
  expect(app.releaseEligible).toBe(true);
  await services.apps.update('meeting', {
    status: 'active',
    metadata: { tier: 'gold', note: 'keep' },
  });
  const updated = await services.catalogSync.sync({
    apps: [
      {
        ...meeting(),
        appKind: 'business',
        releaseEligible: true,
        deploymentProfile: 'meeting-ha',
      },
    ],
  });
  expect(updated.updated).toEqual(['meeting']);
  const stored = await services.apps.get('meeting');
  expect(stored.status).toBe('active');
  expect(stored.metadata).toEqual({
    tier: 'gold',
    note: 'keep',
    appKind: 'business',
    releaseEligible: true,
    deploymentProfile: 'meeting-ha',
  });
  const again = await services.catalogSync.sync({
    apps: [
      {
        ...meeting(),
        appKind: 'business',
        releaseEligible: true,
        deploymentProfile: 'meeting-ha',
      },
    ],
  });
  expect(again.unchanged).toEqual(['meeting']);
});

test('rejects classification that is partial or invalid', async ({
  database,
}) => {
  const services = hub(database);
  await expect(
    services.catalogSync.sync({
      apps: [{ ...meeting(), appKind: 'business' }],
    }),
  ).rejects.toMatchObject({ reason: 'IDENTITY_HUB_APP_CATALOG_INVALID' });
  await expect(
    services.catalogSync.sync({
      apps: [
        {
          ...meeting(),
          appKind: 'internal',
          releaseEligible: true,
          deploymentProfile: 'meeting',
        },
      ],
    } as never),
  ).rejects.toMatchObject({ reason: 'IDENTITY_HUB_APP_CATALOG_INVALID' });
  await expect(
    services.catalogSync.sync({
      apps: [
        {
          ...meeting(),
          appKind: 'demo',
          releaseEligible: false,
          deploymentProfile: ' demo ',
        },
      ],
    }),
  ).rejects.toMatchObject({ reason: 'IDENTITY_HUB_APP_CATALOG_INVALID' });
  await expect(services.apps.get('meeting')).rejects.toMatchObject({
    reason: 'IDENTITY_HUB_APP_NOT_FOUND',
  });
});

test('rejects a snapshot whose source path does not match the app id', async ({
  database,
}) => {
  const services = hub(database);
  await expect(
    services.catalogSync.sync({
      apps: [{ ...meeting(), sourcePath: 'packages/apps/app-other' }],
    }),
  ).rejects.toMatchObject({ reason: 'IDENTITY_HUB_APP_CATALOG_INVALID' });
  await expect(services.apps.get('meeting')).rejects.toMatchObject({
    reason: 'IDENTITY_HUB_APP_NOT_FOUND',
  });
});

test('refuses a catalog snapshot that still uses the legacy Identity Hub id', async ({
  database,
}) => {
  const services = hub(database);
  const summary = await services.catalogSync.sync({
    apps: [
      {
        appId: 'identity-center',
        sourcePath: 'packages/apps/app-identity-center',
        packageName: '@superice/app-identity-hub',
        sourceVersion: '0.1.0',
        sourceCommit: COMMIT,
      },
    ],
  });
  expect(summary.created).toEqual([]);
  expect(summary.conflicts[0]).toMatchObject({
    appId: 'identity-center',
    reason: 'PACKAGE_NAME_MISMATCH',
  });
  await expect(services.apps.get('identity-center')).rejects.toMatchObject({
    reason: 'IDENTITY_HUB_APP_NOT_FOUND',
  });
});

test('refuses to create identity-hub while identity-center still exists', async ({
  database,
}) => {
  const services = hub(database);
  const now = new Date('2026-11-01T00:00:00.000Z');
  await database
    .connection()
    .query.insertInto('identityHubApps')
    .values({
      appId: 'identity-center',
      displayName: 'Identity Center',
      packageName: '@superice/app-identity-center',
      sourcePath: 'packages/apps/app-identity-center',
      sourceVersion: '0.1.0',
      sourceCommit: COMMIT,
      appKind: 'system',
      repository: null,
      releaseEligible: true,
      status: 'active',
      owner: null,
      metadata: null,
      createdAt: now,
      updatedAt: now,
    })
    .execute();
  const summary = await services.catalogSync.sync({
    apps: [
      {
        appId: 'identity-hub',
        sourcePath: 'packages/apps/app-identity-hub',
        packageName: '@superice/app-identity-hub',
        sourceVersion: '0.1.0',
        sourceCommit: COMMIT,
        appKind: 'system',
        releaseEligible: true,
        deploymentProfile: 'identity-hub',
      },
    ],
  });
  expect(summary.created).toEqual([]);
  expect(summary.conflicts[0]).toMatchObject({
    appId: 'identity-hub',
    reason: 'PACKAGE_NAME_OWNED',
    existingAppId: 'identity-center',
  });
  await expect(services.apps.get('identity-hub')).rejects.toMatchObject({
    reason: 'IDENTITY_HUB_APP_NOT_FOUND',
  });
});
