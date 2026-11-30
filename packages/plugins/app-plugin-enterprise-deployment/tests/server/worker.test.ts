import { fileURLToPath } from 'node:url';

import { createDatabaseTest } from '@nocobase/app-testing/server';
import { expect } from 'vitest';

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

function worker(
  database: Parameters<typeof buildExecutor>[0],
  script = scriptedReleases(),
) {
  return {
    script,
    worker: new DeploymentWorker({
      database,
      executor: buildExecutor(database, script),
      now: () => now,
    }),
  };
}

test('a due pending operation is executed', async ({ database }) => {
  await seedExecution(database);
  const run = worker(database);
  expect(await run.worker.tick()).toBe(1);
  expect(run.script.calls.deploy).toHaveLength(1);
});

test('a future nextAttemptAt is left alone', async ({ database }) => {
  await seedExecution(database, {
    nextAttemptAt: new Date(now.getTime() + 60_000),
  });
  const run = worker(database);
  expect(await run.worker.tick()).toBe(0);
  expect(run.script.calls.deploy).toHaveLength(0);
});

test('an unexpired lease is left to its owner', async ({ database }) => {
  await seedExecution(database, {
    state: 'running',
    step: 'calling-releases',
    leasedBy: 'other-worker:1',
    leaseExpiresAt: new Date(now.getTime() + 60_000),
  });
  const run = worker(database);
  expect(await run.worker.tick()).toBe(0);
  expect(run.script.calls.deploy).toHaveLength(0);
});
