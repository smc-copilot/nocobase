import type { Auth } from '@nocobase/app-plugin-authentication';
import { authenticationToken } from '@nocobase/app-plugin-authentication';
import type { Authorization } from '@nocobase/app-plugin-authorization';
import { authorizationToken } from '@nocobase/app-plugin-authorization';
import type { AppPluginApplication } from '@nocobase/app-server/plugins';
import {
  findApiDocumentSchemaProblems,
  findUndeclaredApiRoutes,
  generateApiDocument,
} from '@nocobase/app-server/router';
import { ServiceContainer } from '@nocobase/service-provider';
import { Hono } from 'hono';
import { describe, expect, it, vi } from 'vitest';

import { apiRoutes } from '../../server/routes/index.js';
import type { EnterpriseDeploymentService } from '../../server/services/enterprise-deployment.js';
import {
  enterpriseDeploymentAccessToken,
  enterpriseDeploymentServiceToken,
  type EnterpriseDeploymentAccess,
} from '../../server/tokens.js';

describe('enterprise deployment routes', () => {
  it('rejects an anonymous caller and a caller without access', async () => {
    const anonymous = await createRouter({
      authenticated: false,
      allowed: true,
    });
    expect(
      (await anonymous.request('/enterpriseDeployment/bindings')).status,
    ).toBe(401);

    const denied = await createRouter({ authenticated: true, allowed: false });
    const response = await denied.request('/enterpriseDeployment/bindings', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'idempotency-key': 'k1',
      },
      body: JSON.stringify({
        appId: 'meeting',
        environmentId: 'env-test',
        identityMode: 'local',
        publicBaseUrl: 'https://meeting.example',
      }),
    });
    expect(response.status).toBe(403);
    expect(denied.service).not.toHaveBeenCalled();
  });

  it('rejects unknown body fields', async () => {
    const router = await createRouter({ authenticated: true, allowed: true });
    const response = await router.request('/enterpriseDeployment/bindings', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'idempotency-key': 'k1',
      },
      body: JSON.stringify({
        appId: 'meeting',
        environmentId: 'env-test',
        identityMode: 'local',
        publicBaseUrl: 'https://meeting.example',
        hostScopeId: 'client-scope',
      }),
    });
    expect(response.status).toBe(400);
    expect(router.service).not.toHaveBeenCalled();
  });

  it('passes the resolved binding into allows and filters the list', async () => {
    const allows = vi.fn(async () => true);
    const visibleBindingIds = vi.fn(async () => ['bind-1']);
    const listBindings = vi.fn(async () => ({
      items: [],
      total: 0,
      page: 1,
      pageSize: 20,
    }));
    const router = await createRouter({
      authenticated: true,
      allowed: true,
      allows,
      visibleBindingIds,
      listBindings,
    });

    const listed = await router.request('/enterpriseDeployment/bindings');
    expect(listed.status).toBe(200);
    expect(allows).toHaveBeenCalledWith({
      userId: 'user-1',
      action: 'view',
    });
    expect(visibleBindingIds).toHaveBeenCalledWith('user-1');
    expect(listBindings).toHaveBeenCalledWith(
      expect.objectContaining({ visibleBindingIds: ['bind-1'] }),
    );

    const operated = await router.request(
      '/enterpriseDeployment/bindings/bind-9/operations',
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'idempotency-key': 'op-1',
        },
        body: JSON.stringify({
          type: 'stop',
          expectedRevision: 1,
          parameters: { reason: 'hold' },
        }),
      },
    );
    expect(operated.status).not.toBe(401);
    expect(allows).toHaveBeenCalledWith({
      userId: 'user-1',
      action: 'operate',
      bindingId: 'bind-9',
      appId: 'meeting',
      environmentId: 'env-test',
    });
  });

  it('declares every route', async () => {
    const router = await createRouter({ authenticated: true, allowed: true });
    expect(findUndeclaredApiRoutes(router)).toEqual([]);
    const document = await generateApiDocument(router, {
      info: { title: 'Enterprise deployment', version: '0.0.1' },
    });
    expect(findApiDocumentSchemaProblems(document)).toEqual([]);
  });
});

async function createRouter(options: {
  authenticated: boolean;
  allowed: boolean;
  allows?: EnterpriseDeploymentAccess['allows'];
  visibleBindingIds?: EnterpriseDeploymentAccess['visibleBindingIds'];
  listBindings?: EnterpriseDeploymentService['listBindings'];
}) {
  const container = new ServiceContainer();
  const service = vi.fn();
  const getBinding = vi.fn(async (bindingId: string) => ({
    bindingId,
    logicalAppId: 'meeting',
    environmentId: 'env-test',
  }));
  container.instance(authenticationToken, {
    required: () => async (context, next) => {
      if (!options.authenticated) {
        return context.json({ error: { reason: 'UNAUTHENTICATED' } }, 401);
      }
      context.set('auth', { user: { id: 'user-1' }, session: {} });
      await next();
    },
  } as unknown as Auth);
  container.instance(authorizationToken, {
    middleware: () => async (_context, next) => {
      await next();
    },
  } as unknown as Authorization);
  container.instance(enterpriseDeploymentAccessToken, {
    allows: options.allows ?? (async () => options.allowed),
    ...(options.visibleBindingIds
      ? { visibleBindingIds: options.visibleBindingIds }
      : {}),
  });
  container.instance(enterpriseDeploymentServiceToken, {
    createBinding: service,
    getBinding,
    listBindings:
      options.listBindings ??
      (async () => ({ items: [], total: 0, page: 1, pageSize: 20 })),
    getOperation: async (operationId: string) => ({
      operationId,
      bindingId: 'bind-1',
    }),
  } as unknown as EnterpriseDeploymentService);
  const router = await apiRoutes.createRouter({
    appName: 'test',
    publicBasePath: '',
    paths: {} as never,
    config: { app: { name: 'test', publicBasePath: '' } },
    router: new Hono(),
    container,
  } as AppPluginApplication);
  return Object.assign(router, { service });
}
