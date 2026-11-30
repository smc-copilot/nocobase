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
  batchSize?: number,
) {
  return {
    script,
    worker: new DeploymentWorker({
      database,
      executor: buildExecutor(database, script),
      now: () => now,
      ...(batchSize === undefined ? {} : { batchSize }),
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

/**
 * STAB-05. Future rows that sort first must not fill a small batch and hide
 * one due operation. A 10k-row backlog under CI load is BLOCKED in this workspace.
 */
test('a due operation is claimed ahead of earlier future rows', async ({
  database,
}) => {
  const futureCount = 8;
  for (let index = 0; index < futureCount; index += 1) {
    await seedExecution(database, {
      operationId: `future-${index}`,
      nextAttemptAt: new Date(now.getTime() + 60_000),
      createdAt: new Date(now.getTime() - (futureCount - index) * 1_000),
    });
  }
  await seedExecution(database, {
    operationId: 'due-1',
    nextAttemptAt: now,
    createdAt: now,
  });
  const run = worker(database, scriptedReleases(), 1);
  expect(await run.worker.tick()).toBe(1);
  expect(run.script.calls.deploy).toEqual([
    expect.objectContaining({ idempotencyKey: 'due-1' }),
  ]);
  const states = await database
    .connection()
    .query.selectFrom('enterpriseDeploymentOperations')
    .select(['operationId', 'state'])
    .execute();
  expect(states.find((row) => row.operationId === 'due-1')?.state).toBe(
    'succeeded',
  );
  expect(
    states
      .filter((row) => row.operationId !== 'due-1')
      .every((row) => row.state === 'pending'),
  ).toBe(true);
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
