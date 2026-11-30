import { fileURLToPath } from 'node:url';

import type { Auth } from '@nocobase/app-plugin-authentication';
import { authenticationToken } from '@nocobase/app-plugin-authentication';
import type { Authorization } from '@nocobase/app-plugin-authorization';
import { authorizationToken } from '@nocobase/app-plugin-authorization';
import type { AppPluginApplication } from '@nocobase/app-server/plugins';
import { createDatabaseTest } from '@nocobase/app-testing/server';
import type { DatabaseManager } from '@nocobase/db';
import { ServiceContainer } from '@nocobase/service-provider';
import { Hono } from 'hono';
import { describe, expect, it, vi } from 'vitest';

import { InMemoryOutboxPublisher } from '../../server/outbox.js';
import { HubRuntime } from '../../server/runtime.js';
import { apiRoutes } from '../../server/routes/index.js';
import type { RuntimeSnapshotInput } from '../../server/services/apps.js';
import { createIdentityHubServices } from '../../server/services/create.js';
import { deploymentServiceToken } from '../../server/tokens.js';
import { clearDatabaseEnv } from '../helpers/clear-db-env.js';

clearDatabaseEnv();

const test = createDatabaseTest({
  migrations: [
    {
      packageName: '@nocobase/app-plugin-identity-hub',
      directory: fileURLToPath(
        new URL('../../database/migrations', import.meta.url),
      ),
    },
  ],
});

const observedAt = '2026-11-30T00:00:00.000Z';

test('AC-H01 a healthy deploy sets runtime running and the current release', async ({
  database,
}) => {
  const services = hub(database);
  await deployment(services);
  const view = await services.deployments.updateRuntimeSnapshot(
    'meeting-prod',
    snapshot({
      operationOutcome: 'succeeded',
      runtimeStatus: 'running',
      releaseId: 'rel-2',
      applyCurrentRelease: true,
    }),
  );
  expect(view.runtime.status).toBe('running');
  expect(view.currentReleaseId).toBe('rel-2');
  expect(view.runtime.revision).toBe(1);
  expect(view.runtime.eventSequence).toBe(1);
});

test('AC-H02 a failed deploy keeps the previous current release', async ({
  database,
}) => {
  const services = hub(database);
  await deployment(services, { currentReleaseId: 'rel-1' });
  const view = await services.deployments.updateRuntimeSnapshot(
    'meeting-prod',
    snapshot({
      operationOutcome: 'failed',
      runtimeStatus: 'running',
      releaseId: 'rel-1',
      applyCurrentRelease: false,
    }),
  );
  expect(view.runtime.status).toBe('running');
  expect(view.currentReleaseId).toBe('rel-1');
});

test('AC-H08 a first failed deploy leaves currentReleaseId empty', async ({
  database,
}) => {
  const services = hub(database);
  await deployment(services);
  const before = await memberships(database);
  const view = await services.deployments.updateRuntimeSnapshot(
    'meeting-prod',
    snapshot({
      operationOutcome: 'failed',
      runtimeStatus: 'failed',
      releaseId: null,
      applyCurrentRelease: true,
    }),
  );
  expect(view.runtime.status).toBe('failed');
  expect(view.currentReleaseId).toBeNull();
  expect(await memberships(database)).toBe(before);
});

test('AC-H05 a late event does not replace a newer runtime', async ({
  database,
}) => {
  const services = hub(database);
  await deployment(services);
  await services.deployments.updateRuntimeSnapshot(
    'meeting-prod',
    snapshot({
      operationRevision: 2,
      eventSequence: 1,
      runtimeStatus: 'running',
      releaseId: 'rel-2',
      applyCurrentRelease: true,
      operationOutcome: 'succeeded',
    }),
  );
  await expect(
    services.deployments.updateRuntimeSnapshot(
      'meeting-prod',
      snapshot({
        operationRevision: 1,
        eventSequence: 4,
        runtimeStatus: 'failed',
        releaseId: null,
        applyCurrentRelease: false,
        operationOutcome: 'failed',
      }),
    ),
  ).rejects.toMatchObject({ reason: 'RUNTIME_EVENT_STALE' });
  const current = await services.deployments.get('meeting-prod');
  expect(current.runtime.status).toBe('running');
  expect(current.currentReleaseId).toBe('rel-2');
  expect(current.runtime.revision).toBe(2);
});

test('AC-H05 an earlier sequence at the same revision does not replace the runtime', async ({
  database,
}) => {
  const services = hub(database);
  await deployment(services);
  await services.deployments.updateRuntimeSnapshot(
    'meeting-prod',
    snapshot({
      operationRevision: 3,
      eventSequence: 2,
      runtimeStatus: 'running',
      releaseId: 'rel-2',
      applyCurrentRelease: true,
      operationOutcome: 'succeeded',
    }),
  );
  await expect(
    services.deployments.updateRuntimeSnapshot(
      'meeting-prod',
      snapshot({
        operationRevision: 3,
        eventSequence: 1,
        runtimeStatus: 'failed',
        releaseId: null,
        applyCurrentRelease: false,
        operationOutcome: 'failed',
      }),
    ),
  ).rejects.toMatchObject({ reason: 'RUNTIME_EVENT_STALE' });
  const current = await services.deployments.get('meeting-prod');
  expect(current.runtime.eventSequence).toBe(2);
  expect(current.runtime.status).toBe('running');
  expect(current.currentReleaseId).toBe('rel-2');
});

test('AC-H06 the same payload does not write a second audit event', async ({
  database,
}) => {
  const services = hub(database);
  await deployment(services);
  const body = snapshot({
    operationOutcome: 'succeeded',
    runtimeStatus: 'running',
    releaseId: 'rel-2',
    applyCurrentRelease: true,
  });
  await services.deployments.updateRuntimeSnapshot('meeting-prod', body);
  await services.deployments.updateRuntimeSnapshot('meeting-prod', body);
  const page = await services.audit.list({ pageSize: 100 });
  const writes = page.items.filter(
    (event) => event.action === 'controlBridge.runtime.writeback',
  );
  expect(writes).toHaveLength(1);
});

test('a snapshot for another application is rejected', async ({ database }) => {
  const services = hub(database);
  await deployment(services);
  await expect(
    services.deployments.updateRuntimeSnapshot(
      'meeting-prod',
      snapshot({ appId: 'portal' }),
    ),
  ).rejects.toMatchObject({
    reason: 'IDENTITY_HUB_DEPLOYMENT_APP_MISMATCH',
  });
});

describe('runtime writeback route', () => {
  it('accepts only the deployment.writeback credential', async () => {
    process.env.IDENTITY_HUB_CONTROL_BRIDGE_REGISTRY_READ_KEY = 'read-key';
    process.env.IDENTITY_HUB_CONTROL_BRIDGE_DEPLOYMENT_WRITEBACK_KEY =
      'write-key';
    const updateRuntimeSnapshot = vi.fn(async () => ({
      deploymentId: 'meeting-prod',
    }));
    const router = await routerWith(updateRuntimeSnapshot);
    const body = JSON.stringify(snapshot());
    const registry = await router.request(
      '/identityHub/controlBridge/deployments/meeting-prod/runtime',
      {
        method: 'PUT',
        headers: {
          'content-type': 'application/json',
          'x-identity-hub-control-bridge-key': 'read-key',
          cookie: 'session=browser',
        },
        body,
      },
    );
    expect(registry.status).toBe(403);
    expect(updateRuntimeSnapshot).not.toHaveBeenCalled();
    const missing = await router.request(
      '/identityHub/controlBridge/deployments/meeting-prod/runtime',
      {
        method: 'PUT',
        headers: {
          'content-type': 'application/json',
          cookie: 'session=browser',
        },
        body,
      },
    );
    expect(missing.status).toBe(401);
    const accepted = await router.request(
      '/identityHub/controlBridge/deployments/meeting-prod/runtime',
      {
        method: 'PUT',
        headers: {
          'content-type': 'application/json',
          'x-identity-hub-control-bridge-key': 'write-key',
        },
        body,
      },
    );
    expect(accepted.status).toBe(200);
    expect(updateRuntimeSnapshot).toHaveBeenCalledTimes(1);
    delete process.env.IDENTITY_HUB_CONTROL_BRIDGE_REGISTRY_READ_KEY;
    delete process.env.IDENTITY_HUB_CONTROL_BRIDGE_DEPLOYMENT_WRITEBACK_KEY;
  });
});

function hub(database: DatabaseManager) {
  return createIdentityHubServices(
    new HubRuntime(database, new InMemoryOutboxPublisher()),
  );
}

async function deployment(
  services: ReturnType<typeof hub>,
  options: { currentReleaseId?: string | null } = {},
) {
  await services.apps.register({ appId: 'meeting', displayName: 'Meeting' });
  await services.deployments.create({
    appId: 'meeting',
    environment: 'prod',
    currentReleaseId: options.currentReleaseId ?? null,
  });
}

function snapshot(
  overrides: Partial<RuntimeSnapshotInput> = {},
): RuntimeSnapshotInput {
  return {
    appId: 'meeting',
    bindingId: 'bind-1',
    operationId: 'op-1',
    operationRevision: 1,
    eventSequence: 1,
    runtimeStatus: 'running',
    releaseId: 'rel-2',
    releasesDeploymentId: 'dep-1',
    hostId: 'host',
    version: '1.0.0',
    observedAt,
    operationOutcome: 'succeeded',
    operationType: 'deploy',
    applyCurrentRelease: true,
    errorCode: null,
    errorMessage: null,
    ...overrides,
  };
}

async function memberships(database: DatabaseManager): Promise<number> {
  const row = await database
    .connection()
    .query.selectFrom('identityHubAppMemberships')
    .select(({ fn }) => [fn.countAll().as('total')])
    .executeTakeFirst();
  return Number((row as { total?: unknown } | undefined)?.total ?? 0);
}

async function routerWith(
  updateRuntimeSnapshot: (
    deploymentId: string,
    body: RuntimeSnapshotInput,
  ) => Promise<unknown>,
) {
  const container = new ServiceContainer();
  container.instance(authenticationToken, {
    required: () => async (context) =>
      context.json({ error: 'Authentication required.' }, 401),
  } as unknown as Auth);
  container.instance(authorizationToken, {
    middleware: () => async (_context, next) => {
      await next();
    },
  } as unknown as Authorization);
  container.instance(deploymentServiceToken, {
    updateRuntimeSnapshot,
  } as never);
  return apiRoutes.createRouter({
    appName: 'test',
    publicBasePath: '',
    paths: {} as never,
    config: { app: { name: 'test', publicBasePath: '' } },
    router: new Hono(),
    container,
  } as AppPluginApplication);
}
