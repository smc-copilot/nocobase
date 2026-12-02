import type { Auth } from '@nocobase/app-plugin-authentication/server';
import { authenticationToken } from '@nocobase/app-plugin-authentication/server';
import type { Authorization } from '@nocobase/app-plugin-authorization';
import { authorizationToken } from '@nocobase/app-plugin-authorization';
import type { AppPluginApplication } from '@nocobase/app-server/plugins';
import {
  findApiDocumentSchemaProblems,
  findUndeclaredApiRoutes,
} from '@nocobase/app-server/router';
import { ServiceContainer } from '@nocobase/service-provider';
import { Hono } from 'hono';
import { describe, expect, it, vi } from 'vitest';

import { apiRoutes } from '../../server/routes/index.js';
import type { EnterpriseIdentityClientService } from '../../server/services/enterprise-identity-client.js';
import { enterpriseIdentityClientServiceToken } from '../../server/tokens.js';
import { IDENTITY_CLIENT_RECONCILE_SETTINGS } from '../../shared/access.js';

describe('@nocobase/app-plugin-enterprise-identity-client routes', () => {
  it('starts sign-in without a session and documents every route', async () => {
    const { router, startLogin } = await createRouter({
      authenticated: false,
      allowed: false,
    });
    const response = await router.request('/identityClient/login');
    expect(response.status).toBe(302);
    expect(response.headers.get('location')).toBe(
      'https://idp.example/authorize',
    );
    expect(startLogin).toHaveBeenCalledOnce();
    expect(findUndeclaredApiRoutes(router as never)).toEqual([]);
    expect(findApiDocumentSchemaProblems(router as never)).toEqual([]);
  });

  it('keeps me, logout, events, and reconcile behind authentication', async () => {
    const { router, logout } = await createRouter({
      authenticated: false,
      allowed: true,
    });
    expect((await router.request('/identityClient/me')).status).toBe(401);
    expect(
      (await router.request('/identityClient/logout', { method: 'POST' }))
        .status,
    ).toBe(401);
    expect(
      (
        await router.request('/identityClient/events', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            eventId: 'evt-1',
            eventType: 'person.disabled',
          }),
        })
      ).status,
    ).toBe(401);
    expect(
      (await router.request('/identityClient/reconcile', { method: 'POST' }))
        .status,
    ).toBe(401);
    expect(logout).not.toHaveBeenCalled();
  });

  it('returns the current binding and revokes only that user session', async () => {
    const { router, logout } = await createRouter({
      authenticated: true,
      allowed: false,
    });
    const me = await router.request('/identityClient/me');
    expect(me.status).toBe(200);
    expect(await me.json()).toMatchObject({ data: { personId: 'person-1' } });
    const health = await router.request('/identityClient/health');
    expect(health.status).toBe(200);
    expect(await health.json()).toEqual({
      data: { configured: true, hubReachable: true, bindings: 1 },
    });
    const loggedOut = await router.request('/identityClient/logout', {
      method: 'POST',
    });
    expect(loggedOut.status).toBe(200);
    expect(logout).toHaveBeenCalledWith('user-1');
  });

  it('allows reconcile for an administrator or a manage grant and denies everyone else', async () => {
    const denied = await createRouter({
      authenticated: true,
      allowed: false,
    });
    expect(
      (
        await denied.router.request('/identityClient/reconcile', {
          method: 'POST',
        })
      ).status,
    ).toBe(403);
    expect(denied.reconcile).not.toHaveBeenCalled();

    const admin = await createRouter({
      authenticated: true,
      allowed: false,
      unrestricted: true,
    });
    expect(
      (
        await admin.router.request('/identityClient/reconcile', {
          method: 'POST',
        })
      ).status,
    ).toBe(200);

    const manager = await createRouter({
      authenticated: true,
      allowed: true,
    });
    const response = await manager.router.request('/identityClient/reconcile', {
      method: 'POST',
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      data: { checked: 1, active: 1, revoked: 0 },
    });
    expect(manager.can).toHaveBeenCalledWith({
      resource: { type: 'settings', id: IDENTITY_CLIENT_RECONCILE_SETTINGS },
      action: 'manage',
    });
  });
});

async function createRouter(options: {
  readonly authenticated: boolean;
  readonly allowed: boolean;
  readonly unrestricted?: boolean;
}) {
  const container = new ServiceContainer();
  const can = vi.fn(async () => options.allowed);
  container.instance(authenticationToken, {
    required:
      () =>
      async (
        context: {
          json: (body: unknown, status: number) => Response;
          set: (key: 'auth', value: unknown) => void;
        },
        next: () => Promise<void>,
      ) => {
        if (!options.authenticated) {
          return context.json({ error: 'Authentication required.' }, 401);
        }
        context.set('auth', { user: { id: 'user-1' }, session: {} });
        await next();
      },
    optional:
      () =>
      async (
        context: {
          set: (key: 'auth', value: unknown) => void;
        },
        next: () => Promise<void>,
      ) => {
        if (options.authenticated) {
          context.set('auth', { user: { id: 'user-1' }, session: {} });
        }
        await next();
      },
  } as unknown as Auth);
  container.instance(authorizationToken, {
    middleware:
      () =>
      async (
        context: {
          set: (key: 'authz', value: unknown) => void;
        },
        next: () => Promise<void>,
      ) => {
        context.set('authz', {
          can,
          snapshot: async () => ({
            unrestricted: options.unrestricted === true,
            permissions: [],
          }),
        });
        await next();
      },
  } as unknown as Authorization);
  const startLogin = vi.fn(async () => ({
    authorizationUrl: 'https://idp.example/authorize',
  }));
  const logout = vi.fn(async () => undefined);
  const reconcile = vi.fn(async () => ({
    checked: 1,
    active: 1,
    revoked: 0,
  }));
  container.instance(enterpriseIdentityClientServiceToken, {
    startLogin,
    completeLogin: vi.fn(),
    logout,
    me: async () => ({
      bindingId: 'binding-1',
      personId: 'person-1',
      localUserId: 'user-1',
      appId: 'app-1',
      deploymentId: 'dep-1',
      status: 'active',
      personRevision: 3,
      membershipRevision: 4,
      sourceRevision: null,
      lastSyncedAt: null,
    }),
    health: async () => ({
      configured: true,
      hubReachable: true,
      bindings: 1,
    }),
    reconcile,
    ingestEvent: vi.fn(async () => ({ duplicate: false, processed: true })),
  } as unknown as EnterpriseIdentityClientService);
  const router = await apiRoutes.createRouter({
    appName: 'test',
    publicBasePath: '',
    paths: {} as never,
    config: { app: { name: 'test', publicBasePath: '' } },
    router: new Hono(),
    container,
  } as unknown as AppPluginApplication);
  return { router, startLogin, logout, reconcile, can };
}
