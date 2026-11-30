import { fileURLToPath } from 'node:url';

import { createDatabaseTest } from '@nocobase/app-testing/server';
import type { DatabaseManager } from '@nocobase/db';
import { expect } from 'vitest';

import { text, textOrNull, toInt } from '../../server/rows.js';
import {
  buildExecutor,
  scriptedReleases,
  seedExecution,
} from '../helpers/execution-fixture.js';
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

test('T01-01 a verified first deploy activates a pending binding', async ({
  database,
}) => {
  await seedExecution(database);
  const script = scriptedReleases({
    deployment: { id: 'dep-1', releaseId: 'rel-2', status: 'succeeded' },
    runtime: { state: 'running', available: true, releaseId: 'rel-2' },
  });
  const view = await buildExecutor(database, script).execute('op-1');
  expect(view.state).toBe('succeeded');
  expect(view.step).toBe('confirmed');
  const binding = await readBinding(database);
  expect(binding.status).toBe('active');
  expect(binding.identityState).toBe('active');
  expect(binding.currentDeploymentId).toBe('dep-1');
  expect(binding.currentReleaseId).toBe('rel-2');
  expect(binding.lifecycleRevision).toBe(2);
  const outbox = await database
    .connection()
    .query.selectFrom('enterpriseDeploymentHubSyncOutbox')
    .selectAll()
    .execute();
  expect(outbox).toHaveLength(1);
});

test('T01-02 a failed first deploy stays pending without pointers', async ({
  database,
}) => {
  await seedExecution(database);
  const script = scriptedReleases({
    deployment: { status: 'failed' },
    runtime: { state: 'failed', available: false },
  });
  const view = await buildExecutor(database, script).execute('op-1');
  expect(view.state).toBe('failed');
  expect(view.error?.reason).toBe('RELEASE_EXECUTION_FAILED');
  await expectPending(database);
});

test('T01-03 an unknown host result stays pending without pointers', async ({
  database,
}) => {
  await seedExecution(database);
  const script = scriptedReleases({
    runtime: { state: 'unknown', available: false },
  });
  const view = await buildExecutor(database, script).execute('op-1');
  expect(view.state).toBe('needsReview');
  expect(view.error?.reason).toBe('HOST_RESULT_UNKNOWN');
  await expectPending(database);
});

test('T01-05 upgrade is rejected while the binding is pending', async ({
  database,
}) => {
  await seedExecution(database, {
    type: 'upgrade',
    bindingStatus: 'pending',
    refs: { releaseId: 'rel-3', type: 'upgrade' },
  });
  const script = scriptedReleases();
  const view = await buildExecutor(database, script).execute('op-1');
  expect(view.state).toBe('failed');
  expect(view.error?.reason).toBe('BINDING_NOT_ACTIVE');
  expect(script.calls.deploy).toHaveLength(0);
  await expectPending(database);
});

async function expectPending(database: DatabaseManager): Promise<void> {
  const binding = await readBinding(database);
  expect(binding.status).toBe('pending');
  expect(binding.identityState).toBe('pending');
  expect(binding.currentDeploymentId).toBeNull();
  expect(binding.currentReleaseId).toBeNull();
  expect(binding.lifecycleRevision).toBe(1);
}

async function readBinding(database: DatabaseManager) {
  const row = await database
    .connection()
    .query.selectFrom('enterpriseDeploymentBindings')
    .selectAll()
    .where('bindingId', '=', 'bind-1')
    .executeTakeFirstOrThrow();
  return {
    status: text(row.status),
    identityState: text(row.identityState),
    currentDeploymentId: textOrNull(row.currentDeploymentId),
    currentReleaseId: textOrNull(row.currentReleaseId),
    lifecycleRevision: toInt(row.lifecycleRevision),
  };
}
