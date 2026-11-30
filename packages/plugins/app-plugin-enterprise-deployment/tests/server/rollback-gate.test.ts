import { fileURLToPath } from 'node:url';

import { createDatabaseTest } from '@nocobase/app-testing/server';
import type { DatabaseManager } from '@nocobase/db';
import { expect, test as unit } from 'vitest';

import {
  evaluateRollbackGate,
  migrationCompatibilityFromManifest,
  type RollbackGateFacts,
  type RollbackSourceFacts,
} from '../../server/services/rollback-gate.js';
import type { ReleaseDeploymentSnapshot } from '../../server/services/ports.js';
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

function source(
  overrides: Partial<RollbackSourceFacts> = {},
): RollbackSourceFacts {
  return {
    id: 'dep-old',
    appId: 'meeting-prod',
    status: 'succeeded',
    artifactDigest: 'sha256:abc',
    recheckedDigest: 'abc',
    migrationCompatibility: 'compatible',
    ...overrides,
  };
}

function facts(overrides: Partial<RollbackGateFacts> = {}): RollbackGateFacts {
  return {
    bindingStatus: 'active',
    releaseAppId: 'meeting-prod',
    rollbackToDeploymentId: 'dep-old',
    source: source(),
    fromDeploymentId: 'dep-now',
    concurrentOperationId: null,
    ...overrides,
  };
}

unit('a succeeded same-app source with a re-checked digest is allowed', () => {
  expect(evaluateRollbackGate(facts())).toEqual({
    ok: true,
    rollbackToDeploymentId: 'dep-old',
    fromDeploymentId: 'dep-now',
  });
});

unit('a rollback without a historical deployment id is rejected', () => {
  expect(
    evaluateRollbackGate(facts({ rollbackToDeploymentId: '  ' })),
  ).toMatchObject({ ok: false, reason: 'ROLLBACK_TARGET_REQUIRED' });
});

unit('a source that did not succeed is rejected', () => {
  const decision = evaluateRollbackGate(
    facts({ source: source({ status: 'failed' }) }),
  );
  expect(decision).toEqual({
    ok: false,
    reason: 'ROLLBACK_SOURCE_NOT_SUCCEEDED',
  });
});

unit('a source from another release application is rejected', () => {
  expect(
    evaluateRollbackGate(facts({ source: source({ appId: 'other-app' }) })),
  ).toMatchObject({ ok: false, reason: 'ROLLBACK_SOURCE_APP_MISMATCH' });
});

unit('a missing or different artifact digest is rejected', () => {
  expect(
    evaluateRollbackGate(facts({ source: source({ artifactDigest: null }) })),
  ).toMatchObject({ ok: false, reason: 'ROLLBACK_ARTIFACT_UNAVAILABLE' });
  expect(
    evaluateRollbackGate(
      facts({ source: source({ recheckedDigest: 'sha256:other' }) }),
    ),
  ).toMatchObject({ ok: false, reason: 'ROLLBACK_ARTIFACT_UNAVAILABLE' });
});

unit('an undeclared or incompatible migration is rejected', () => {
  expect(migrationCompatibilityFromManifest(null)).toBe('unknown');
  expect(
    migrationCompatibilityFromManifest({
      migrationPlan: { risk: 'low', backup: 'snap', rollback: 'rel-1' },
    }),
  ).toBe('compatible');
  expect(
    migrationCompatibilityFromManifest({
      migrationCompatibility: 'incompatible',
      migrationPlan: { risk: 'low', backup: 'snap', rollback: 'rel-1' },
    }),
  ).toBe('incompatible');
  expect(
    evaluateRollbackGate(
      facts({ source: source({ migrationCompatibility: 'unknown' }) }),
    ),
  ).toMatchObject({ ok: false, reason: 'ROLLBACK_MIGRATION_UNDECLARED' });
  expect(
    evaluateRollbackGate(
      facts({ source: source({ migrationCompatibility: 'incompatible' }) }),
    ),
  ).toMatchObject({ ok: false, reason: 'ROLLBACK_MIGRATION_INCOMPATIBLE' });
});

unit('another active write on the binding blocks the rollback', () => {
  expect(
    evaluateRollbackGate(facts({ concurrentOperationId: 'op-other' })),
  ).toMatchObject({ ok: false, reason: 'BINDING_OPERATION_ACTIVE' });
});

unit('a pending binding cannot roll back', () => {
  expect(
    evaluateRollbackGate(facts({ bindingStatus: 'pending' })),
  ).toMatchObject({ ok: false, reason: 'BINDING_NOT_ACTIVE' });
});

function deployment(
  overrides: Partial<ReleaseDeploymentSnapshot> = {},
): ReleaseDeploymentSnapshot {
  return {
    id: 'dep-old',
    appId: 'meeting-prod',
    releaseId: 'rel-1',
    status: 'succeeded',
    requestId: null,
    error: null,
    artifactDigest: 'sha256:abc',
    ...overrides,
  };
}

async function seedRollback(
  database: DatabaseManager,
  options: {
    readonly bindingStatus?: string;
    readonly currentDeploymentId?: string | null;
    readonly refs?: Record<string, unknown>;
  } = {},
): Promise<void> {
  await seedExecution(database, {
    type: 'rollback',
    bindingStatus: options.bindingStatus,
    currentDeploymentId:
      options.currentDeploymentId === undefined
        ? 'dep-now'
        : options.currentDeploymentId,
    refs: options.refs ?? {
      type: 'rollback',
      rollbackToDeploymentId: 'dep-old',
    },
  });
}

test('T03 rollback records the source and the current deployment', async ({
  database,
}) => {
  await seedRollback(database);
  const historical = Object.freeze(deployment());
  const script = scriptedReleases({ source: historical });
  const view = await buildExecutor(database, script).execute('op-1');
  expect(view.state).toBe('succeeded');
  expect(view.externalRefs.rollbackToDeploymentId).toBe('dep-old');
  expect(view.externalRefs.fromDeploymentId).toBe('dep-now');
  expect(script.calls.rollback).toEqual([
    { userId: 'publisher-1', deploymentId: 'dep-old' },
  ]);
  expect(script.calls.deploy).toHaveLength(0);
  expect(historical.status).toBe('succeeded');
  expect(historical.id).toBe('dep-old');
  expect(script.calls.lastSource).toBe(historical);
  const binding = await database
    .connection()
    .query.selectFrom('enterpriseDeploymentBindings')
    .select(['currentDeploymentId'])
    .where('bindingId', '=', 'bind-1')
    .executeTakeFirst();
  expect(binding?.currentDeploymentId).toBe('dep-now');
});

test('T03 uses the Releases current deployment when the binding has no pointer', async ({
  database,
}) => {
  await seedRollback(database, { currentDeploymentId: null });
  const script = scriptedReleases({
    source: deployment(),
    currentDeploymentId: 'dep-live',
  });
  const view = await buildExecutor(database, script).execute('op-1');
  expect(view.state).toBe('succeeded');
  expect(view.externalRefs.fromDeploymentId).toBe('dep-live');
  expect(view.externalRefs.rollbackToDeploymentId).toBe('dep-old');
});

test('T03 a source that did not succeed is not rolled back', async ({
  database,
}) => {
  await seedRollback(database);
  const historical = deployment({ status: 'failed', error: 'boom' });
  const script = scriptedReleases({ source: historical });
  const view = await buildExecutor(database, script).execute('op-1');
  expect(view.state).toBe('failed');
  expect(view.error?.reason).toBe('ROLLBACK_SOURCE_NOT_SUCCEEDED');
  expect(script.calls.rollback).toHaveLength(0);
  expect(script.calls.requests).toBe(0);
  expect(historical.status).toBe('failed');
});

test('T03 a source from another app is not rolled back', async ({
  database,
}) => {
  await seedRollback(database);
  const script = scriptedReleases({
    source: deployment({ appId: 'other-app' }),
  });
  const view = await buildExecutor(database, script).execute('op-1');
  expect(view.state).toBe('failed');
  expect(view.error?.reason).toBe('ROLLBACK_SOURCE_APP_MISMATCH');
  expect(script.calls.rollback).toHaveLength(0);
});

test('T03 a pending binding is not rolled back', async ({ database }) => {
  await seedRollback(database, {
    bindingStatus: 'pending',
    currentDeploymentId: null,
  });
  const script = scriptedReleases({ source: deployment() });
  const view = await buildExecutor(database, script).execute('op-1');
  expect(view.state).toBe('failed');
  expect(view.error?.reason).toBe('BINDING_NOT_ACTIVE');
  expect(script.calls.rollback).toHaveLength(0);
  expect(script.calls.lastSource).toBeNull();
});

test('T03 a source with no re-checkable digest is not rolled back', async ({
  database,
}) => {
  await seedRollback(database);
  const script = scriptedReleases({
    source: deployment({ artifactDigest: null }),
  });
  const view = await buildExecutor(database, script).execute('op-1');
  expect(view.state).toBe('failed');
  expect(view.error?.reason).toBe('ROLLBACK_ARTIFACT_UNAVAILABLE');
  expect(script.calls.rollback).toHaveLength(0);
});

test('T03 another active write blocks the rollback', async ({ database }) => {
  await seedRollback(database);
  await seedExecution(database, {
    operationId: 'op-other',
    type: 'upgrade',
    state: 'pending',
    refs: { releaseId: 'rel-9', type: 'upgrade' },
  });
  const script = scriptedReleases({ source: deployment() });
  const view = await buildExecutor(database, script).execute('op-1');
  expect(view.state).toBe('failed');
  expect(view.error?.reason).toBe('BINDING_OPERATION_ACTIVE');
  expect(script.calls.rollback).toHaveLength(0);
});
