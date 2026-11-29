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
}) {
  const container = new ServiceContainer();
  const service = vi.fn();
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
    allows: async () => options.allowed,
  });
  container.instance(enterpriseDeploymentServiceToken, {
    createBinding: service,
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
