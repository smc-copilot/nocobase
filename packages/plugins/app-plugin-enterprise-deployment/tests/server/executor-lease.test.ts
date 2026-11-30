import { fileURLToPath } from 'node:url';

import { createDatabaseManager, type DatabaseManager } from '@nocobase/db';
import { createDatabaseTest } from '@nocobase/app-testing/server';
import { expect } from 'vitest';

import {
  buildExecutor,
  hub,
  now,
  scriptedReleases,
  seedExecution,
} from '../helpers/execution-fixture.js';
import '../helpers/clear-db-env.js';

/**
 * T04-01 dual OS processes and a real Host are BLOCKED in this workspace.
 * These tests use two database connections (separate pools on one Postgres
 * database). They do not start a second OS process and they do not call a
 * controllable Host, so they do not count as the Stabilization Gate.
 */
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

test('two connections cannot both acquire the same operation', async ({
  database,
  testDatabases,
}) => {
  await seedExecution(database);
  const second = createDatabaseManager({
    connections: { main: testDatabases.connectionConfig() },
  });
  await second.connect();
  try {
    const scriptA = scriptedReleases();
    const scriptB = scriptedReleases();
    const workerA = buildExecutor(database, {
      port: scriptA.port,
      workerId: 'worker-a',
    });
    const workerB = buildExecutor(second, {
      port: scriptB.port,
      workerId: 'worker-b',
    });
    await Promise.all([workerA.execute('op-1'), workerB.execute('op-1')]);
    expect(scriptA.calls.deploy.length + scriptB.calls.deploy.length).toBe(1);
    const row = await readOperation(database);
    expect(row?.state).toBe('succeeded');
    expect(Number(row?.leaseGeneration)).toBe(1);
  } finally {
    await second.destroy();
  }
});

test('a stale generation cannot persist success after another owner acquires', async ({
  database,
  testDatabases,
}) => {
  await seedExecution(database);
  const second = createDatabaseManager({
    connections: { main: testDatabases.connectionConfig() },
  });
  await second.connect();
  try {
    const scriptA = scriptedReleases();
    const scriptB = scriptedReleases();
    const deploy = scriptA.port.deploy;
    if (!deploy) throw new Error('Releases deploy is required.');
    const realDeploy = deploy.bind(scriptA.port);
    const workerB = buildExecutor(second, {
      port: scriptB.port,
      hub: hub(() => 'down'),
      workerId: 'worker-b',
      now: () => new Date(now.getTime() + 120_000),
    });
    let stolen = false;
    scriptA.port.deploy = async (input) => {
      if (!stolen) {
        stolen = true;
        await workerB.execute('op-1');
      }
      return realDeploy(input);
    };
    const view = await buildExecutor(database, {
      port: scriptA.port,
      workerId: 'worker-a',
    }).execute('op-1');
    expect(scriptA.calls.deploy).toHaveLength(1);
    expect(scriptB.calls.deploy).toHaveLength(0);
    expect(view.state).toBe('failed');
    const row = await readOperation(database);
    expect(row?.state).toBe('failed');
    expect(Number(row?.leaseGeneration)).toBe(2);
    const binding = await database
      .connection()
      .query.selectFrom('enterpriseDeploymentBindings')
      .select(['status'])
      .where('bindingId', '=', 'bind-1')
      .executeTakeFirst();
    expect(binding?.status).toBe('pending');
  } finally {
    await second.destroy();
  }
});

test('heartbeat extends the lease only for the current generation', async ({
  database,
}) => {
  await seedExecution(database, { state: 'running', step: 'leased' });
  const expiry = new Date(now.getTime() + 5_000);
  await database
    .connection()
    .query.updateTable('enterpriseDeploymentOperations')
    .set({
      leasedBy: 'worker-a:held',
      leaseExpiresAt: expiry,
      leaseGeneration: 2,
    })
    .where('operationId', '=', 'op-1')
    .execute();
  const executor = buildExecutor(database, {
    port: scriptedReleases().port,
    workerId: 'worker-a',
  });
  expect(
    await executor.heartbeat({
      operationId: 'op-1',
      leaseGeneration: 1,
      leasedBy: 'worker-a:held',
    }),
  ).toBe(false);
  const stale = await readOperation(database);
  expect(new Date(String(stale?.leaseExpiresAt)).toISOString()).toBe(
    expiry.toISOString(),
  );
  expect(
    await executor.heartbeat({
      operationId: 'op-1',
      leaseGeneration: 2,
      leasedBy: 'worker-a:held',
    }),
  ).toBe(true);
  const renewed = await readOperation(database);
  expect(new Date(String(renewed?.leaseExpiresAt)).toISOString()).toBe(
    new Date(now.getTime() + 60_000).toISOString(),
  );
});

async function readOperation(database: DatabaseManager) {
  return database
    .connection()
    .query.selectFrom('enterpriseDeploymentOperations')
    .selectAll()
    .where('operationId', '=', 'op-1')
    .executeTakeFirst();
}
