import type { Auth } from '@nocobase/app-plugin-authentication';
import { authenticationToken } from '@nocobase/app-plugin-authentication';
import type { Authorization } from '@nocobase/app-plugin-authorization';
import { authorizationToken } from '@nocobase/app-plugin-authorization';
import type { AppPluginApplication } from '@nocobase/app-server/plugins';
import { databaseManagerToken } from '@nocobase/db';
import { ServiceContainer } from '@nocobase/service-provider';
import { Hono } from 'hono';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  CONTROL_BRIDGE_SCOPE_DEPLOYMENT_WRITEBACK,
  controlBridgeKeysFromEnv,
  decideControlBridge,
} from '../../server/control-bridge.js';
import { hubError } from '../../server/errors.js';
import { apiRoutes } from '../../server/routes/index.js';
import type {
  AppRegistryService,
  DeploymentService,
} from '../../server/services/apps.js';
import type { IdentityAuditLog } from '../../server/services/audit.js';
import {
  appRegistryServiceToken,
  deploymentServiceToken,
  identityAuditLogToken,
} from '../../server/tokens.js';

const KEY = 'bridge-test-key';

describe('Identity Hub ControlBridge', () => {
  afterEach(() => {
    delete process.env.IDENTITY_HUB_CONTROL_BRIDGE_KEY;
    delete process.env.IDENTITY_HUB_CONTROL_BRIDGE_REGISTRY_READ_KEY;
    delete process.env.IDENTITY_HUB_CONTROL_BRIDGE_ADMISSION_EVALUATE_KEY;
    delete process.env.IDENTITY_HUB_CONTROL_BRIDGE_DEPLOYMENT_WRITEBACK_KEY;
  });

  it('denies a missing key, a wrong key, and a deployment key', async () => {
    process.env.IDENTITY_HUB_CONTROL_BRIDGE_KEY = KEY;
    const { router, getApp } = await createRouter();
    const missing = await router.request(
      '/identityHub/controlBridge/apps/meeting',
    );
    expect(missing.status).toBe(401);
    const wrong = await router.request(
      '/identityHub/controlBridge/apps/meeting',
      { headers: { 'x-identity-hub-control-bridge-key': 'nope' } },
    );
    expect(wrong.status).toBe(401);
    const deploymentKey = await router.request(
      '/identityHub/controlBridge/apps/meeting',
      { headers: { 'x-identity-hub-deployment-key': KEY } },
    );
    expect(deploymentKey.status).toBe(401);
    expect(getApp).not.toHaveBeenCalled();
  });

  it('denies a scope other than registry.read', async () => {
    process.env.IDENTITY_HUB_CONTROL_BRIDGE_KEY = KEY;
    const { router, getApp } = await createRouter();
    const response = await router.request(
      '/identityHub/controlBridge/apps/meeting',
      {
        headers: {
          'x-identity-hub-control-bridge-key': KEY,
          'x-identity-hub-control-bridge-scope': 'registry.write',
        },
      },
    );
    expect(response.status).toBe(403);
    expect(getApp).not.toHaveBeenCalled();
  });

  it('returns the app view without a session when the key matches', async () => {
    process.env.IDENTITY_HUB_CONTROL_BRIDGE_KEY = KEY;
    const { router, getApp } = await createRouter();
    const response = await router.request(
      '/identityHub/controlBridge/apps/meeting',
      { headers: { 'x-identity-hub-control-bridge-key': KEY } },
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as { data: { appId: string } };
    expect(body.data.appId).toBe('meeting');
    expect(getApp).toHaveBeenCalledWith('meeting');
  });

  it('returns one deployment for registry.read and audits the read', async () => {
    process.env.IDENTITY_HUB_CONTROL_BRIDGE_KEY = KEY;
    const append = vi.fn(async () => {
      throw new Error('audit down');
    });
    const { router, getDeployment } = await createRouter({ append });
    const missing = await router.request(
      '/identityHub/controlBridge/deployments/meeting-test',
    );
    expect(missing.status).toBe(401);
    expect(getDeployment).not.toHaveBeenCalled();
    const response = await router.request(
      '/identityHub/controlBridge/deployments/meeting-test',
      { headers: { 'x-identity-hub-control-bridge-key': KEY } },
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      data: {
        deploymentId: 'meeting-test',
        appId: 'meeting',
        environment: 'test',
        status: 'active',
        releaseEligible: true,
        allowedHosts: ['host-1'],
        allowedArtifactSources: ['registry.example/nocobase'],
      },
    });
    expect(getDeployment).toHaveBeenCalledWith('meeting-test');
    expect(append).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'controlBridge.registry.read',
        entityType: 'identityHubDeployment',
        entityId: 'meeting-test',
        appId: 'meeting',
      }),
      expect.anything(),
    );
  });

  it('does not let an admission or writeback key read the registry', async () => {
    process.env.IDENTITY_HUB_CONTROL_BRIDGE_REGISTRY_READ_KEY = 'read-key';
    process.env.IDENTITY_HUB_CONTROL_BRIDGE_ADMISSION_EVALUATE_KEY =
      'admission-key';
    process.env.IDENTITY_HUB_CONTROL_BRIDGE_DEPLOYMENT_WRITEBACK_KEY =
      'write-key';
    const { router, getApp } = await createRouter();
    const admission = await router.request(
      '/identityHub/controlBridge/apps/meeting',
      {
        headers: {
          'x-identity-hub-control-bridge-key': 'admission-key',
          'x-identity-hub-control-bridge-scope': 'registry.read',
        },
      },
    );
    expect(admission.status).toBe(403);
    const writeback = await router.request(
      '/identityHub/controlBridge/apps/meeting',
      { headers: { 'x-identity-hub-control-bridge-key': 'write-key' } },
    );
    expect(writeback.status).toBe(403);
    const read = await router.request(
      '/identityHub/controlBridge/apps/meeting',
      { headers: { 'x-identity-hub-control-bridge-key': 'read-key' } },
    );
    expect(read.status).toBe(200);
    expect(getApp).toHaveBeenCalledTimes(1);
  });

  it('binds deployment.writeback to its own key', () => {
    const keys = controlBridgeKeysFromEnv({
      IDENTITY_HUB_CONTROL_BRIDGE_KEY: 'legacy',
      IDENTITY_HUB_CONTROL_BRIDGE_DEPLOYMENT_WRITEBACK_KEY: 'write-key',
      IDENTITY_HUB_CONTROL_BRIDGE_ADMISSION_EVALUATE_KEY: 'admission-key',
    });
    expect(keys.registryRead).toBe('');
    expect(keys.legacyRegistryRead).toBe('legacy');
    expect(keys.admissionEvaluate).toBe('admission-key');
    expect(
      decideControlBridge({
        keys,
        presentedKey: 'write-key',
        presentedScope: undefined,
      }),
    ).toEqual({ ok: true, scope: CONTROL_BRIDGE_SCOPE_DEPLOYMENT_WRITEBACK });
    expect(
      decideControlBridge({
        keys,
        presentedKey: 'legacy',
        presentedScope: CONTROL_BRIDGE_SCOPE_DEPLOYMENT_WRITEBACK,
      }).ok,
    ).toBe(false);
    expect(
      decideControlBridge({
        keys,
        presentedKey: 'legacy',
        presentedScope: 'admission.evaluate',
      }).ok,
    ).toBe(false);
  });

  it('does not let the legacy key or a writeback key read as a wider scope', async () => {
    process.env.IDENTITY_HUB_CONTROL_BRIDGE_KEY = KEY;
    process.env.IDENTITY_HUB_CONTROL_BRIDGE_DEPLOYMENT_WRITEBACK_KEY =
      'writeback-key';
    const { router, getApp } = await createRouter();
    const widened = await router.request(
      '/identityHub/controlBridge/apps/meeting',
      {
        headers: {
          'x-identity-hub-control-bridge-key': KEY,
          'x-identity-hub-control-bridge-scope': 'admission.evaluate',
        },
      },
    );
    expect(widened.status).toBe(403);
    const writeback = await router.request(
      '/identityHub/controlBridge/apps/meeting',
      {
        headers: { 'x-identity-hub-control-bridge-key': 'writeback-key' },
      },
    );
    expect(writeback.status).toBe(403);
    expect(getApp).not.toHaveBeenCalled();
  });

  it('returns 404 when the deployment is missing', async () => {
    process.env.IDENTITY_HUB_CONTROL_BRIDGE_KEY = KEY;
    const { router, getDeployment } = await createRouter({
      missingDeployment: true,
    });
    const response = await router.request(
      '/identityHub/controlBridge/deployments/missing',
      { headers: { 'x-identity-hub-control-bridge-key': KEY } },
    );
    expect(response.status).toBe(404);
    expect(getDeployment).toHaveBeenCalledWith('missing');
  });
});

const deploymentView = {
  deploymentId: 'meeting-test',
  appId: 'meeting',
  environment: 'test',
  publicOrigin: 'https://meeting.example',
  oidcClientId: null,
  issuer: null,
  redirectUris: [],
  postLogoutRedirectUris: [],
  releaseId: null,
  currentReleaseId: null,
  releaseEligible: true,
  allowedHosts: ['host-1'],
  allowedArtifactSources: ['registry.example/nocobase'],
  identityMode: 'enterprise',
  configProfile: 'default',
  status: 'active',
  metadata: null,
  createdAt: '2026-11-29T00:00:00.000Z',
  updatedAt: '2026-11-29T00:00:00.000Z',
};

async function createRouter(options?: {
  append?: IdentityAuditLog['append'];
  missingDeployment?: boolean;
}) {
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
  const getApp = vi.fn(async () => ({
    appId: 'meeting',
    displayName: 'Meeting',
    packageName: '@nocobase/app-meeting',
    sourcePath: null,
    sourceVersion: null,
    sourceCommit: null,
    status: 'active',
    owner: null,
    metadata: null,
    createdAt: '2026-11-29T00:00:00.000Z',
    updatedAt: '2026-11-29T00:00:00.000Z',
  }));
  container.instance(appRegistryServiceToken, {
    get: getApp,
  } as unknown as AppRegistryService);
  const getDeployment = vi.fn(async (deploymentId: string) => {
    if (options?.missingDeployment) {
      throw hubError(
        'NOT_FOUND',
        'IDENTITY_HUB_DEPLOYMENT_NOT_FOUND',
        'The deployment was not found.',
      );
    }
    return { ...deploymentView, deploymentId };
  });
  container.instance(deploymentServiceToken, {
    get: getDeployment,
  } as unknown as DeploymentService);
  if (options?.append) {
    container.instance(identityAuditLogToken, {
      append: options.append,
    } as unknown as IdentityAuditLog);
    container.instance(databaseManagerToken, {
      connection: () => ({}),
    } as never);
  }
  const router = await apiRoutes.createRouter({
    appName: 'test',
    publicBasePath: '',
    paths: {} as never,
    config: { app: { name: 'test', publicBasePath: '' } },
    router: new Hono(),
    container,
  } as AppPluginApplication);
  return { router, getApp, getDeployment };
}
