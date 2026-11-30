import { fileURLToPath } from 'node:url';

import { createDatabaseTest } from '@nocobase/app-testing/server';
import { expect } from 'vitest';

import { EnterpriseDeploymentService } from '../../server/services/enterprise-deployment.js';
import { unconfiguredHubRegistry } from '../../server/services/hub-registry.js';
import { unconfiguredReleasesPort } from '../../server/services/releases-adapter.js';
import {
  buildExecutor,
  hub,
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

test('AC-E01 a first deploy calls Releases as the user and succeeds', async ({
  database,
}) => {
  await seedExecution(database);
  const script = scriptedReleases();
  const view = await buildExecutor(database, script).execute('op-1');
  expect(view.state).toBe('succeeded');
  expect(script.calls.deploy).toEqual([
    { userId: 'publisher-1', releaseId: 'rel-2', idempotencyKey: 'op-1' },
  ]);
  expect(view.externalRefs.releasesDeploymentId).toBe('dep-1');
  expect(view.externalRefs.decisionId).toBe('decision-1');
});

test('AC-E02 an upgrade deploys the named release', async ({ database }) => {
  await seedExecution(database, {
    type: 'upgrade',
    refs: { releaseId: 'rel-3', type: 'upgrade' },
  });
  const script = scriptedReleases();
  const view = await buildExecutor(database, script).execute('op-1');
  expect(view.state).toBe('succeeded');
  expect(script.calls.deploy[0]?.releaseId).toBe('rel-3');
});

test('AC-E03 a failed deployment fails the operation', async ({ database }) => {
  await seedExecution(database);
  const script = scriptedReleases({
    deployment: { status: 'failed' },
  });
  const view = await buildExecutor(database, script).execute('op-1');
  expect(view.state).toBe('failed');
  expect(view.error?.reason).toBe('RELEASE_EXECUTION_FAILED');
  expect(script.calls.deploy).toHaveLength(1);
});

test('AC-E04 rollback calls Releases with the target deployment', async ({
  database,
}) => {
  await seedExecution(database, {
    type: 'rollback',
    refs: { deploymentId: 'dep-old', type: 'rollback' },
  });
  const script = scriptedReleases();
  const view = await buildExecutor(database, script).execute('op-1');
  expect(view.state).toBe('succeeded');
  expect(script.calls.rollback).toEqual([
    { userId: 'publisher-1', deploymentId: 'dep-old' },
  ]);
  expect(script.calls.deploy).toHaveLength(0);
});

test('AC-E05 stop waits until the runtime is stopped', async ({ database }) => {
  await seedExecution(database, {
    type: 'stop',
    refs: { releaseId: 'rel-2', type: 'stop' },
  });
  const script = scriptedReleases();
  const view = await buildExecutor(database, script).execute('op-1');
  expect(view.state).toBe('succeeded');
  expect(script.calls.stop).toEqual(['publisher-1']);
});

test('AC-E06 start confirms a running runtime', async ({ database }) => {
  await seedExecution(database, {
    type: 'start',
    refs: { releaseId: 'rel-2', type: 'start' },
  });
  const script = scriptedReleases();
  const view = await buildExecutor(database, script).execute('op-1');
  expect(view.state).toBe('succeeded');
  expect(script.calls.start).toEqual(['publisher-1']);
});

test('AC-E07 restart confirms the host is running', async ({ database }) => {
  await seedExecution(database, {
    type: 'restart',
    refs: { releaseId: 'rel-2', type: 'restart' },
  });
  const script = scriptedReleases();
  const view = await buildExecutor(database, script).execute('op-1');
  expect(view.state).toBe('succeeded');
  expect(script.calls.restart).toEqual(['publisher-1']);
});

test('a protected environment waits for approval and does not deploy', async ({
  database,
}) => {
  await seedExecution(database);
  const script = scriptedReleases({ protected: true });
  let evaluations = 0;
  const view = await buildExecutor(database, {
    port: script.port,
    hub: hub(() => {
      evaluations += 1;
      return 'approved';
    }),
  }).execute('op-1');
  expect(view.state).toBe('waitingApproval');
  expect(script.calls.requests).toBe(1);
  expect(script.calls.deploy).toHaveLength(0);
  expect(evaluations).toBe(0);
  expect(view.externalRefs.releasesRequestId).toBe('req-1');
});

test('an environment that requires approval waits without calling the host', async ({
  database,
}) => {
  await seedExecution(database);
  const script = scriptedReleases({ requiresApproval: true });
  const view = await buildExecutor(database, script).execute('op-1');
  expect(view.state).toBe('waitingApproval');
  expect(script.calls.deploy).toHaveLength(0);
  expect(script.calls.requests).toBe(1);
});

test('an unprotected deploy still evaluates admission before the host', async ({
  database,
}) => {
  await seedExecution(database);
  const script = scriptedReleases();
  let evaluations = 0;
  const view = await buildExecutor(database, {
    port: script.port,
    hub: hub((input) => {
      evaluations += 1;
      expect(input.attemptId).toBe('op-1');
      expect(input.operationId).toBe('op-1');
      return 'approved';
    }),
  }).execute('op-1');
  expect(view.state).toBe('succeeded');
  expect(evaluations).toBe(1);
  expect(script.calls.deploy).toHaveLength(1);
});

test('AC-E08 AC-E09 create is pending, replayed, and single-writer', async ({
  database,
}) => {
  await seedExecution(database, {
    operationId: 'seed-only',
    state: 'succeeded',
    step: 'confirmed',
  });
  const service = new EnterpriseDeploymentService({
    database,
    releases: unconfiguredReleasesPort(),
    hub: unconfiguredHubRegistry(),
  });
  await expect(
    service.createOperation(
      { actorId: 'publisher-1' },
      'bind-1',
      {
        type: 'disable',
        expectedRevision: 1,
        parameters: { reason: 'no', confirmed: true },
      },
      'unsupported',
    ),
  ).rejects.toMatchObject({ reason: 'OPERATION_TYPE_NOT_SUPPORTED' });
  const input = {
    type: 'deploy' as const,
    expectedRevision: 1,
    parameters: {
      releaseId: 'rel-9',
      checksum: 'sha256:abc',
      sourceCommit: 'abc',
    },
  };
  const first = await service.createOperation(
    { actorId: 'publisher-1' },
    'bind-1',
    input,
    'same-key',
  );
  const replay = await service.createOperation(
    { actorId: 'publisher-1' },
    'bind-1',
    input,
    'same-key',
  );
  expect(first.state).toBe('pending');
  expect(first.error).toBeNull();
  expect(replay.operationId).toBe(first.operationId);
  await expect(
    service.createOperation(
      { actorId: 'publisher-1' },
      'bind-1',
      { ...input, type: 'stop', parameters: { reason: 'stop' } },
      'other-key',
    ),
  ).rejects.toMatchObject({ reason: 'BINDING_OPERATION_ACTIVE' });
});

test('retry queues a failed operation again and increments attempt', async ({
  database,
}) => {
  await seedExecution(database, {
    state: 'failed',
    step: 'release',
    attempt: 1,
  });
  const service = new EnterpriseDeploymentService({
    database,
    releases: unconfiguredReleasesPort(),
    hub: unconfiguredHubRegistry(),
  });
  const retried = await service.retryOperation(
    { actorId: 'publisher-1' },
    'op-1',
    { expectedRevision: 1, reason: 'try again' },
    'retry-1',
  );
  expect(retried.state).toBe('pending');
  expect(retried.attempt).toBe(2);
  expect(retried.step).toBe('retryQueued');
});
