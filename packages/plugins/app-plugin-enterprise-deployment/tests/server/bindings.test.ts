import { fileURLToPath } from 'node:url';

import { createDatabaseTest } from '@nocobase/app-testing/server';
import type { DatabaseManager } from '@nocobase/db';
import { expect } from 'vitest';

import { EnterpriseDeploymentService } from '../../server/services/enterprise-deployment.js';
import { unconfiguredHubRegistry } from '../../server/services/hub-registry.js';
import type {
  HubDeploymentView,
  HubRegistryPort,
  ReleaseAppSnapshot,
  ReleasesPort,
} from '../../server/services/ports.js';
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

const actor = { actorId: 'user-1' };
const page = { page: 1, pageSize: 20 };

class MemoryReleases implements ReleasesPort {
  public readonly environments = new Map<
    string,
    { id: string; driver: string }
  >();
  public readonly apps = new Map<string, ReleaseAppSnapshot>();

  public async findEnvironment(environmentId: string) {
    return this.environments.get(environmentId) ?? null;
  }

  public async findReleaseApp(releaseAppId: string) {
    return this.apps.get(releaseAppId) ?? null;
  }

  public async allocateReleaseApp(input: {
    logicalAppId: string;
    environmentId: string;
    publicBaseUrl: string;
  }) {
    const id = `rel-${input.logicalAppId}-${input.environmentId}`;
    const app = {
      id,
      environmentId: input.environmentId,
      name: input.logicalAppId,
    };
    this.apps.set(id, app);
    return app;
  }
}

function activeDeployment(
  appId: string,
  patch: Partial<HubDeploymentView> = {},
): HubDeploymentView {
  return {
    deploymentId: `${appId}-test`,
    appId,
    environment: 'test',
    status: 'active',
    releaseEligible: true,
    allowedHosts: ['host'],
    allowedArtifactSources: ['registry.example/nocobase'],
    identityMode: 'enterprise',
    configProfile: 'default',
    ...patch,
  };
}

function createService(
  database: DatabaseManager,
  options: {
    hub?: HubRegistryPort;
    environmentMap?: Readonly<Record<string, string>>;
    hubRequired?: boolean;
    environments?: ReadonlyArray<{ id: string; driver: string }>;
  } = {},
) {
  const releases = new MemoryReleases();
  const environments = options.environments ?? [
    { id: 'env-test', driver: 'host' },
  ];
  for (const environment of environments) {
    releases.environments.set(environment.id, environment);
  }
  const hub: HubRegistryPort = options.hub ?? {
    configured: true,
    async readApp(appId) {
      if (appId === 'meeting' || appId === 'enterprise-portal') {
        return {
          appId,
          status: 'active',
          displayName: appId,
          releaseEligible: true,
        };
      }
      return null;
    },
    async readDeployment(deploymentId) {
      const appId = deploymentId.endsWith('-test')
        ? deploymentId.slice(0, -'-test'.length)
        : '';
      if (appId !== 'meeting' && appId !== 'enterprise-portal') return null;
      return activeDeployment(appId, { deploymentId });
    },
  };
  return {
    releases,
    service: new EnterpriseDeploymentService({
      database,
      releases,
      hub,
      environmentMap: options.environmentMap ?? { 'env-test': 'test' },
      hubRequired: options.hubRequired ?? false,
    }),
  };
}

async function bindingCount(database: DatabaseManager): Promise<number> {
  const rows = await database
    .connection()
    .query.selectFrom('enterpriseDeploymentBindings')
    .selectAll()
    .execute();
  return rows.length;
}

function bindingInput(
  appId: string,
  environmentId = 'env-test',
  identityMode: 'local' | 'enterprise' = 'enterprise',
) {
  return {
    appId,
    environmentId,
    identityMode,
    publicBaseUrl: `https://${appId}.example`,
    ...(identityMode === 'enterprise'
      ? { hubDeploymentId: `${appId}-test` }
      : {}),
  };
}

test('creates a binding with driver-derived hostScopeId and rejects a duplicate pair', async ({
  database,
}) => {
  const { service } = createService(database);
  const operation = await service.createBinding(
    actor,
    bindingInput('meeting'),
    'create-1',
  );
  const binding = await service.getBinding(operation.bindingId);
  expect(binding.hostScopeId).toBe('host');
  expect(binding.releaseAppId).toBe('rel-meeting-env-test');
  expect(binding.hubDeploymentId).toBe('meeting-test');
  expect(binding.hubEnvironment).toBe('test');
  expect(binding.hubPolicySnapshot).toMatchObject({
    deploymentId: 'meeting-test',
    appId: 'meeting',
    environment: 'test',
    allowedHosts: ['host'],
    hostScopeId: 'host',
  });
  expect(operation.externalRefs).toMatchObject({
    logicalAppValidation: 'hub',
    hubDeploymentId: 'meeting-test',
  });
  expect(operation.traceId).toBeTruthy();

  await expect(
    service.createBinding(
      actor,
      bindingInput('meeting', 'env-test', 'local'),
      'create-2',
    ),
  ).rejects.toMatchObject({ reason: 'BINDING_EXISTS' });
});

test('same idempotency key and payload returns the original operation', async ({
  database,
}) => {
  const { service } = createService(database);
  const first = await service.createBinding(
    actor,
    bindingInput('meeting'),
    'same-key',
  );
  const second = await service.createBinding(
    actor,
    bindingInput('meeting'),
    'same-key',
  );
  expect(second.operationId).toBe(first.operationId);
});

test('same idempotency key with a different payload conflicts', async ({
  database,
}) => {
  const { service } = createService(database);
  await service.createBinding(actor, bindingInput('meeting'), 'conflict-key');
  await expect(
    service.createBinding(
      actor,
      bindingInput('enterprise-portal'),
      'conflict-key',
    ),
  ).rejects.toMatchObject({ reason: 'IDEMPOTENCY_PAYLOAD_MISMATCH' });
});

test('adopt dryRun writes nothing and reports an environment mismatch', async ({
  database,
}) => {
  const { service, releases } = createService(database);
  const created = await service.createBinding(
    actor,
    bindingInput('meeting'),
    'adopt-setup',
  );
  releases.apps.set('rel-other', {
    id: 'rel-other',
    environmentId: 'env-other',
    name: 'other',
  });
  const before = await service.listOperations(created.bindingId, page);
  const bindingBefore = await service.getBinding(created.bindingId);
  const dryRun = await service.adopt(
    actor,
    created.bindingId,
    {
      releaseAppId: 'rel-other',
      expectedRevision: bindingBefore.lifecycleRevision,
      dryRun: true,
      confirmed: false,
    },
    'adopt-dry',
  );
  expect(dryRun).toMatchObject({ dryRun: true });
  if (!('dryRun' in dryRun)) throw new Error('expected dry run');
  expect(dryRun.conflicts.map((item) => item.code)).toContain(
    'RELEASE_APP_ENVIRONMENT_MISMATCH',
  );
  const after = await service.listOperations(created.bindingId, page);
  expect(after.total).toBe(before.total);
  const bindingAfter = await service.getBinding(created.bindingId);
  expect(bindingAfter.updatedAt).toBe(bindingBefore.updatedAt);
  expect(bindingAfter.releaseAppId).toBe(bindingBefore.releaseAppId);
});

test('confirmed adopt with a mismatch stays needsReview and unmanaged', async ({
  database,
}) => {
  const { service, releases } = createService(database);
  const created = await service.createBinding(
    actor,
    bindingInput('meeting'),
    'adopt-confirm-setup',
  );
  releases.apps.set('rel-other', {
    id: 'rel-other',
    environmentId: 'env-other',
    name: 'other',
  });
  const binding = await service.getBinding(created.bindingId);
  const operation = await service.adopt(
    actor,
    created.bindingId,
    {
      releaseAppId: 'rel-other',
      expectedRevision: binding.lifecycleRevision,
      dryRun: false,
      confirmed: true,
    },
    'adopt-confirm',
  );
  if ('dryRun' in operation) throw new Error('expected operation');
  expect(operation.state).toBe('needsReview');
  expect(operation.error?.reason).toBe('RELEASE_APP_ENVIRONMENT_MISMATCH');
  const stored = await service.getBinding(created.bindingId);
  expect(stored.releaseAppId).toBe('rel-meeting-env-test');
  expect(stored.identityState).toBe('pending');
});

test('CAS rejects a stale expectedRevision', async ({ database }) => {
  const { service } = createService(database);
  const created = await service.createBinding(
    actor,
    bindingInput('meeting'),
    'cas-setup',
  );
  await expect(
    service.createOperation(
      actor,
      created.bindingId,
      { type: 'start', expectedRevision: 99, parameters: {} },
      'cas-op',
    ),
  ).rejects.toMatchObject({ reason: 'REVISION_CONFLICT' });
});

test('a pending write blocks another write on the same binding', async ({
  database,
}) => {
  const { service } = createService(database);
  const created = await service.createBinding(
    actor,
    bindingInput('meeting'),
    'serial-setup',
  );
  const now = new Date();
  await database
    .connection()
    .query.insertInto('enterpriseDeploymentOperations')
    .values({
      operationId: 'pending-op',
      bindingId: created.bindingId,
      type: 'start',
      idempotencyKey: 'pending-key',
      payloadHash: 'a'.repeat(64),
      desiredRevision: 1,
      state: 'pending',
      step: null,
      attempt: 1,
      externalRefs: '{}',
      lastErrorReason: null,
      actorId: 'user-1',
      traceId: 'trace-pending',
      nextAttemptAt: null,
      createdAt: now,
      finishedAt: null,
    })
    .execute();
  await expect(
    service.createOperation(
      actor,
      created.bindingId,
      { type: 'stop', expectedRevision: 1, parameters: {} },
      'serial-op',
    ),
  ).rejects.toMatchObject({ reason: 'BINDING_OPERATION_ACTIVE' });
});

test('rejects a missing Hub deployment and writes nothing', async ({
  database,
}) => {
  const { service } = createService(database, {
    hub: {
      configured: true,
      async readApp(appId) {
        return {
          appId,
          status: 'active',
          displayName: appId,
          releaseEligible: true,
        };
      },
      async readDeployment() {
        return null;
      },
    },
  });
  await expect(
    service.createBinding(actor, bindingInput('meeting'), 'missing-deployment'),
  ).rejects.toMatchObject({ reason: 'HUB_DEPLOYMENT_NOT_FOUND' });
  expect(await bindingCount(database)).toBe(0);
});

test('rejects a Hub deployment that belongs to another application', async ({
  database,
}) => {
  const { service } = createService(database, {
    hub: {
      configured: true,
      async readApp(appId) {
        return {
          appId,
          status: 'active',
          displayName: appId,
          releaseEligible: true,
        };
      },
      async readDeployment() {
        return activeDeployment('other', { deploymentId: 'meeting-test' });
      },
    },
  });
  await expect(
    service.createBinding(actor, bindingInput('meeting'), 'app-mismatch'),
  ).rejects.toMatchObject({
    reason: 'HUB_DEPLOYMENT_APP_MISMATCH',
    metadata: { appId: 'meeting', deploymentAppId: 'other' },
  });
  expect(await bindingCount(database)).toBe(0);
});

test('rejects a Hub deployment that is not active', async ({ database }) => {
  const { service } = createService(database, {
    hub: {
      configured: true,
      async readApp(appId) {
        return {
          appId,
          status: 'active',
          displayName: appId,
          releaseEligible: true,
        };
      },
      async readDeployment() {
        return activeDeployment('meeting', { status: 'suspended' });
      },
    },
  });
  await expect(
    service.createBinding(actor, bindingInput('meeting'), 'deployment-paused'),
  ).rejects.toMatchObject({
    reason: 'HUB_DEPLOYMENT_NOT_ACTIVE',
    metadata: { status: 'suspended' },
  });
  expect(await bindingCount(database)).toBe(0);
});

test('rejects a deployment or application that is not release eligible', async ({
  database,
}) => {
  const deploymentEligible = { current: true };
  const appEligible = { current: true };
  const { service } = createService(database, {
    hub: {
      configured: true,
      async readApp(appId) {
        return {
          appId,
          status: 'active',
          displayName: appId,
          releaseEligible: appEligible.current,
        };
      },
      async readDeployment() {
        return activeDeployment('meeting', {
          releaseEligible: deploymentEligible.current,
        });
      },
    },
  });
  deploymentEligible.current = false;
  await expect(
    service.createBinding(
      actor,
      bindingInput('meeting'),
      'deployment-ineligible',
    ),
  ).rejects.toMatchObject({
    reason: 'HUB_RELEASE_NOT_ELIGIBLE',
    metadata: { hubDeploymentId: 'meeting-test' },
  });
  deploymentEligible.current = true;
  appEligible.current = false;
  await expect(
    service.createBinding(actor, bindingInput('meeting'), 'app-ineligible'),
  ).rejects.toMatchObject({
    reason: 'HUB_RELEASE_NOT_ELIGIBLE',
    metadata: { appId: 'meeting' },
  });
  expect(await bindingCount(database)).toBe(0);
});

test('rejects a host that is not in allowedHosts', async ({ database }) => {
  const { service } = createService(database, {
    hub: {
      configured: true,
      async readApp(appId) {
        return {
          appId,
          status: 'active',
          displayName: appId,
          releaseEligible: true,
        };
      },
      async readDeployment() {
        return activeDeployment('meeting', { allowedHosts: ['other-host'] });
      },
    },
  });
  await expect(
    service.createBinding(actor, bindingInput('meeting'), 'host-denied'),
  ).rejects.toMatchObject({
    reason: 'HOST_NOT_ALLOWED',
    metadata: { hostScopeId: 'host' },
  });
  expect(await bindingCount(database)).toBe(0);
});

test('rejects an environment mapping that is missing or different', async ({
  database,
}) => {
  const environment = { current: 'prod' };
  const { service } = createService(database, {
    environmentMap: { 'env-test': 'test' },
    hub: {
      configured: true,
      async readApp(appId) {
        return {
          appId,
          status: 'active',
          displayName: appId,
          releaseEligible: true,
        };
      },
      async readDeployment() {
        return activeDeployment('meeting', {
          environment: environment.current,
        });
      },
    },
  });
  await expect(
    service.createBinding(actor, bindingInput('meeting'), 'env-mismatch'),
  ).rejects.toMatchObject({
    reason: 'HUB_DEPLOYMENT_ENV_MISMATCH',
    metadata: { mappedEnvironment: 'test', hubEnvironment: 'prod' },
  });
  const unmapped = createService(database, {
    environmentMap: {},
    hub: {
      configured: true,
      async readApp(appId) {
        return {
          appId,
          status: 'active',
          displayName: appId,
          releaseEligible: true,
        };
      },
      async readDeployment() {
        return activeDeployment('meeting');
      },
    },
  }).service;
  await expect(
    unmapped.createBinding(actor, bindingInput('meeting'), 'env-unmapped'),
  ).rejects.toMatchObject({
    reason: 'HUB_DEPLOYMENT_ENV_MISMATCH',
    metadata: { mappedEnvironment: null },
  });
  expect(await bindingCount(database)).toBe(0);
});

test('rejects a Hub deployment with no artifact sources', async ({
  database,
}) => {
  const { service } = createService(database, {
    hub: {
      configured: true,
      async readApp(appId) {
        return {
          appId,
          status: 'active',
          displayName: appId,
          releaseEligible: true,
        };
      },
      async readDeployment() {
        return activeDeployment('meeting', { allowedArtifactSources: [] });
      },
    },
  });
  await expect(
    service.createBinding(actor, bindingInput('meeting'), 'no-sources'),
  ).rejects.toMatchObject({ reason: 'HUB_ARTIFACT_SOURCES_REQUIRED' });
  expect(await bindingCount(database)).toBe(0);
});

test('rejects enterprise mode without a deployment and local mode with one', async ({
  database,
}) => {
  const { service } = createService(database);
  await expect(
    service.createBinding(
      actor,
      {
        appId: 'meeting',
        environmentId: 'env-test',
        identityMode: 'enterprise',
        publicBaseUrl: 'https://meeting.example',
      },
      'enterprise-missing-id',
    ),
  ).rejects.toMatchObject({ reason: 'HUB_DEPLOYMENT_ID_REQUIRED' });
  await expect(
    service.createBinding(
      actor,
      {
        ...bindingInput('meeting', 'env-test', 'local'),
        hubDeploymentId: 'meeting-test',
      },
      'local-with-id',
    ),
  ).rejects.toMatchObject({ reason: 'HUB_DEPLOYMENT_NOT_ALLOWED' });
  expect(await bindingCount(database)).toBe(0);
});

test('fails closed when the Hub is unconfigured for enterprise mode or hubRequired', async ({
  database,
}) => {
  const open = createService(database, {
    hub: unconfiguredHubRegistry(),
  }).service;
  await expect(
    open.createBinding(
      actor,
      bindingInput('meeting'),
      'enterprise-unconfigured',
    ),
  ).rejects.toMatchObject({ reason: 'HUB_BRIDGE_NOT_CONFIGURED' });
  const local = await open.createBinding(
    actor,
    bindingInput('meeting', 'env-test', 'local'),
    'local-unconfigured',
  );
  expect(local.externalRefs).toMatchObject({
    logicalAppValidation: 'local-only',
  });
  const stored = await open.getBinding(local.bindingId);
  expect(stored.hubDeploymentId).toBeNull();
  expect(stored.hubPolicySnapshot).toBeNull();

  const closed = createService(database, {
    hub: unconfiguredHubRegistry(),
    hubRequired: true,
  }).service;
  await expect(
    closed.createBinding(
      actor,
      bindingInput('enterprise-portal', 'env-test', 'local'),
      'local-required',
    ),
  ).rejects.toMatchObject({ reason: 'HUB_BRIDGE_NOT_CONFIGURED' });
});

test('rejects a second binding of the same Hub deployment', async ({
  database,
}) => {
  const { service } = createService(database, {
    environments: [
      { id: 'env-a', driver: 'host' },
      { id: 'env-b', driver: 'host' },
    ],
    environmentMap: { 'env-a': 'test', 'env-b': 'test' },
  });
  await service.createBinding(
    actor,
    bindingInput('meeting', 'env-a'),
    'hub-once',
  );
  await expect(
    service.createBinding(actor, bindingInput('meeting', 'env-b'), 'hub-twice'),
  ).rejects.toMatchObject({ reason: 'HUB_DEPLOYMENT_ALREADY_BOUND' });
});

test('assigns publishers, filters the binding list, and soft-revokes', async ({
  database,
}) => {
  const { service } = createService(database);
  const first = await service.createBinding(
    actor,
    bindingInput('meeting'),
    'pub-a',
  );
  const second = await service.createBinding(
    actor,
    bindingInput('enterprise-portal'),
    'pub-b',
  );
  const granted = await service.grantPublisher(
    { actorId: 'admin-1' },
    first.bindingId,
    { userId: 'publisher-a', role: 'publisher' },
  );
  expect(granted.revokedAt).toBeNull();
  expect(granted.revision).toBe(1);
  const again = await service.grantPublisher(
    { actorId: 'admin-1' },
    first.bindingId,
    { userId: 'publisher-a', role: 'publisher' },
  );
  expect(again.assignmentId).toBe(granted.assignmentId);
  expect(again.revision).toBe(1);

  await service.grantPublisher({ actorId: 'admin-1' }, second.bindingId, {
    userId: 'publisher-b',
    role: 'publisher',
  });
  await service.grantPublisher({ actorId: 'admin-1' }, first.bindingId, {
    userId: 'observer-a',
    role: 'observer',
  });

  const visible = await service.listBindings({
    ...page,
    visibleBindingIds: [first.bindingId],
  });
  expect(visible.total).toBe(1);
  expect(visible.items.map((item) => item.bindingId)).toEqual([
    first.bindingId,
  ]);
  const none = await service.listBindings({
    ...page,
    visibleBindingIds: [],
  });
  expect(none.items).toEqual([]);
  expect(none.total).toBe(0);

  const revoked = await service.revokePublisher(first.bindingId, 'publisher-a');
  expect(revoked.revokedAt).not.toBeNull();
  expect(revoked.revision).toBe(2);
  const active = await service.listPublishers(first.bindingId);
  expect(active.map((item) => item.userId)).toEqual(['observer-a']);

  const restored = await service.grantPublisher(
    { actorId: 'admin-2' },
    first.bindingId,
    { userId: 'publisher-a', role: 'observer' },
  );
  expect(restored.assignmentId).toBe(granted.assignmentId);
  expect(restored.role).toBe('observer');
  expect(restored.revokedAt).toBeNull();
  expect(restored.revision).toBe(3);
  expect(restored.grantedBy).toBe('admin-2');

  await expect(
    service.revokePublisher(first.bindingId, 'missing-user'),
  ).rejects.toMatchObject({ reason: 'PUBLISHER_ASSIGNMENT_NOT_FOUND' });
});
