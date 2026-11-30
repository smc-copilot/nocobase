import { fileURLToPath } from 'node:url';

import { createDatabaseTest } from '@nocobase/app-testing/server';
import type { DatabaseManager } from '@nocobase/db';
import { describe, expect, it } from 'vitest';

import type { ReconcileOperationInput } from '../../server/model.js';
import { ReconcileBodySchema } from '../../server/routes/schemas.js';
import { readJson, text, textOrNull } from '../../server/rows.js';
import { EnterpriseDeploymentService } from '../../server/services/enterprise-deployment.js';
import { HttpHubRegistry } from '../../server/services/hub-registry.js';
import { unconfiguredHubRegistry } from '../../server/services/hub-registry.js';
import { unconfiguredReleasesPort } from '../../server/services/releases-adapter.js';
import {
  authoritativeHostId,
  mapHostResult,
  observationSupportsSuccess,
} from '../../server/services/runtime-snapshot.js';
import type { RuntimeWritebackPayload } from '../../server/services/runtime-snapshot.js';
import {
  buildExecutor,
  OBSERVED_DIGEST,
  OBSERVED_HOST_ID,
  OBSERVED_VERSION,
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

describe('runtime mapping', () => {
  it('AC-H01 a healthy deploy asks the Hub to run the new release', () => {
    expect(
      mapHostResult({
        type: 'deploy',
        outcome: 'succeeded',
        reason: null,
        runtimeState: 'running',
        intendedReleaseId: 'rel-2',
        observedReleaseId: 'rel-2',
        previousReleaseId: null,
      }),
    ).toMatchObject({
      runtimeStatus: 'running',
      releaseId: 'rel-2',
      applyCurrentRelease: true,
      operationOutcome: 'succeeded',
      eventType: 'runtime.success',
    });
  });

  it('AC-H02 a failed deploy that leaves the old release running does not replace it', () => {
    expect(
      mapHostResult({
        type: 'deploy',
        outcome: 'failed',
        reason: 'RELEASE_EXECUTION_FAILED',
        runtimeState: 'running',
        intendedReleaseId: 'rel-2',
        observedReleaseId: 'rel-1',
        previousReleaseId: 'rel-1',
      }),
    ).toMatchObject({
      runtimeStatus: 'running',
      releaseId: 'rel-1',
      applyCurrentRelease: false,
      operationOutcome: 'failed',
    });
  });

  it('AC-H08 a first deploy that fails reports runtime failed and no release', () => {
    expect(
      mapHostResult({
        type: 'deploy',
        outcome: 'failed',
        reason: 'RELEASE_EXECUTION_FAILED',
        runtimeState: 'failed',
        intendedReleaseId: 'rel-2',
        observedReleaseId: null,
        previousReleaseId: null,
      }),
    ).toMatchObject({
      runtimeStatus: 'failed',
      releaseId: null,
      applyCurrentRelease: false,
    });
  });

  it('T07 a missing host id cannot confirm a release change', () => {
    expect(authoritativeHostId(null)).toBeNull();
    expect(authoritativeHostId({ hostId: '  ' })).toBeNull();
    expect(authoritativeHostId({ hostId: OBSERVED_HOST_ID })).toBe(
      OBSERVED_HOST_ID,
    );
    expect(
      observationSupportsSuccess(
        'deploy',
        {
          hostId: null,
          version: OBSERVED_VERSION,
          releaseId: 'rel-2',
          artifactDigest: OBSERVED_DIGEST,
        },
        'rel-2',
      ),
    ).toBe(false);
    expect(
      observationSupportsSuccess(
        'deploy',
        {
          hostId: OBSERVED_HOST_ID,
          version: OBSERVED_VERSION,
          releaseId: 'rel-2',
          artifactDigest: OBSERVED_DIGEST,
        },
        'rel-2',
      ),
    ).toBe(true);
  });

  it('a stop and an unknown host do not move the current release', () => {
    expect(
      mapHostResult({
        type: 'stop',
        outcome: 'succeeded',
        reason: null,
        runtimeState: 'stopped',
        intendedReleaseId: 'rel-2',
        observedReleaseId: 'rel-2',
        previousReleaseId: 'rel-2',
      }).applyCurrentRelease,
    ).toBe(false);
    expect(
      mapHostResult({
        type: 'deploy',
        outcome: 'needsReview',
        reason: 'HOST_RESULT_UNKNOWN',
        runtimeState: 'unknown',
        intendedReleaseId: 'rel-2',
        observedReleaseId: null,
        previousReleaseId: 'rel-1',
      }),
    ).toMatchObject({
      runtimeStatus: 'unknown',
      applyCurrentRelease: false,
      eventType: 'runtime.unknown',
    });
  });
});

describe('Hub writeback client', () => {
  const payload = writeback();

  it('puts the snapshot with the writeback key and not the registry key', async () => {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    const hub = new HttpHubRegistry({
      baseUrl: 'http://hub.test',
      key: 'registry-key',
      writebackKey: 'writeback-key',
      fetch: async (url, init) => {
        calls.push({ url: String(url), init: init ?? {} });
        return new Response(JSON.stringify({ data: {} }), { status: 200 });
      },
    });
    await hub.writeRuntime(payload, 'trace-hwb');
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe(
      'http://hub.test/api/identityHub/controlBridge/deployments/hub-deploy-1/runtime',
    );
    expect(calls[0]?.init.method).toBe('PUT');
    const headers = new Headers(calls[0]?.init.headers);
    expect(headers.get('x-identity-hub-control-bridge-key')).toBe(
      'writeback-key',
    );
    expect(headers.get('x-identity-hub-control-bridge-scope')).toBe(
      'deployment.writeback',
    );
    const body = JSON.parse(String(calls[0]?.init.body)) as {
      bridgeKey?: string;
    };
    expect(body.bridgeKey).toBeUndefined();
  });

  it('does not call the Hub when the writeback key is missing', async () => {
    const fetchImpl = async () => new Response(null, { status: 200 });
    const hub = new HttpHubRegistry({
      baseUrl: 'http://hub.test',
      key: 'registry-key',
      fetch: fetchImpl,
    });
    await expect(hub.writeRuntime(payload, 'trace-hwb')).rejects.toMatchObject({
      reason: 'HUB_BRIDGE_NOT_CONFIGURED',
    });
  });

  it('reports a stale snapshot without treating it as a transport failure', async () => {
    const hub = new HttpHubRegistry({
      baseUrl: 'http://hub.test',
      key: 'registry-key',
      writebackKey: 'writeback-key',
      fetch: async () =>
        new Response(
          JSON.stringify({ error: { reason: 'RUNTIME_EVENT_STALE' } }),
          { status: 409 },
        ),
    });
    await expect(hub.writeRuntime(payload, 'trace-hwb')).rejects.toMatchObject({
      reason: 'RUNTIME_EVENT_STALE',
    });
  });
});

test('AC-H01 a successful deploy enqueues a running snapshot', async ({
  database,
}) => {
  await seedExecution(database);
  const script = scriptedReleases();
  const view = await buildExecutor(database, script).execute('op-1');
  expect(view.state).toBe('succeeded');
  const [row] = await outbox(database);
  expect(row?.status).toBe('pending');
  const payload = readJson<RuntimeWritebackPayload>(row?.payload, writeback());
  expect(payload).toMatchObject({
    runtimeStatus: 'running',
    applyCurrentRelease: true,
    operationOutcome: 'succeeded',
    releaseId: 'rel-2',
    hostId: OBSERVED_HOST_ID,
    version: OBSERVED_VERSION,
    artifactDigest: OBSERVED_DIGEST,
    eventSequence: 1,
  });
  expect(payload.hostId).not.toBe('host');
  expect(JSON.stringify(payload)).not.toMatch(/secret|bridgeKey|apiKey/iu);
});

test('AC-H02 a failed deploy keeps a running snapshot when the old release is up', async ({
  database,
}) => {
  await seedExecution(database, {
    refs: { releaseId: 'rel-2', previousReleaseId: 'rel-1', type: 'deploy' },
  });
  const script = scriptedReleases({
    deployment: { status: 'failed' },
    runtime: { state: 'running', available: true, releaseId: 'rel-1' },
  });
  const view = await buildExecutor(database, script).execute('op-1');
  expect(view.state).toBe('failed');
  const [row] = await outbox(database);
  expect(
    readJson<RuntimeWritebackPayload>(row?.payload, writeback()),
  ).toMatchObject({
    runtimeStatus: 'running',
    applyCurrentRelease: false,
    operationOutcome: 'failed',
    releaseId: 'rel-1',
  });
});

test('AC-H08 a first failed deploy enqueues runtime failed', async ({
  database,
}) => {
  await seedExecution(database);
  const script = scriptedReleases({
    deployment: { status: 'failed' },
    runtime: { state: 'failed', available: false },
  });
  const view = await buildExecutor(database, script).execute('op-1');
  expect(view.state).toBe('failed');
  const [row] = await outbox(database);
  expect(
    readJson<RuntimeWritebackPayload>(row?.payload, writeback()),
  ).toMatchObject({
    runtimeStatus: 'failed',
    applyCurrentRelease: false,
    releaseId: null,
  });
});

// BLOCKED: T07 real Host dual-artifact. This workspace has no Docker Host,
// so two distinguishable artifacts cannot be installed and compared with
// Control's stored host id, version, digest, and release. The cases below
// use a scripted Releases port. They are not that evidence.

test('T07 a missing host id is not stored as hostScopeId and does not activate', async ({
  database,
}) => {
  await seedExecution(database);
  const script = scriptedReleases({
    runtime: {
      state: 'running',
      available: true,
      hostId: null,
      version: OBSERVED_VERSION,
      releaseId: 'rel-2',
      artifactDigest: OBSERVED_DIGEST,
    },
  });
  const view = await buildExecutor(database, script).execute('op-1');
  expect(view.state).toBe('needsReview');
  expect(view.error?.reason).toBe('HOST_RESULT_UNKNOWN');
  expect(script.calls.deploy).toHaveLength(1);
  const binding = await bindingRow(database);
  expect(binding.status).toBe('pending');
  expect(binding.currentReleaseId).toBeNull();
  expect(binding.currentDeploymentId).toBeNull();
  const [row] = await outbox(database);
  const payload = readJson<RuntimeWritebackPayload>(row?.payload, writeback());
  expect(payload.hostId).toBeNull();
  expect(payload.operationOutcome).toBe('needsReview');
  expect(payload.applyCurrentRelease).toBe(false);
  expect(payload.version).toBe(OBSERVED_VERSION);
  expect(payload.releaseId).toBe('rel-2');
  expect(payload.artifactDigest).toBe(OBSERVED_DIGEST);
  expect(JSON.stringify(payload)).not.toContain('"hostId":"host"');
});

test('T07 a restart scan leaves needsReview unknown and does not redeploy', async ({
  database,
}) => {
  await seedExecution(database, {
    state: 'needsReview',
    step: 'needs-review',
    refs: {
      releaseId: 'rel-2',
      type: 'deploy',
      sideEffectState: 'unknown',
    },
    nextAttemptAt: new Date('2026-11-29T00:00:00.000Z'),
  });
  const script = scriptedReleases();
  const executor = buildExecutor(database, script);
  expect(await executor.reconcileOutstanding()).toBe(0);
  const view = await executor.execute('op-1');
  expect(script.calls.deploy).toHaveLength(0);
  expect(script.calls.rollback).toHaveLength(0);
  expect(script.calls.start).toHaveLength(0);
  expect(view.state).toBe('needsReview');
  const binding = await bindingRow(database);
  expect(binding.status).toBe('pending');
  expect(binding.currentReleaseId).toBeNull();
});

test('T07 read-back of an incomplete host does not activate or redeploy', async ({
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
  const script = scriptedReleases({
    runtime: {
      state: 'running',
      available: true,
      hostId: null,
      version: OBSERVED_VERSION,
      releaseId: 'rel-2',
      artifactDigest: OBSERVED_DIGEST,
    },
  });
  const executor = buildExecutor(database, script);
  await executor.reconcileOutstanding();
  expect(script.calls.deploy).toHaveLength(0);
  const view = await executor.execute('op-1');
  expect(view.state).toBe('needsReview');
  expect(script.calls.deploy).toHaveLength(0);
  const binding = await bindingRow(database);
  expect(binding.status).toBe('pending');
  const [row] = await outbox(database);
  const payload = readJson<RuntimeWritebackPayload>(row?.payload, writeback());
  expect(payload.hostId).toBeNull();
  expect(payload.operationOutcome).not.toBe('succeeded');
});

test('T07 read-back stores the observed host and does not deploy again', async ({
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
  const script = scriptedReleases();
  const view = await buildExecutor(database, script).execute('op-1');
  expect(script.calls.deploy).toHaveLength(0);
  expect(view.state).toBe('succeeded');
  const binding = await bindingRow(database);
  expect(binding.status).toBe('active');
  expect(binding.currentReleaseId).toBe('rel-2');
  const [row] = await outbox(database);
  const payload = readJson<RuntimeWritebackPayload>(row?.payload, writeback());
  expect(payload.hostId).toBe(OBSERVED_HOST_ID);
  expect(payload.hostId).not.toBe('host');
  expect(payload.version).toBe(OBSERVED_VERSION);
  expect(payload.artifactDigest).toBe(OBSERVED_DIGEST);
  expect(payload.releaseId).toBe('rel-2');
});

test('T07 reconcile rejects a body that asks for succeeded', async ({
  database,
}) => {
  expect(
    ReconcileBodySchema.safeParse({ reason: 'check', status: 'succeeded' })
      .success,
  ).toBe(false);
  expect(
    ReconcileBodySchema.safeParse({
      reason: 'check',
      operationOutcome: 'succeeded',
    }).success,
  ).toBe(false);
  expect(
    ReconcileBodySchema.safeParse({ reason: 'check', hostId: 'host' }).success,
  ).toBe(false);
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
  const deployment = new EnterpriseDeploymentService({
    database,
    releases: unconfiguredReleasesPort(),
    hub: unconfiguredHubRegistry(),
  });
  await expect(
    deployment.reconcileOperation(
      { actorId: 'publisher-1' },
      'op-1',
      { reason: 'check', status: 'succeeded' } as ReconcileOperationInput,
      'reconcile-desired',
    ),
  ).rejects.toMatchObject({ reason: 'RECONCILE_DESIRED_OUTCOME' });
  const row = await database
    .connection()
    .query.selectFrom('enterpriseDeploymentOperations')
    .select(['state', 'step'])
    .where('operationId', '=', 'op-1')
    .executeTakeFirst();
  expect(row?.state).toBe('needsReview');
  expect(row?.step).toBe('needs-review');
});

function writeback(): RuntimeWritebackPayload {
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
    hostId: OBSERVED_HOST_ID,
    version: '1.0.0',
    artifactDigest: OBSERVED_DIGEST,
    observedAt: '2026-11-30T00:00:00.000Z',
    applyCurrentRelease: true,
    errorCode: null,
    errorMessage: null,
    eventType: 'runtime.success',
    eventSequence: 1,
  };
}

async function bindingRow(database: DatabaseManager) {
  const row = await database
    .connection()
    .query.selectFrom('enterpriseDeploymentBindings')
    .select(['status', 'currentReleaseId', 'currentDeploymentId'])
    .where('bindingId', '=', 'bind-1')
    .executeTakeFirstOrThrow();
  return {
    status: text(row.status),
    currentReleaseId: textOrNull(row.currentReleaseId),
    currentDeploymentId: textOrNull(row.currentDeploymentId),
  };
}

function outbox(database: DatabaseManager) {
  return database
    .connection()
    .query.selectFrom('enterpriseDeploymentHubSyncOutbox')
    .selectAll()
    .execute();
}
