import { fileURLToPath } from 'node:url';

import type { DatabaseManager } from '@nocobase/db';
import { createDatabaseTest } from '@nocobase/app-testing/server';
import { expect } from 'vitest';

import { EnterpriseDeploymentService } from '../../server/services/enterprise-deployment.js';
import { unconfiguredHubRegistry } from '../../server/services/hub-registry.js';
import { unconfiguredReleasesPort } from '../../server/services/releases-adapter.js';
import { seedExecution } from '../helpers/execution-fixture.js';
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

function service(database: DatabaseManager) {
  return new EnterpriseDeploymentService({
    database,
    releases: unconfiguredReleasesPort(),
    hub: unconfiguredHubRegistry(),
  });
}

function refsOf(value: unknown): Record<string, unknown> {
  if (typeof value === 'string')
    return JSON.parse(value) as Record<string, unknown>;
  if (value && typeof value === 'object')
    return value as Record<string, unknown>;
  return {};
}

test('T06 retry of a safe failure inserts a new attempt and leaves the failed row', async ({
  database,
}) => {
  await seedExecution(database, {
    state: 'failed',
    step: 'release',
    attempt: 1,
    leasedBy: 'worker-old',
    leaseExpiresAt: new Date('2026-11-30T00:01:00.000Z'),
    refs: {
      releaseId: 'rel-2',
      type: 'deploy',
      sideEffectState: 'none',
      releasesDeploymentId: 'dep-old',
    },
  });
  const deployment = service(database);
  const created = await deployment.retryOperation(
    { actorId: 'publisher-1' },
    'op-1',
    { expectedRevision: 1, reason: 'host never changed' },
    'retry-1',
  );
  expect(created.operationId).not.toBe('op-1');
  expect(created.state).toBe('pending');
  expect(created.step).toBe('retryQueued');
  expect(created.attempt).toBe(2);
  expect(created.externalRefs.previousAttemptId).toBe('op-1');
  expect(created.externalRefs.attemptNo).toBe(2);
  expect(created.externalRefs.retryReason).toBe('host never changed');
  expect(created.externalRefs.releaseId).toBe('rel-2');
  expect(created.externalRefs.releasesDeploymentId).toBeUndefined();
  expect(created.error).toBeNull();

  const replay = await deployment.retryOperation(
    { actorId: 'publisher-1' },
    'op-1',
    { expectedRevision: 1, reason: 'host never changed' },
    'retry-1',
  );
  expect(replay.operationId).toBe(created.operationId);

  const rows = await database
    .connection()
    .query.selectFrom('enterpriseDeploymentOperations')
    .selectAll()
    .execute();
  expect(rows).toHaveLength(2);
  const failed = rows.find((row) => row.operationId === 'op-1');
  const next = rows.find((row) => row.operationId === created.operationId);
  expect(failed?.state).toBe('failed');
  expect(failed?.attempt).toBe(1);
  expect(failed?.leasedBy).toBe('worker-old');
  expect(refsOf(failed?.externalRefs).releasesDeploymentId).toBe('dep-old');
  expect(next?.state).toBe('pending');
  expect(next?.idempotencyKey).toBe('retry-1');
  expect(next?.leasedBy).toBeNull();
  expect(next?.leaseExpiresAt).toBeNull();
  expect(Number(next?.leaseGeneration ?? 0)).toBe(0);
});

test('T06 retry rejects needsReview, succeeded, running, and an unsafe failure', async ({
  database,
}) => {
  const deployment = service(database);
  await seedExecution(database, {
    state: 'needsReview',
    step: 'needs-review',
    operationId: 'op-review',
  });
  await expect(
    deployment.retryOperation(
      { actorId: 'publisher-1' },
      'op-review',
      { expectedRevision: 1, reason: 'guess' },
      'retry-review',
    ),
  ).rejects.toMatchObject({ reason: 'OPERATION_NOT_RETRYABLE' });

  await seedExecution(database, {
    state: 'succeeded',
    step: 'confirmed',
    operationId: 'op-ok',
  });
  await expect(
    deployment.retryOperation(
      { actorId: 'publisher-1' },
      'op-ok',
      { expectedRevision: 1, reason: 'again' },
      'retry-ok',
    ),
  ).rejects.toMatchObject({ reason: 'OPERATION_NOT_RETRYABLE' });

  await seedExecution(database, {
    state: 'running',
    step: 'calling-releases',
    operationId: 'op-run',
  });
  await expect(
    deployment.retryOperation(
      { actorId: 'publisher-1' },
      'op-run',
      { expectedRevision: 1, reason: 'again' },
      'retry-run',
    ),
  ).rejects.toMatchObject({ reason: 'OPERATION_NOT_RETRYABLE' });

  await seedExecution(database, {
    state: 'failed',
    step: 'release',
    operationId: 'op-unsafe',
    refs: {
      releaseId: 'rel-2',
      type: 'deploy',
      sideEffectState: 'unknown',
    },
  });
  await expect(
    deployment.retryOperation(
      { actorId: 'publisher-1' },
      'op-unsafe',
      { expectedRevision: 1, reason: 'again' },
      'retry-unsafe',
    ),
  ).rejects.toMatchObject({ reason: 'RETRY_NOT_SAFE' });

  const rows = await database
    .connection()
    .query.selectFrom('enterpriseDeploymentOperations')
    .select(['operationId', 'state'])
    .execute();
  expect(rows).toHaveLength(4);
  expect(rows.map((row) => row.state).sort()).toEqual([
    'failed',
    'needsReview',
    'running',
    'succeeded',
  ]);
});

test('T06 reconcile queues a needsReview read-back and does not insert an attempt', async ({
  database,
}) => {
  await seedExecution(database, {
    state: 'needsReview',
    step: 'needs-review',
    refs: {
      releaseId: 'rel-2',
      type: 'deploy',
      releasesDeploymentId: 'dep-1',
      sideEffectState: 'unknown',
    },
  });
  const deployment = service(database);
  const queued = await deployment.reconcileOperation(
    { actorId: 'publisher-1' },
    'op-1',
    { reason: 'read the host' },
    'reconcile-1',
  );
  expect(queued.operationId).toBe('op-1');
  expect(queued.state).toBe('needsReview');
  expect(queued.step).toBe('reconcileQueued');
  expect(queued.attempt).toBe(1);
  expect(queued.externalRefs.releasesDeploymentId).toBe('dep-1');

  const rows = await database
    .connection()
    .query.selectFrom('enterpriseDeploymentOperations')
    .selectAll()
    .execute();
  expect(rows).toHaveLength(1);
  expect(rows[0]?.state).toBe('needsReview');
  expect(rows[0]?.leasedBy).toBeNull();
});

test('T06 reconcile without an execution id returns RESULT_UNKNOWN', async ({
  database,
}) => {
  await seedExecution(database, {
    state: 'needsReview',
    step: 'needs-review',
    refs: { releaseId: 'rel-2', type: 'deploy', sideEffectState: 'unknown' },
  });
  const deployment = service(database);
  await expect(
    deployment.reconcileOperation(
      { actorId: 'publisher-1' },
      'op-1',
      { reason: 'no id to read' },
      'reconcile-unknown',
    ),
  ).rejects.toMatchObject({ reason: 'RESULT_UNKNOWN' });
  const row = await database
    .connection()
    .query.selectFrom('enterpriseDeploymentOperations')
    .select(['state', 'step'])
    .where('operationId', '=', 'op-1')
    .executeTakeFirst();
  expect(row?.state).toBe('needsReview');
  expect(row?.step).toBe('needs-review');
});
