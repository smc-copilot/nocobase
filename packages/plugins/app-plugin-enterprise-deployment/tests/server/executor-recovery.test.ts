import { fileURLToPath } from 'node:url';

import { createDatabaseTest } from '@nocobase/app-testing/server';
import { expect } from 'vitest';

import { signalFromReleasesEvent } from '../../server/services/executor.js';
import { DeploymentWorker } from '../../server/services/worker.js';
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

test('AC-E10 a restarted worker reconciles a deployment it already started', async ({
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
  const worker = new DeploymentWorker({
    database,
    executor,
    now: () => now,
  });
  expect(await worker.tick()).toBe(1);
  expect(script.calls.deploy).toHaveLength(0);
  const view = await executor.execute('op-1');
  expect(view.state).toBe('succeeded');
});

test('a call that did not record a deployment id is safe to repeat', async ({
  database,
}) => {
  await seedExecution(database, {
    state: 'running',
    step: 'calling-releases',
    refs: { releaseId: 'rel-2' },
    leaseExpiresAt: new Date(now.getTime() - 1_000),
    attempt: 1,
  });
  const script = scriptedReleases();
  const view = await buildExecutor(database, script).execute('op-1');
  expect(script.calls.deploy).toEqual([
    { userId: 'publisher-1', releaseId: 'rel-2', idempotencyKey: 'op-1' },
  ]);
  expect(view.state).toBe('succeeded');
  expect(view.attempt).toBe(2);
});

test('a deployment success event confirms the host runtime', async ({
  database,
}) => {
  await seedExecution(database, {
    state: 'running',
    step: 'awaiting-release',
    refs: { releaseId: 'rel-2', releasesDeploymentId: 'dep-1' },
  });
  const script = scriptedReleases();
  const executor = buildExecutor(database, script);
  const signal = signalFromReleasesEvent({
    type: 'deployment.succeeded',
    app: { id: 'meeting-prod' },
    deployment: { id: 'dep-1' },
  });
  expect(signal?.kind).toBe('succeeded');
  await executor.applySignal(signal!);
  const view = await executor.execute('op-1');
  expect(view.state).toBe('succeeded');
  expect(script.calls.deploy).toHaveLength(0);
});
