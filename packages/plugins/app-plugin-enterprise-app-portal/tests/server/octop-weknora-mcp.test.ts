import type { MiddlewareHandler } from 'hono';
import { afterEach, describe, expect, it } from 'vitest';

import { createPortalRouter } from '../../server/routes/portal.js';
import {
  createPortalHarness,
  PUBLIC_LOOKUP,
  type PortalHarness,
} from '../helpers/harness.js';

const SUBJECT = 'casdoor-uid-e001';
const EMAIL = 'Employee@Example.org';
const BUSINESS_KEY = 'wkg_testBusinessKey01';
const MCP_URL = 'https://gateway.test/mcp';

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

describe('octop weknora mcp push', () => {
  const opened: PortalHarness[] = [];
  afterEach(async () => {
    await Promise.all(opened.splice(0).map((item) => item.close()));
  });

  async function seedReady(harness: PortalHarness): Promise<void> {
    const now = new Date();
    await harness.database
      .connection()
      .query.insertInto('enterprisePortalMembers')
      .values({
        id: 'member-1',
        issuer: 'casdoor',
        org: 'smartcore',
        locator: 'smartcore/E001',
        subjectId: SUBJECT,
        personId: null,
        employeeNo: 'E001',
        email: EMAIL,
        displayName: 'Employee',
        identity: 'VERIFIED',
        leaseOwner: null,
        leaseUntil: null,
        fence: 0,
        rev: 1,
        createdAt: now,
        updatedAt: now,
      })
      .execute();
    await harness.database
      .connection()
      .query.insertInto('enterprisePortalWeKnoraGatewayBindings')
      .values({
        id: 'bind-1',
        memberId: 'member-1',
        gatewayScope: 'https://gateway.test',
        subjectIdAtBind: SUBJECT,
        employeeNoAtBind: 'E001',
        emailAtBind: EMAIL,
        userState: 'USER_READY',
        sealedBusinessKey: `biz:${BUSINESS_KEY}`,
        businessKeyVersion: 1,
        userRequestId: 'req-ensure',
        userConfirmedAt: now,
        modelState: 'MODELS_READY',
        confirmedDefaults: 4,
        libraryReady: true,
        sourceKeyId: 'key-1',
        sourceKeyStamp: 'stamp',
        modelRequestId: 'req-models',
        modelsConfirmedAt: now,
        lastAction: 'models',
        lastResult: 'CONFIRMED',
        reason: null,
        lastRequestId: 'req-models',
        pendingInputStamp: null,
        leaseOwner: null,
        leaseUntil: null,
        fence: 1,
        rev: 1,
        createdAt: now,
        updatedAt: now,
      })
      .execute();
  }

  async function openHarness(fetchImpl: typeof fetch): Promise<PortalHarness> {
    const harness = await createPortalHarness(
      {
        launchHostAllowlist: ['example.com'],
        octopApiHostAllowlist: ['octop.example.com', 'octop2.example.com'],
        access: {
          source: 'managementApi',
          managementApi: {
            endpoint: 'https://casdoor.test',
            organization: 'smartcore',
          },
        },
        memberInitialization: { enabled: true },
      },
      {
        lookup: PUBLIC_LOOKUP,
        fetchImpl,
        env: {
          CASDOOR_CLIENT_ID: 'portal-client',
          CASDOOR_CLIENT_SECRET: 'portal-secret',
          MEMBER_INIT_ENABLED: 'true',
          WK_GATEWAY_BASE_URL: 'https://gateway.test',
          OCTOP_ADMIN_TOKEN: 'octop-test-token',
          OCTOP2_ADMIN_TOKEN: 'octop2-test-token',
        },
        unsealBusinessKey: (sealed) => {
          if (!sealed.startsWith('biz:')) throw new Error('SECRET_UNAVAILABLE');
          return sealed.slice('biz:'.length);
        },
      },
    );
    opened.push(harness);
    await harness.services.catalog.create(
      {
        appCode: 'octop',
        name: 'Octop',
        appType: 'octop',
        baseUrl: 'https://example.com/apps/octop',
        casdoorAppKey: 'octop',
        agentGrantsEnabled: true,
        supportsInstallAsUser: true,
        apiBaseUrl: 'https://octop.example.com',
        apiAuthMode: 'bearer_env',
        apiTokenEnv: 'OCTOP_ADMIN_TOKEN',
      },
      'admin-1',
    );
    await harness.services.catalog.create(
      {
        appCode: 'octop2',
        name: 'Octop 2',
        appType: 'octop',
        baseUrl: 'https://example.com/apps/octop2',
        casdoorAppKey: 'octop2',
        agentGrantsEnabled: true,
        supportsInstallAsUser: true,
        apiBaseUrl: 'https://octop2.example.com',
        apiAuthMode: 'bearer_env',
        apiTokenEnv: 'OCTOP2_ADMIN_TOKEN',
      },
      'admin-1',
    );
    await seedReady(harness);
    return harness;
  }

  function routerFor(harness: PortalHarness) {
    const authenticate: MiddlewareHandler = async (context, next) => {
      context.set('auth', {
        user: { id: 'admin-1', username: 'admin' },
      } as never);
      await next();
    };
    return createPortalRouter({
      services: () => harness.services,
      authenticate: [authenticate],
      authorize: () => Promise.resolve(true),
    });
  }

  function casdoor(url: URL): Response {
    if (url.searchParams.get('clientSecret') !== 'portal-secret') {
      return json({ status: 'error', msg: 'unauthorized' });
    }
    if (url.pathname === '/api/get-users') {
      return json({
        status: 'ok',
        data: [
          {
            id: SUBJECT,
            owner: 'smartcore',
            name: 'E001',
            displayName: 'Employee',
            email: EMAIL,
            employeeNo: 'E001',
            isForbidden: false,
            isDeleted: false,
          },
        ],
        data2: 1,
      });
    }
    if (url.pathname === '/api/get-permissions') {
      return json({
        status: 'ok',
        data: [
          {
            owner: 'smartcore',
            name: 'nocobase-portal-app-octop',
            displayName: 'Octop',
            users: ['smartcore/E001'],
            groups: [],
            roles: [],
            resources: ['octop'],
            actions: ['Read'],
            resourceType: 'Application',
            effect: 'Allow',
            state: 'Active',
            isEnabled: true,
          },
          {
            owner: 'smartcore',
            name: 'nocobase-portal-app-octop2',
            displayName: 'Octop 2',
            users: ['smartcore/E001'],
            groups: [],
            roles: [],
            resources: ['octop2'],
            actions: ['Read'],
            resourceType: 'Application',
            effect: 'Allow',
            state: 'Active',
            isEnabled: true,
          },
        ],
      });
    }
    if (url.pathname === '/api/enforce') {
      return json({ status: 'ok', data: true });
    }
    return json({ status: 'ok', data: [] });
  }

  it('puts weknora once with as_username and never returns the business key', async () => {
    const puts: Array<{
      host: string;
      path: string;
      query: string;
      body: unknown;
    }> = [];
    const mcpCalls: string[] = [];
    const fetchImpl: typeof fetch = async (input, init) => {
      const url = new URL(
        typeof input === 'string'
          ? input
          : input instanceof URL
            ? input.toString()
            : input.url,
      );
      if (url.hostname === 'casdoor.test') return casdoor(url);
      if (url.pathname === '/mcp') {
        mcpCalls.push(url.toString());
        throw new Error('MCP list must not run during push');
      }
      if (url.hostname === 'gateway.test') {
        throw new Error(`admin gateway must not be called: ${url.pathname}`);
      }
      if (
        url.hostname === 'octop.example.com' ||
        url.hostname === 'octop2.example.com'
      ) {
        if (url.pathname === '/api/users') {
          return json([
            {
              id: url.hostname === 'octop2.example.com' ? 99171 : 99170,
              username: 'E001',
            },
          ]);
        }
        if (url.pathname === '/api/agents') return json([]);
        if (
          init?.method === 'PUT' &&
          url.pathname === '/api/connectors/custom-mcp/servers/weknora'
        ) {
          puts.push({
            host: url.hostname,
            path: url.pathname,
            query: url.search,
            body: JSON.parse(String(init.body)),
          });
          expect(url.searchParams.get('as_user')).toBeNull();
          return json({
            servers: {
              weknora: {
                url: MCP_URL,
                display_name: '知识库',
                enabled: true,
                headers: { Authorization: 'Bearer ***' },
              },
            },
          });
        }
        return json({ ok: true, db: true });
      }
      return json({ status: 'ok', data: [] });
    };
    const harness = await openHarness(fetchImpl);
    const router = routerFor(harness);
    const response = await router.request(
      '/agentGrants/applications/octop2/employees/smartcore/E001/configureWeKnoraMcp',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ expectedOctopUserId: '99171' }),
      },
    );
    expect(response.status).toBe(200);
    const payload = (await response.json()) as {
      data: Record<string, unknown>;
    };
    expect(payload.data).toMatchObject({
      appCode: 'octop2',
      locator: 'smartcore/E001',
      octopUserId: '99171',
      username: 'E001',
      url: MCP_URL,
      displayName: '知识库',
      enabled: true,
    });
    expect(JSON.stringify(payload)).not.toContain(BUSINESS_KEY);
    expect(puts).toEqual([
      {
        host: 'octop2.example.com',
        path: '/api/connectors/custom-mcp/servers/weknora',
        query: '?as_username=E001',
        body: {
          url: MCP_URL,
          token: BUSINESS_KEY,
          display_name: '知识库',
          enabled: true,
        },
      },
    ]);
    expect(mcpCalls).toEqual([]);
  });

  it('does not PUT when the Octop username is ambiguous or the account is disabled', async () => {
    let puts = 0;
    const users = {
      current: [
        { id: 1, username: 'E001' },
        { id: 2, username: 'e001' },
      ] as Array<{ id: number; username: string; disabled?: boolean }>,
    };
    const fetchImpl: typeof fetch = async (input, init) => {
      const url = new URL(
        typeof input === 'string'
          ? input
          : input instanceof URL
            ? input.toString()
            : input.url,
      );
      if (url.hostname === 'casdoor.test') return casdoor(url);
      if (url.hostname === 'octop.example.com') {
        if (url.pathname === '/api/users') return json(users.current);
        if (url.pathname === '/api/agents') return json([]);
        if (init?.method === 'PUT') {
          puts += 1;
          return json({});
        }
        return json({ ok: true });
      }
      return json({ status: 'ok', data: [] });
    };
    const harness = await openHarness(fetchImpl);
    const router = routerFor(harness);
    const ambiguous = await router.request(
      '/agentGrants/applications/octop/employees/smartcore/E001/configureWeKnoraMcp',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({}),
      },
    );
    expect(ambiguous.status).toBe(400);
    expect(puts).toBe(0);

    users.current = [{ id: 9, username: 'E001', disabled: true }];
    const disabled = await router.request(
      '/agentGrants/applications/octop/employees/smartcore/E001/configureWeKnoraMcp',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({}),
      },
    );
    expect(disabled.status).toBe(400);
    expect(puts).toBe(0);
  });

  it('does not retry a timed-out PUT and reports an unknown outcome', async () => {
    let puts = 0;
    const fetchImpl: typeof fetch = async (input, init) => {
      const url = new URL(
        typeof input === 'string'
          ? input
          : input instanceof URL
            ? input.toString()
            : input.url,
      );
      if (url.hostname === 'casdoor.test') return casdoor(url);
      if (url.hostname === 'octop.example.com') {
        if (url.pathname === '/api/users') {
          return json([{ id: 9, username: 'E001' }]);
        }
        if (url.pathname === '/api/agents') return json([]);
        if (init?.method === 'PUT') {
          puts += 1;
          const error = new Error('timed out');
          error.name = 'TimeoutError';
          throw error;
        }
        return json({ ok: true });
      }
      return json({ status: 'ok', data: [] });
    };
    const harness = await openHarness(fetchImpl);
    const router = routerFor(harness);
    const response = await router.request(
      '/agentGrants/applications/octop/employees/smartcore/E001/configureWeKnoraMcp',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({}),
      },
    );
    expect(response.status).toBe(503);
    const payload = (await response.json()) as {
      error?: { reason?: string };
    };
    expect(payload.error?.reason).toBe('OCTOP_WEKNORA_MCP_OUTCOME_UNKNOWN');
    expect(puts).toBe(1);
  });

  it('does not PUT after the gateway binding changes', async () => {
    let puts = 0;
    const fetchImpl: typeof fetch = async (input, init) => {
      const url = new URL(
        typeof input === 'string'
          ? input
          : input instanceof URL
            ? input.toString()
            : input.url,
      );
      if (url.hostname === 'casdoor.test') return casdoor(url);
      if (url.hostname === 'octop.example.com') {
        if (url.pathname === '/api/users') {
          return json([{ id: 9, username: 'E001' }]);
        }
        if (url.pathname === '/api/agents') return json([]);
        if (init?.method === 'PUT') {
          puts += 1;
          return json({});
        }
        return json({ ok: true });
      }
      return json({ status: 'ok', data: [] });
    };
    const harness = await openHarness(fetchImpl);
    await harness.database
      .connection()
      .query.updateTable('enterprisePortalWeKnoraGatewayBindings')
      .set({ modelState: 'MODELS_PENDING' })
      .where('id', '=', 'bind-1')
      .execute();
    const router = routerFor(harness);
    const response = await router.request(
      '/agentGrants/applications/octop/employees/smartcore/E001/configureWeKnoraMcp',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({}),
      },
    );
    expect(response.status).toBeGreaterThanOrEqual(400);
    expect(puts).toBe(0);
  });
});
