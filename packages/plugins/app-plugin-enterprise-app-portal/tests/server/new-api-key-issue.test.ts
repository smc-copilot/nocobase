import { randomUUID } from 'node:crypto';
import type { MiddlewareHandler } from 'hono';
import { afterEach, describe, expect, it } from 'vitest';

import { createPortalRouter } from '../../server/routes/portal.js';
import {
  createPortalHarness,
  PUBLIC_LOOKUP,
  type PortalHarness,
} from '../helpers/harness.js';

const LOCATOR = 'smartcore/E001';
const SUBJECT = 'casdoor-uid-e001';
const EMAIL = 'e001@example.com';
const TOKEN_NAME = 'e001';
const SECRET = 'sk-employee-key-fixture';

interface Trace {
  octop: number;
  weknora: number;
  casdoorGrant: number;
  tokenPosts: number;
  paths: string[];
}

function emptyTrace(): Trace {
  return { octop: 0, weknora: 0, casdoorGrant: 0, tokenPosts: 0, paths: [] };
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function directoryUser(
  overrides: Partial<{
    id: string;
    owner: string;
    name: string;
    email: string;
    isForbidden: boolean;
    isDeleted: boolean;
  }> = {},
) {
  return {
    id: SUBJECT,
    owner: 'smartcore',
    name: 'E001',
    displayName: 'Employee',
    email: EMAIL,
    employeeNo: 'E001',
    groups: [],
    isForbidden: false,
    isDeleted: false,
    ...overrides,
  };
}

async function openIssueHarness(
  options: {
    readonly user?: ReturnType<typeof directoryUser> | null;
    readonly existingToken?: boolean;
    readonly memberInitEnabled?: boolean;
    readonly gatewayId?: string;
  } = {},
): Promise<{
  harness: PortalHarness;
  trace: Trace;
  vault: Map<string, string>;
  send: (
    body: unknown,
    init?: { signedIn?: boolean; execute?: boolean; key?: string },
  ) => Promise<Response>;
}> {
  const trace = emptyTrace();
  const vault = new Map<string, string>();
  let sealCount = 0;
  const user = options.user === undefined ? directoryUser() : options.user;
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = new URL(
      typeof input === 'string'
        ? input
        : input instanceof URL
          ? input.toString()
          : input.url,
    );
    const method = (init?.method ?? 'GET').toUpperCase();
    trace.paths.push(`${method} ${url.host}${url.pathname}`);
    if (url.hostname === 'casdoor.test') {
      if (url.pathname === '/api/get-users') {
        const data = user ? [user] : [];
        return json({ status: 'ok', data, data2: data.length });
      }
      if (
        url.pathname === '/api/get-permissions' ||
        url.pathname === '/api/enforce'
      ) {
        trace.casdoorGrant += 1;
        return json({ status: 'ok', data: [] });
      }
      return json({ status: 'ok', data: [] });
    }
    if (url.hostname === 'octop.example.com') {
      trace.octop += 1;
      return json([]);
    }
    if (url.hostname === 'wk.example.com') {
      trace.weknora += 1;
      return json({ success: true, data: {} });
    }
    if (url.hostname === 'gateway.example.com') {
      if (url.pathname === '/api/user/self/groups') {
        return json({ success: true, data: ['default'] });
      }
      if (url.pathname === '/api/status') {
        return json({
          success: true,
          data: {
            quota_per_unit: 500000,
            quota_display_type: 'CNY',
            usd_exchange_rate: 7,
          },
        });
      }
      if (url.pathname === '/api/token/search') {
        if (options.existingToken) {
          return json({
            success: true,
            data: { items: [{ id: 7, name: TOKEN_NAME }], total: 1 },
          });
        }
        return json({ success: true, data: { items: [], total: 0 } });
      }
      if (url.pathname === '/api/token/' && method === 'POST') {
        trace.tokenPosts += 1;
        return json({ success: true, data: { id: 42, key: SECRET } });
      }
      if (url.pathname.endsWith('/key')) {
        return json({ success: true, data: { key: SECRET } });
      }
      return json({ success: false }, 404);
    }
    return new Response('unexpected-host', { status: 500 });
  };

  const harness = await createPortalHarness(
    {
      launchHostAllowlist: ['example.com'],
      access: {
        source: 'managementApi',
        managementApi: {
          endpoint: 'https://casdoor.test',
          organization: 'smartcore',
        },
      },
      memberInitialization: {
        enabled: options.memberInitEnabled !== false,
        bindings: {
          octop: {
            gatewayId: 'other-gateway',
            weknoraInstanceId: 'wk-prod',
            revision: '1',
          },
        },
        tokenPolicy: {
          group: 'default',
          unlimited: false,
          quota: 10000,
          ttlDays: 30,
          allowedModels: [
            'deepseek-flash',
            'qwen3-vl-embedding',
            'qwen3.7-text-rerank',
          ],
        },
        issuerGroups: ['default'],
      },
    },
    {
      lookup: PUBLIC_LOOKUP,
      fetchImpl,
      env: {
        CASDOOR_CLIENT_ID: 'portal-client',
        CASDOOR_CLIENT_SECRET: 'portal-secret',
        MEMBER_INIT_ENABLED:
          options.memberInitEnabled === false ? 'false' : 'true',
        MEMBER_INIT_GATEWAY_ID: options.gatewayId ?? '',
        NEW_API_BASE_URL: 'https://gateway.example.com',
        NEW_API_ACCESS_TOKEN: 'admin-token',
        NEW_API_USER_ID: '1',
        NEW_API_TOKEN_GROUP: 'default',
        NEW_API_MODEL_AMOUNT: '300.00',
        NEW_API_MODEL_CHAT: 'deepseek-flash',
        NEW_API_MODEL_VISION: 'deepseek-flash',
        NEW_API_MODEL_EMBEDDING: 'qwen3-vl-embedding',
        NEW_API_MODEL_RERANK: 'qwen3.7-text-rerank',
      },
      seal: (plaintext) => {
        sealCount += 1;
        const sealed = `sealed-${sealCount}`;
        vault.set(sealed, plaintext);
        return { sealed, keyVersion: 1 };
      },
      unseal: (sealed) => {
        const value = vault.get(sealed);
        if (!value) throw new Error('SECRET_UNAVAILABLE');
        return value;
      },
    },
  );
  await harness.database
    .builder()
    .createCollection('mutationReceipts', (collection) => {
      collection.string('id', { length: 64 }).notNull();
      collection.string('digest', { length: 64 }).notNull();
      collection.json('result').nullable();
      collection.datetime('expiresAt').notNull();
      collection.primary('id', { name: 'pk_mutation_receipts' });
      collection.index('expiresAt', { name: 'ix_mutation_receipts_expiry' });
    });

  let signedIn = true;
  let execute = true;
  const authenticate: MiddlewareHandler = async (context, next) => {
    if (!signedIn) {
      return context.json(
        {
          error: {
            code: 401,
            status: 'UNAUTHENTICATED',
            reason: 'AUTH_REQUIRED',
          },
        },
        401,
      );
    }
    context.set('auth', {
      user: { id: 'admin-1', username: 'admin' },
    } as never);
    await next();
  };
  const router = createPortalRouter({
    services: () => harness.services,
    authenticate: [authenticate],
    authorize: (_context, item, action) =>
      Promise.resolve(
        execute &&
          item === 'enterpriseAppPortal.memberResources' &&
          (action === 'execute' || action === 'preview'),
      ),
  });

  return {
    harness,
    trace,
    vault,
    send: async (body, init = {}) => {
      signedIn = init.signedIn !== false;
      execute = init.execute !== false;
      return router.request(
        '/memberResources/users/smartcore/E001/newApi/issue',
        {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            ...(init.key === ''
              ? {}
              : { 'idempotency-key': init.key ?? randomUUID() }),
          },
          body: JSON.stringify(body),
        },
      );
    },
  };
}

describe('independent NEW-API key issue', () => {
  const opened: PortalHarness[] = [];
  afterEach(async () => {
    await Promise.all(opened.splice(0).map((item) => item.close()));
  });

  it('issues a key from an empty body without Octop, grants, or WeKnora', async () => {
    const { harness, trace, send } = await openIssueHarness();
    opened.push(harness);
    const response = await send({});
    const payload = (await response.json()) as {
      data?: { state?: string; action?: string; gatewayId?: string };
      error?: unknown;
    };
    expect(response.status).toBe(200);
    expect(payload.data).toEqual({
      state: 'VERIFIED',
      action: 'CREATE',
      gatewayId: 'new-api',
    });
    expect(trace.tokenPosts).toBe(1);
    expect(trace.octop).toBe(0);
    expect(trace.weknora).toBe(0);
    expect(trace.casdoorGrant).toBe(0);
    const keys = await harness.database
      .connection()
      .query.selectFrom('enterprisePortalMemberModelKeys')
      .selectAll()
      .execute();
    expect(keys).toHaveLength(1);
    expect(String(keys[0]?.state)).toBe('VERIFIED');
    expect(String(keys[0]?.gatewayId)).toBe('new-api');
    const flags = await harness.services.memberInit.listUserResourceFlags();
    expect(flags[LOCATOR]?.newApi).toBe('issued');
  });

  it('rejects a body that still carries appCode', async () => {
    const { harness, trace, send } = await openIssueHarness();
    opened.push(harness);
    const response = await send({ appCode: 'octop' });
    expect(response.status).toBe(400);
    expect(trace.tokenPosts).toBe(0);
  });

  it('reuses a local verified key without creating another token', async () => {
    const { harness, trace, send } = await openIssueHarness();
    opened.push(harness);
    const first = await send({});
    expect(first.status).toBe(200);
    const second = await send({});
    const payload = (await second.json()) as {
      data?: { action?: string };
    };
    expect(second.status).toBe(200);
    expect(payload.data?.action).toBe('REUSE');
    expect(trace.tokenPosts).toBe(1);
  });

  it('replays the same UUID and rejects unauthenticated or unauthorized calls', async () => {
    const { harness, send } = await openIssueHarness();
    opened.push(harness);
    const key = randomUUID();
    const first = await send({}, { key });
    expect(first.status).toBe(200);
    const replay = await send({}, { key });
    expect(replay.status).toBe(200);
    expect(replay.headers.get('idempotency-replayed')).toBe('true');
    const unauthenticated = await send({}, { signedIn: false });
    expect(unauthenticated.status).toBe(401);
    const forbidden = await send({}, { execute: false });
    expect(forbidden.status).toBe(403);
  });
});
