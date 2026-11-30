import { fileURLToPath } from 'node:url';

import { createDatabaseTest } from '@nocobase/app-testing/server';
import type { DatabaseManager } from '@nocobase/db';
import { expect } from 'vitest';

import { deploymentError } from '../../server/errors.js';
import { HubSyncOutbox } from '../../server/services/outbox.js';
import type { RuntimeWritebackDraft } from '../../server/services/runtime-snapshot.js';
import { now, seedExecution } from '../helpers/execution-fixture.js';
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

test('an enqueue rolls back with the caller transaction', async ({
  database,
}) => {
  await seedExecution(database);
  const outbox = new HubSyncOutbox({ database, now: () => now });
  await expect(
    database.transaction(async (connection) => {
      await outbox.enqueue(connection, draft());
      throw new Error('rollback');
    }),
  ).rejects.toThrow('rollback');
  expect(await rows(database)).toHaveLength(0);
});

test('the same payload is stored once', async ({ database }) => {
  await seedExecution(database);
  const outbox = new HubSyncOutbox({ database, now: () => now });
  const connection = database.connection();
  const first = await outbox.enqueue(connection, draft());
  const second = await outbox.enqueue(connection, {
    ...draft(),
    observedAt: '2026-11-30T01:00:00.000Z',
  });
  expect(second.outboxId).toBe(first.outboxId);
  expect(await rows(database)).toHaveLength(1);
  expect(JSON.stringify(first.payload)).not.toContain('super-secret');
});

test('AC-H03 a Hub outage leaves the row pending and AC-H04 retries it', async ({
  database,
}) => {
  await seedExecution(database);
  let clock = now.getTime();
  let down = true;
  const outbox = new HubSyncOutbox({
    database,
    now: () => new Date(clock),
    maxAttempts: 4,
    writer: {
      async writeRuntime() {
        if (down) {
          throw deploymentError(
            'UNAVAILABLE',
            'HUB_BRIDGE_UNAVAILABLE',
            'The Hub did not respond.',
          );
        }
      },
    },
  });
  await outbox.enqueue(database.connection(), draft());
  const first = await outbox.deliverDue();
  expect(first.delivered).toBe(0);
  const pending = (await rows(database))[0];
  expect(pending?.status).toBe('pending');
  expect(pending?.attempt).toBe(1);
  expect(pending?.lastError).toBe('HUB_BRIDGE_UNAVAILABLE');
  down = false;
  clock = new Date(String(pending?.nextAttemptAt)).getTime();
  const second = await outbox.deliverDue();
  expect(second.delivered).toBe(1);
  expect((await rows(database))[0]?.status).toBe('delivered');
});

test('repeated delivery failures become a dead letter that can be sent again', async ({
  database,
}) => {
  await seedExecution(database);
  let clock = now.getTime();
  let fail = true;
  const outbox = new HubSyncOutbox({
    database,
    now: () => new Date(clock),
    maxAttempts: 2,
    writer: {
      async writeRuntime() {
        if (fail) {
          throw deploymentError(
            'UNAVAILABLE',
            'HUB_BRIDGE_UNAVAILABLE',
            'The Hub did not respond.',
          );
        }
      },
    },
  });
  const queued = await outbox.enqueue(database.connection(), draft());
  await outbox.deliverDue();
  const pending = (await rows(database))[0];
  clock = new Date(String(pending?.nextAttemptAt)).getTime();
  await outbox.deliverDue();
  expect((await rows(database))[0]?.status).toBe('failed');
  fail = false;
  const delivered = await outbox.redeliver(queued.outboxId);
  expect(delivered.status).toBe('delivered');
});

test('a stale snapshot is not retried', async ({ database }) => {
  await seedExecution(database);
  const outbox = new HubSyncOutbox({
    database,
    now: () => now,
    writer: {
      async writeRuntime() {
        throw deploymentError(
          'ABORTED',
          'RUNTIME_EVENT_STALE',
          'The Hub already stored a newer snapshot.',
        );
      },
    },
  });
  await outbox.enqueue(database.connection(), draft());
  await outbox.deliverDue();
  const row = (await rows(database))[0];
  expect(row?.status).toBe('failed');
  expect(row?.lastError).toBe('RUNTIME_EVENT_STALE');
  expect(row?.nextAttemptAt).toBeNull();
});

/**
 * STAB-05. Future rows that sort first must not fill a small batch and hide
 * one due row. A 10k-row backlog under CI load is BLOCKED in this workspace.
 */
test('a due outbox row is claimed ahead of earlier future rows', async ({
  database,
}) => {
  await seedExecution(database);
  const seen: string[] = [];
  let clock = now.getTime();
  const outbox = new HubSyncOutbox({
    database,
    now: () => new Date(clock),
    writer: {
      async writeRuntime(payload) {
        seen.push(payload.eventType);
      },
    },
  });
  const futureCount = 8;
  for (let index = 0; index < futureCount; index += 1) {
    clock = now.getTime() - (futureCount - index) * 1_000;
    const queued = await outbox.enqueue(database.connection(), {
      ...draft(),
      eventType: `runtime.future-${index}`,
    });
    await database
      .connection()
      .query.updateTable('enterpriseDeploymentHubSyncOutbox')
      .set({ nextAttemptAt: new Date(now.getTime() + 60_000) })
      .where('outboxId', '=', queued.outboxId)
      .execute();
  }
  clock = now.getTime();
  const due = await outbox.enqueue(database.connection(), {
    ...draft(),
    eventType: 'runtime.due',
  });
  const result = await outbox.deliverDue(1);
  expect(result).toEqual({ attempted: 1, delivered: 1 });
  expect(seen).toEqual(['runtime.due']);
  const stored = await rows(database);
  expect(stored.find((row) => row.outboxId === due.outboxId)?.status).toBe(
    'delivered',
  );
  const futures = stored.filter((row) => row.outboxId !== due.outboxId);
  expect(futures).toHaveLength(futureCount);
  expect(
    futures.every((row) => row.status === 'pending' && row.attempt === 0),
  ).toBe(true);
});

test('a secret-like field is omitted from the stored payload', async ({
  database,
}) => {
  await seedExecution(database);
  const outbox = new HubSyncOutbox({ database, now: () => now });
  const stored = await outbox.enqueue(database.connection(), {
    ...draft(),
    errorMessage: 'bearer abcdefghijklmnopqrstuvwxyz012345 failed',
    bridgeKey: 'super-secret',
  } as RuntimeWritebackDraft & { bridgeKey: string });
  expect(JSON.stringify(stored.payload)).not.toContain('super-secret');
  expect(JSON.stringify(stored.payload)).not.toContain(
    'abcdefghijklmnopqrstuvwxyz012345',
  );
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

function rows(database: DatabaseManager) {
  return database
    .connection()
    .query.selectFrom('enterpriseDeploymentHubSyncOutbox')
    .selectAll()
    .execute();
}
