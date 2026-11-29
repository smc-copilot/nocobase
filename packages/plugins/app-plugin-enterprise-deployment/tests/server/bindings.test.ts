import { fileURLToPath } from 'node:url';

import { createDatabaseTest } from '@nocobase/app-testing/server';
import type { DatabaseManager } from '@nocobase/db';
import { expect } from 'vitest';

import { EnterpriseDeploymentService } from '../../server/services/enterprise-deployment.js';
import type {
  HubRegistryPort,
  ReleaseAppSnapshot,
  ReleasesPort,
} from '../../server/services/ports.js';
import '../helpers/clear-db-env.js';

const test = createDatabaseTest({
  migrations: [
    {
      packageName: '@nocobase/app-plugin-enterprise-deployment',
      directory: fileURLToPath(
        new URL('../../database/migrations', import.meta.url),
      ),
    },
  ],
});

const actor = { actorId: 'user-1' };
const page = { page: 1, pageSize: 20 };

class MemoryReleases implements ReleasesPort {
  public readonly environments = new Map<
    string,
    { id: string; driver: string }
  >();
  public readonly apps = new Map<string, ReleaseAppSnapshot>();

  public async findEnvironment(environmentId: string) {
    return this.environments.get(environmentId) ?? null;
  }

  public async findReleaseApp(releaseAppId: string) {
    return this.apps.get(releaseAppId) ?? null;
  }

  public async allocateReleaseApp(input: {
    logicalAppId: string;
    environmentId: string;
    publicBaseUrl: string;
  }) {
    const id = `rel-${input.logicalAppId}-${input.environmentId}`;
    const app = {
      id,
      environmentId: input.environmentId,
      name: input.logicalAppId,
    };
    this.apps.set(id, app);
    return app;
  }
}

function createService(database: DatabaseManager) {
  const releases = new MemoryReleases();
  releases.environments.set('env-test', { id: 'env-test', driver: 'host' });
  const hub: HubRegistryPort = {
    configured: true,
    async readApp(appId) {
      if (appId === 'meeting' || appId === 'enterprise-portal') {
        return { appId, status: 'active', displayName: appId };
      }
      return null;
    },
  };
  return {
    releases,
    service: new EnterpriseDeploymentService({ database, releases, hub }),
  };
}

function bindingInput(
  appId: string,
  environmentId = 'env-test',
  identityMode: 'local' | 'enterprise' = 'enterprise',
) {
  return {
    appId,
    environmentId,
    identityMode,
    publicBaseUrl: `https://${appId}.example`,
  };
}

test('creates a binding with driver-derived hostScopeId and rejects a duplicate pair', async ({
  database,
}) => {
  const { service } = createService(database);
  const operation = await service.createBinding(
    actor,
    bindingInput('meeting'),
    'create-1',
  );
  const binding = await service.getBinding(operation.bindingId);
  expect(binding.hostScopeId).toBe('host');
  expect(binding.releaseAppId).toBe('rel-meeting-env-test');
  expect(operation.traceId).toBeTruthy();

  await expect(
    service.createBinding(
      actor,
      bindingInput('meeting', 'env-test', 'local'),
      'create-2',
    ),
  ).rejects.toMatchObject({ reason: 'BINDING_EXISTS' });
});

test('same idempotency key and payload returns the original operation', async ({
  database,
}) => {
  const { service } = createService(database);
  const first = await service.createBinding(
    actor,
    bindingInput('meeting'),
    'same-key',
  );
  const second = await service.createBinding(
    actor,
    bindingInput('meeting'),
    'same-key',
  );
  expect(second.operationId).toBe(first.operationId);
});

test('same idempotency key with a different payload conflicts', async ({
  database,
}) => {
  const { service } = createService(database);
  await service.createBinding(actor, bindingInput('meeting'), 'conflict-key');
  await expect(
    service.createBinding(
      actor,
      bindingInput('enterprise-portal'),
      'conflict-key',
    ),
  ).rejects.toMatchObject({ reason: 'IDEMPOTENCY_PAYLOAD_MISMATCH' });
});

test('adopt dryRun writes nothing and reports an environment mismatch', async ({
  database,
}) => {
  const { service, releases } = createService(database);
  const created = await service.createBinding(
    actor,
    bindingInput('meeting'),
    'adopt-setup',
  );
  releases.apps.set('rel-other', {
    id: 'rel-other',
    environmentId: 'env-other',
    name: 'other',
  });
  const before = await service.listOperations(created.bindingId, page);
  const bindingBefore = await service.getBinding(created.bindingId);
  const dryRun = await service.adopt(
    actor,
    created.bindingId,
    {
      releaseAppId: 'rel-other',
      expectedRevision: bindingBefore.lifecycleRevision,
      dryRun: true,
      confirmed: false,
    },
    'adopt-dry',
  );
  expect(dryRun).toMatchObject({ dryRun: true });
  if (!('dryRun' in dryRun)) throw new Error('expected dry run');
  expect(dryRun.conflicts.map((item) => item.code)).toContain(
    'RELEASE_APP_ENVIRONMENT_MISMATCH',
  );
  const after = await service.listOperations(created.bindingId, page);
  expect(after.total).toBe(before.total);
  const bindingAfter = await service.getBinding(created.bindingId);
  expect(bindingAfter.updatedAt).toBe(bindingBefore.updatedAt);
  expect(bindingAfter.releaseAppId).toBe(bindingBefore.releaseAppId);
});

test('confirmed adopt with a mismatch stays needsReview and unmanaged', async ({
  database,
}) => {
  const { service, releases } = createService(database);
  const created = await service.createBinding(
    actor,
    bindingInput('meeting'),
    'adopt-confirm-setup',
  );
  releases.apps.set('rel-other', {
    id: 'rel-other',
    environmentId: 'env-other',
    name: 'other',
  });
  const binding = await service.getBinding(created.bindingId);
  const operation = await service.adopt(
    actor,
    created.bindingId,
    {
      releaseAppId: 'rel-other',
      expectedRevision: binding.lifecycleRevision,
      dryRun: false,
      confirmed: true,
    },
    'adopt-confirm',
  );
  if ('dryRun' in operation) throw new Error('expected operation');
  expect(operation.state).toBe('needsReview');
  expect(operation.error?.reason).toBe('RELEASE_APP_ENVIRONMENT_MISMATCH');
  const stored = await service.getBinding(created.bindingId);
  expect(stored.releaseAppId).toBe('rel-meeting-env-test');
  expect(stored.identityState).toBe('pending');
});

test('CAS rejects a stale expectedRevision', async ({ database }) => {
  const { service } = createService(database);
  const created = await service.createBinding(
    actor,
    bindingInput('meeting'),
    'cas-setup',
  );
  await expect(
    service.createOperation(
      actor,
      created.bindingId,
      { type: 'start', expectedRevision: 99, parameters: {} },
      'cas-op',
    ),
  ).rejects.toMatchObject({ reason: 'REVISION_CONFLICT' });
});

test('a pending write blocks another write on the same binding', async ({
  database,
}) => {
  const { service } = createService(database);
  const created = await service.createBinding(
    actor,
    bindingInput('meeting'),
    'serial-setup',
  );
  const now = new Date();
  await database
    .connection()
    .query.insertInto('enterpriseDeploymentOperations')
    .values({
      operationId: 'pending-op',
      bindingId: created.bindingId,
      type: 'start',
      idempotencyKey: 'pending-key',
      payloadHash: 'a'.repeat(64),
      desiredRevision: 1,
      state: 'pending',
      step: null,
      attempt: 1,
      externalRefs: '{}',
      lastErrorReason: null,
      actorId: 'user-1',
      traceId: 'trace-pending',
      nextAttemptAt: null,
      createdAt: now,
      finishedAt: null,
    })
    .execute();
  await expect(
    service.createOperation(
      actor,
      created.bindingId,
      { type: 'stop', expectedRevision: 1, parameters: {} },
      'serial-op',
    ),
  ).rejects.toMatchObject({ reason: 'BINDING_OPERATION_ACTIVE' });
});
