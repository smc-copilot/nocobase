import { fileURLToPath } from 'node:url';

import { createDatabaseTest } from '@nocobase/app-testing/server';
import { expect } from 'vitest';

import { HubSyncOutbox } from '../../server/services/outbox.js';
import type { RuntimeWritebackDraft } from '../../server/services/runtime-snapshot.js';
import {
  buildExecutor,
  now,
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

test('a restart leaves an in-progress release running', async ({
  database,
}) => {
  await seedExecution(database, {
    state: 'running',
    step: 'awaiting-release',
    refs: { releaseId: 'rel-2', releasesDeploymentId: 'dep-1' },
    leaseExpiresAt: new Date(now.getTime() - 1_000),
  });
  const script = scriptedReleases({ deployment: { status: 'deploying' } });
  const executor = buildExecutor(database, script);
  await executor.reconcileOutstanding();
  const view = await executor.execute('op-1');
  expect(view.state).toBe('running');
  expect(view.state).not.toBe('failed');
  expect(script.calls.deploy).toHaveLength(0);
});

test('AC-H07 reconciliation completes a release the host already finished', async ({
  database,
}) => {
  await seedExecution(database, {
    state: 'running',
    step: 'awaiting-release',
    refs: { releaseId: 'rel-2', releasesDeploymentId: 'dep-1' },
    leaseExpiresAt: new Date(now.getTime() - 1_000),
  });
  const script = scriptedReleases();
  const executor = buildExecutor(database, script);
  await executor.reconcileOutstanding();
  const view = await executor.execute('op-1');
  expect(view.state).toBe('succeeded');
  const queued = await database
    .connection()
    .query.selectFrom('enterpriseDeploymentHubSyncOutbox')
    .selectAll()
    .execute();
  expect(queued).toHaveLength(1);
  expect(queued[0]?.status).toBe('pending');
});

test('AC-H07 a pending outbox row is delivered by a new process', async ({
  database,
}) => {
  await seedExecution(database);
  let delivered = 0;
  const writer = {
    async writeRuntime() {
      delivered += 1;
    },
  };
  const first = new HubSyncOutbox({ database, now: () => now });
  await first.enqueue(database.connection(), draft());
  const second = new HubSyncOutbox({ database, now: () => now, writer });
  const result = await second.deliverDue();
  expect(result.delivered).toBe(1);
  expect(delivered).toBe(1);
});

function draft(): RuntimeWritebackDraft {
  return {
    appId: 'meeting',
    bindingId: 'bind-1',
    hubDeploymentId: 'hub-deploy-1',
    operationId: 'op-1',
    operationRevision: 1,
    operationType: 'deploy',
    operationOutcome: 'succeeded',
    runtimeStatus: 'running',
    releaseId: 'rel-2',
    releasesDeploymentId: 'dep-1',
    hostId: 'host',
    version: null,
    artifactDigest: null,
    observedAt: now.toISOString(),
    applyCurrentRelease: true,
    errorCode: null,
    errorMessage: null,
    eventType: 'runtime.success',
  };
}
