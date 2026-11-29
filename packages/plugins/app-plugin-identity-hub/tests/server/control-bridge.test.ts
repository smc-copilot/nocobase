import type { Auth } from '@nocobase/app-plugin-authentication';
import { authenticationToken } from '@nocobase/app-plugin-authentication';
import type { Authorization } from '@nocobase/app-plugin-authorization';
import { authorizationToken } from '@nocobase/app-plugin-authorization';
import type { AppPluginApplication } from '@nocobase/app-server/plugins';
import { ServiceContainer } from '@nocobase/service-provider';
import { Hono } from 'hono';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { apiRoutes } from '../../server/routes/index.js';
import type { AppRegistryService } from '../../server/services/apps.js';
import { appRegistryServiceToken } from '../../server/tokens.js';

const KEY = 'bridge-test-key';

describe('Identity Hub ControlBridge', () => {
  afterEach(() => {
    delete process.env.IDENTITY_HUB_CONTROL_BRIDGE_KEY;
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
});

async function createRouter() {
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
  const router = await apiRoutes.createRouter({
    appName: 'test',
    publicBasePath: '',
    paths: {} as never,
    config: { app: { name: 'test', publicBasePath: '' } },
    router: new Hono(),
    container,
  } as AppPluginApplication);
  return { router, getApp };
}
