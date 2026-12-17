import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';

import {
  createPortalHarness,
  PUBLIC_LOOKUP,
  type PortalHarness,
} from '../helpers/harness.js';
import { requestDigest } from '../../server/services/member-initialization/request-hash.js';

const ADMIN_PASSWORD = 'wk-admin-password';
const EMPLOYEE = 'SMC-SZ-HR21007';
const LOCATOR = `smartcore/${EMPLOYEE}`;
const EMAIL = 'alice@example.com';
const NATIVE_UID = 'wk-user-alice';
const HOME_TENANT = '17';
const MODELS = {
  chat: 'deepseek-flash',
  vision: 'deepseek-flash',
  embedding: 'qwen3-vl-embedding',
  rerank: 'qwen3.7-text-rerank',
};

interface FetchTrace {
  octopWrites: number;
  weknoraCreateUser: number;
  weknoraCreateTenant: number;
  weknoraSearch: number;
  newApiTokenPosts: number;
  modelProbes: number;
  putDefaults: number;
  paths: string[];
}

function emptyTrace(): FetchTrace {
  return {
    octopWrites: 0,
    weknoraCreateUser: 0,
    weknoraCreateTenant: 0,
    weknoraSearch: 0,
    newApiTokenPosts: 0,
    modelProbes: 0,
    putDefaults: 0,
    paths: [],
  };
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function casdoorUser() {
  return {
    id: 'casdoor-uid-alice',
    owner: 'smartcore',
    name: EMPLOYEE,
    displayName: 'Alice',
    email: EMAIL,
    employeeNo: EMPLOYEE,
    groups: [],
    isForbidden: false,
    isDeleted: false,
  };
}

async function seedPortal(
  options: {
    readonly allowModelProbe?: boolean;
    readonly homeTenantId?: string | null;
    readonly existingTokenName?: string | null;
    readonly tokenKey?: string | null;
    readonly weknoraUserPresent?: boolean;
    readonly canAccessAllTenants?: boolean;
    readonly spaceKeys?: readonly Record<string, unknown>[];
  } = {},
): Promise<{
  harness: PortalHarness;
  trace: FetchTrace;
  vault: Map<string, string>;
}> {
  const trace = emptyTrace();
  const vault = new Map<string, string>();
  vault.set('sealed-space-key', 'space-key-plaintext');
  let sealCount = 0;
  const homeTenantId =
    options.homeTenantId === undefined ? HOME_TENANT : options.homeTenantId;
  const weknoraUserPresent = options.weknoraUserPresent !== false;
  const existingTokenName = options.existingTokenName ?? null;
  const tokenKey =
    options.tokenKey === undefined ? 'sk-employee-key' : options.tokenKey;
  const canAccessAllTenants = options.canAccessAllTenants !== false;
  const listedSpaceKeys = options.spaceKeys ?? [];
  const createdModels = new Map<string, Record<string, unknown>>();
  let defaults: Record<string, unknown> = {
    chat_model_id: '',
    vlm_model_id: '',
    embedding_model_id: '',
    rerank_model_id: '',
    utility_model_id: 'utility-keep',
    asr_model_id: 'asr-keep',
  };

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
    if (init && 'redirect' in init && init.redirect !== 'manual') {
      throw new Error('clients must not follow redirects');
    }

    if (url.hostname === 'casdoor.test') {
      if (url.searchParams.get('clientSecret') !== 'portal-secret') {
        return json({ status: 'error', msg: 'unauthorized' });
      }
      if (url.pathname === '/api/get-users') {
        const value = url.searchParams.get('value');
        const users = [casdoorUser()];
        const data = value
          ? users.filter((entry) => entry.name.includes(value))
          : users;
        return json({ status: 'ok', data, data2: data.length });
      }
      if (url.pathname === '/api/get-permissions') {
        return json({
          status: 'ok',
          data: [
            {
              owner: 'smartcore',
              name: 'nocobase-portal-app-octop',
              displayName: 'Octop',
              users: [LOCATOR],
              groups: [],
              roles: [],
              resources: ['octop'],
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
        const body = JSON.parse(String(init?.body ?? '[]')) as string[];
        return json({
          status: 'ok',
          data: body[0] === LOCATOR && body[1] === 'octop',
        });
      }
      return json({ status: 'ok', data: [] });
    }

    if (url.hostname === 'octop.example.com') {
      const header = new Headers(init?.headers).get('authorization');
      if (header !== 'Bearer octop-test-token') {
        return json({ error: { code: 'UNAUTHORIZED' } }, 401);
      }
      if (method !== 'GET') trace.octopWrites += 1;
      if (url.pathname === '/api/users') return json([]);
      if (url.pathname === '/api/agents') return json([]);
      return json({ ok: true });
    }

    if (url.hostname === 'wk.example.com') {
      if (url.pathname.includes('/tenants/search')) {
        trace.weknoraSearch += 1;
        throw new Error('must not search spaces by name');
      }
      if (method === 'POST' && url.pathname === '/api/v1/tenants') {
        trace.weknoraCreateTenant += 1;
        throw new Error('must not create a second personal space');
      }
      if (url.pathname === '/api/v1/auth/login') {
        const body = JSON.parse(String(init?.body ?? '{}')) as {
          email?: string;
          password?: string;
        };
        if (body.password !== ADMIN_PASSWORD) return json({}, 401);
        return json({ success: true, token: 'wk-admin-session' });
      }
      const headers = new Headers(init?.headers);
      const models =
        url.pathname.startsWith('/api/v1/models') ||
        url.pathname === '/api/v1/tenants/kv/default-settings';
      if (models) {
        if (
          headers.get('x-api-key') !== 'platform-fixture' ||
          headers.has('authorization') ||
          headers.get('x-tenant-id') !== homeTenantId
        )
          return json({ success: false }, 403);
      } else if (
        headers.get('authorization') !== 'Bearer wk-admin-session' ||
        headers.has('x-api-key')
      ) {
        return json({ success: false }, 401);
      }
      if (url.pathname === '/api/v1/auth/me') {
        return json({
          success: true,
          data: {
            user: {
              id: 'wk-admin',
              is_system_admin: true,
              can_access_all_tenants: canAccessAllTenants,
              role: 'admin',
            },
          },
        });
      }
      if (url.pathname === '/api/v1/system/admin/users') {
        const users = weknoraUserPresent
          ? [
              {
                id: NATIVE_UID,
                username: EMPLOYEE,
                email: EMAIL,
                tenant_id: homeTenantId ?? '0',
              },
            ]
          : [];
        return json({ users, has_more: false });
      }
      if (url.pathname.endsWith('/users/create')) {
        trace.weknoraCreateUser += 1;
        if (weknoraUserPresent) {
          return json({ success: false, message: 'email exists' }, 409);
        }
        return json(
          {
            success: true,
            data: {
              id: NATIVE_UID,
              username: EMPLOYEE,
              email: EMAIL,
              tenant_id: homeTenantId ?? '0',
            },
          },
          201,
        );
      }
      if (url.pathname === '/api/v1/tenants/current') {
        if (!canAccessAllTenants) return json({ success: false }, 403);
        if (!homeTenantId) return json({ success: false }, 404);
        return json({ success: true, data: { id: Number(homeTenantId) } });
      }
      if (url.pathname === `/api/v1/tenants/${homeTenantId ?? '0'}/members`) {
        return json({
          success: true,
          data: {
            members: [
              {
                user_id: NATIVE_UID,
                username: 'renamed-on-weknora',
                role: 'owner',
                status: 'active',
              },
            ],
            total: 1,
            page: 1,
            page_size: 100,
          },
        });
      }
      if (url.pathname === '/api/v1/models' && method === 'GET') {
        return json({ success: true, data: [...createdModels.values()] });
      }
      if (url.pathname === '/api/v1/models' && method === 'POST') {
        const body = JSON.parse(String(init?.body)) as {
          parameters: Record<string, unknown>;
        };
        if (body.parameters.api_key !== tokenKey) return json({}, 422);
        delete body.parameters.api_key;
        const id = `model-${createdModels.size + 1}`;
        createdModels.set(id, {
          ...body,
          id,
          tenant_id: Number(homeTenantId),
          is_builtin: false,
          status: 'active',
          description: '',
          credentials: { api_key: { configured: true } },
        });
        return json({ success: true, data: createdModels.get(id) }, 201);
      }
      if (url.pathname.startsWith('/api/v1/models/') && method === 'GET') {
        return json({
          success: true,
          data: createdModels.get(url.pathname.split('/').at(-1) ?? ''),
        });
      }
      if (url.pathname.endsWith('/default-settings') && method === 'GET') {
        return json({ success: true, data: defaults });
      }
      if (url.pathname.endsWith('/default-settings') && method === 'PUT') {
        trace.putDefaults += 1;
        defaults = JSON.parse(String(init?.body ?? '{}')) as Record<
          string,
          unknown
        >;
        return json({ success: true, data: defaults });
      }
      if (url.pathname.includes('/api-keys') && method === 'GET') {
        return json({ success: true, data: listedSpaceKeys });
      }
      if (url.pathname.includes('/api-keys') && method === 'POST') {
        throw new Error('space key must wait for actual Owner');
      }
      return json({ success: true, data: {} });
    }

    if (url.hostname === 'gateway.example.com') {
      if (url.pathname === '/api/user/self/groups') {
        return json({ success: true, data: ['default'] });
      }
      if (url.pathname === '/api/token/search') {
        if (existingTokenName) {
          return json({
            success: true,
            data: { items: [{ id: 7, name: existingTokenName }], total: 1 },
          });
        }
        return json({ success: true, data: { items: [], total: 0 } });
      }
      if (url.pathname === '/api/token/' && method === 'POST') {
        trace.newApiTokenPosts += 1;
        return json({ success: true, data: { id: 42, key: tokenKey } });
      }
      if (url.pathname.endsWith('/key')) {
        return json({
          success: true,
          data: tokenKey ? { key: tokenKey } : {},
        });
      }
      if (url.pathname.startsWith('/v1/')) {
        trace.modelProbes += 1;
        throw new Error(
          'Initialization must not call model inference or discovery',
        );
      }
      return json({ success: false }, 404);
    }

    return new Response('unexpected-host', { status: 500 });
  };

  const harness = await createPortalHarness(
    {
      launchHostAllowlist: ['example.com'],
      octopApiHostAllowlist: ['octop.example.com'],
      access: {
        source: 'managementApi',
        managementApi: {
          endpoint: 'https://casdoor.test',
          organization: 'smartcore',
        },
      },
      weknora: {
        apiHostAllowlist: ['wk.example.com'],
        platformApiKeyRefs: ['WK_MODEL_PLATFORM'],
        systemAdminCredentialRefs: [
          {
            name: 'weknora-sysadmin',
            emailEnv: 'WEKNORA_SYSADMIN_EMAIL',
            passwordEnv: 'WEKNORA_SYSADMIN_PASSWORD',
          },
        ],
      },
      memberInitialization: {
        enabled: true,
        allowModelProbe: options.allowModelProbe === true,
        tokenPolicy: {
          group: 'default',
          unlimited: false,
          quota: 10000,
          ttlDays: 30,
          allowedModels: Object.values(MODELS),
        },
        keyPolicy: {
          coverage: 'dedicated',
          knowledgeBaseIds: [],
          ttlDays: 30,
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
        OCTOP_ADMIN_TOKEN: 'octop-test-token',
        WEKNORA_SYSADMIN_EMAIL: 'admin@example.com',
        WEKNORA_SYSADMIN_PASSWORD: ADMIN_PASSWORD,
        WEKNORA_API_PLATFORM_KEY: 'platform-fixture',
        WK_MODEL_PLATFORM: 'stored-ref-fixture',
        NEW_API_BASE_URL: 'https://gateway.example.com',
        NEW_API_ACCESS_TOKEN: 'admin-token',
        NEW_API_USER_ID: '1',
        NEW_API_TOKEN_GROUP: 'default',
        NEW_API_TOKEN_TTL_DAYS: '30',
        NEW_API_TOKEN_QUOTA: '10000',
        NEW_API_MODEL_CHAT: MODELS.chat,
        NEW_API_MODEL_VISION: MODELS.vision,
        NEW_API_MODEL_EMBEDDING: MODELS.embedding,
        NEW_API_MODEL_RERANK: MODELS.rerank,
        NEW_API_MODEL_BASE_URL: 'https://gateway.example.com/v1',
        WEKNORA_SPACE_KEY_TTL_DAYS: '30',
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

  await harness.services.catalog.create(
    {
      appCode: 'octop',
      name: 'Octop',
      appType: 'octop',
      baseUrl: 'https://example.com/apps/octop',
      casdoorAppKey: 'octop',
      agentGrantsEnabled: true,
      apiBaseUrl: 'https://octop.example.com',
      apiAuthMode: 'bearer_env',
      apiTokenEnv: 'OCTOP_ADMIN_TOKEN',
    },
    'admin-1',
  );
  await harness.services.catalog.create(
    {
      appCode: 'weknora',
      name: 'WeKnora',
      appType: 'weknora',
      baseUrl: 'https://example.com/apps/weknora',
    },
    'admin-1',
  );
  const saved = await harness.services.weknora.saveInstanceConfig(
    'weknora',
    {
      deploymentKey: 'wk-prod',
      apiBaseUrl: 'https://wk.example.com',
      managementEnabled: true,
      systemAdminCredentialRef: 'weknora-sysadmin',
      platformApiKeyRef: 'WK_MODEL_PLATFORM',
    },
    'admin-1',
  );
  if (!saved.instanceId) throw new Error('WeKnora instance was not saved');
  harness.config.current = {
    ...harness.config.current,
    memberInitialization: {
      ...harness.config.current.memberInitialization,
      enabled: true,
      allowModelProbe: options.allowModelProbe === true,
      bindings: {
        octop: {
          gatewayId: 'new-api',
          weknoraInstanceId: saved.instanceId,
          revision: String(saved.revision),
        },
      },
    },
  };
  return { harness, trace, vault };
}

function stepOf(
  run: {
    steps: ReadonlyArray<{
      stepKey: string;
      state: string;
      errorCode?: string;
    }>;
  },
  key: string,
) {
  return run.steps.find((step) => step.stepKey === key);
}

describe('member initialization production wiring', () => {
  const opened: PortalHarness[] = [];
  afterEach(async () => {
    await Promise.all(opened.splice(0).map((item) => item.close()));
  });

  it('AC-04/05/07/08/12/17/23/25/26/29/30 reuses native identity, skips name search, and persists runs', async () => {
    const { harness, trace, vault } = await seedPortal();
    opened.push(harness);
    const idemKey = randomUUID();
    const run = await harness.services.memberInit.apply({
      actorId: 'admin-1',
      appCode: 'octop',
      casdoorUserId: LOCATOR,
      mode: 'resourcesOnly',
      idemKey,
    });
    expect(trace.octopWrites).toBe(0);
    expect(trace.weknoraSearch).toBe(0);
    expect(trace.weknoraCreateTenant).toBe(0);
    expect(trace.weknoraCreateUser).toBe(1);
    expect(run.effects.octopWrites).toBe(0);
    expect(run.memberId).toMatch(/^[0-9a-f-]{36}$/u);
    expect(run.memberId).not.toBe('casdoor-uid-alice');
    expect(run.casdoorSubjectId).toBe('casdoor-uid-alice');
    expect(run.locator).toBe(LOCATOR);
    expect(stepOf(run, 'WK_USER')?.state).toBe('VERIFIED');
    expect(stepOf(run, 'WK_SPACE')?.state).toBe('VERIFIED');
    expect(run.resources?.weknoraUser.userId).toBe(NATIVE_UID);
    expect(run.resources?.weknoraUser.homeTenantId).toBe(HOME_TENANT);
    expect(run.resources?.weknoraSpace.targetTenantId).toBe(HOME_TENANT);
    expect(stepOf(run, 'KEY')?.state).toBe('VERIFIED');
    expect(stepOf(run, 'WK_KEY')?.errorCode).toBe('WAIT_OWNER');
    expect(stepOf(run, 'CATALOG')?.state).toBe('SKIPPED');
    expect(stepOf(run, 'DEFAULTS')?.state).toBe('VERIFIED');
    expect(trace.modelProbes).toBe(0);
    expect(run.status).toBe('PARTIAL');
    const serialized = JSON.stringify(run);
    expect(serialized).not.toContain(ADMIN_PASSWORD);
    expect(serialized).not.toContain('sk-employee-key');
    expect(serialized).not.toContain('portal-secret');
    expect(serialized).not.toContain('platform-fixture');
    expect([...vault.values()]).toContain('sk-employee-key');

    const again = await harness.services.memberInit.apply({
      actorId: 'admin-1',
      appCode: 'octop',
      casdoorUserId: LOCATOR,
      mode: 'resourcesOnly',
      idemKey,
    });
    expect(again.runId).toBe(run.runId);
    expect(trace.newApiTokenPosts).toBe(1);

    const loaded = await harness.services.memberInit.getRun(
      run.runId,
      'admin-1',
    );
    expect(loaded.memberId).toBe(run.memberId);
    expect(loaded.locator).toBe(LOCATOR);
    const steps = await harness.database
      .connection()
      .query.selectFrom('enterprisePortalMemberInitSteps')
      .select(['stepKey'])
      .where('runId', '=', run.runId)
      .execute();
    expect(steps.length).toBeGreaterThan(0);
    const stored = await harness.database
      .connection()
      .query.selectFrom('enterprisePortalMemberInitRuns')
      .select(['requestHash', 'memberId'])
      .where('id', '=', run.runId)
      .executeTakeFirst();
    expect(String(stored?.requestHash)).toMatch(/^[a-f0-9]{64}$/u);
    expect(String(stored?.memberId)).toBe(run.memberId);

    const summary =
      await harness.services.memberInit.registrationSummary('octop');
    expect(summary[LOCATOR]?.memberId).toBe(run.memberId);
    expect(summary[LOCATOR]?.homeTenantId).toBe(HOME_TENANT);
    expect(summary[LOCATOR]?.targetTenantId).toBe(HOME_TENANT);
    expect(summary[LOCATOR]?.spaceKeyState).toBe('BLOCKED');
  });

  it('AC-14 adopts the one same-name NEW-API token instead of creating another', async () => {
    const { harness, trace } = await seedPortal({ existingTokenName: 'alice' });
    opened.push(harness);
    const run = await harness.services.memberInit.apply({
      actorId: 'admin-1',
      appCode: 'octop',
      casdoorUserId: LOCATOR,
      mode: 'resourcesOnly',
      idemKey: randomUUID(),
    });
    expect(stepOf(run, 'KEY')?.state).toBe('VERIFIED');
    expect(stepOf(run, 'KEY')?.action).toBe('REUSE');
    expect(trace.newApiTokenPosts).toBe(0);
  });

  it('marks KEY SECRET_UNAVAILABLE when the token secret cannot be retrieved', async () => {
    const { harness, trace } = await seedPortal({ tokenKey: null });
    opened.push(harness);
    const run = await harness.services.memberInit.apply({
      actorId: 'admin-1',
      appCode: 'octop',
      casdoorUserId: LOCATOR,
      mode: 'resourcesOnly',
      idemKey: randomUUID(),
    });
    expect(stepOf(run, 'KEY')?.errorCode).toBe('SECRET_UNAVAILABLE');
    expect(trace.newApiTokenPosts).toBe(1);
    const again = await harness.services.memberInit.apply({
      actorId: 'admin-1',
      appCode: 'octop',
      casdoorUserId: LOCATOR,
      mode: 'resourcesOnly',
      idemKey: randomUUID(),
    });
    expect(stepOf(again, 'KEY')?.errorCode).toBe('SECRET_UNAVAILABLE');
    expect(trace.newApiTokenPosts).toBe(1);
  });

  it('keeps historical accounts without a home tenant in WAIT_SPACE', async () => {
    const { harness, trace } = await seedPortal({ homeTenantId: null });
    opened.push(harness);
    const run = await harness.services.memberInit.apply({
      actorId: 'admin-1',
      appCode: 'octop',
      casdoorUserId: LOCATOR,
      mode: 'resourcesOnly',
      idemKey: randomUUID(),
    });
    expect(trace.weknoraCreateTenant).toBe(0);
    expect(stepOf(run, 'WK_USER')?.state).toBe('VERIFIED');
    expect(stepOf(run, 'WK_SPACE')?.errorCode).toBe('WAIT_SPACE');
  });

  it('AC-18 wires configureModels instead of marking models VERIFIED by fallback', async () => {
    const { harness, trace } = await seedPortal({ allowModelProbe: true });
    opened.push(harness);
    const run = await harness.services.memberInit.apply({
      actorId: 'admin-1',
      appCode: 'octop',
      casdoorUserId: LOCATOR,
      mode: 'resourcesOnly',
      idemKey: randomUUID(),
    });
    expect(
      run.steps.some((step) => step.errorCode === 'MODEL_EXECUTOR_UNAVAILABLE'),
    ).toBe(false);
    expect(trace.modelProbes).toBe(0);
    expect(run.effects.probeCalls).toBe(0);
    expect(stepOf(run, 'MODEL_CHAT')?.state).toBe('VERIFIED');
    expect(stepOf(run, 'DEFAULTS')?.state).toBe('VERIFIED');
    expect(run.resources?.defaults.matches.chat).toBe(true);
    expect(trace.putDefaults).toBe(1);
    expect(stepOf(run, 'WK_KEY')?.errorCode).toBe('WAIT_OWNER');
  });

  it('AC-28 refuses retry as PLAN_STALE instead of returning the old run', async () => {
    const { harness } = await seedPortal();
    opened.push(harness);
    const run = await harness.services.memberInit.apply({
      actorId: 'admin-1',
      appCode: 'octop',
      casdoorUserId: LOCATOR,
      mode: 'resourcesOnly',
      idemKey: randomUUID(),
    });
    await expect(
      harness.services.memberInit.retry({
        runId: run.runId,
        actorId: 'admin-1',
        appCode: 'octop',
        idemKey: randomUUID(),
        planId: run.runId,
      }),
    ).rejects.toMatchObject({ reason: 'PLAN_STALE' });
  });

  it('records step intent before remote writes and keeps it after the run', async () => {
    const { harness } = await seedPortal();
    opened.push(harness);
    const run = await harness.services.memberInit.apply({
      actorId: 'admin-1',
      appCode: 'octop',
      casdoorUserId: LOCATOR,
      mode: 'resourcesOnly',
      idemKey: randomUUID(),
    });
    const intents = await harness.database
      .connection()
      .query.selectFrom('enterprisePortalMemberInitSteps')
      .select(['stepKey', 'attempt', 'state'])
      .where('runId', '=', run.runId)
      .where('attempt', '=', 0)
      .execute();
    expect(intents.length).toBeGreaterThan(0);
    expect(intents.every((row) => String(row.state) === 'PENDING')).toBe(true);
    expect(intents.some((row) => String(row.stepKey) === 'WK_USER')).toBe(true);
    expect(intents.some((row) => String(row.stepKey) === 'KEY')).toBe(true);
  });

  it('reconciles recorded resources without remote writes or probes', async () => {
    const { harness, trace } = await seedPortal();
    opened.push(harness);
    const run = await harness.services.memberInit.apply({
      actorId: 'admin-1',
      appCode: 'octop',
      casdoorUserId: LOCATOR,
      mode: 'resourcesOnly',
      idemKey: randomUUID(),
    });
    const postsBefore = trace.newApiTokenPosts;
    const probesBefore = trace.modelProbes;
    const defaultsBefore = trace.putDefaults;
    const createsBefore = trace.weknoraCreateUser;
    const reconciled = await harness.services.memberInit.reconcile(
      run.runId,
      'admin-1',
    );
    expect(reconciled.kind).toBe('reconcile');
    expect(reconciled.runId).not.toBe(run.runId);
    expect(trace.newApiTokenPosts).toBe(postsBefore);
    expect(trace.modelProbes).toBe(probesBefore);
    expect(trace.weknoraCreateUser).toBe(createsBefore);
    expect(trace.putDefaults).toBe(defaultsBefore);
    expect(stepOf(reconciled, 'DEFAULTS')?.state).toBe('VERIFIED');
    expect(stepOf(reconciled, 'WK_SPACE')?.state).toBe('VERIFIED');
  });

  it('blocks model writes when admin cannot confirm the target space', async () => {
    const { harness } = await seedPortal({
      allowModelProbe: true,
      canAccessAllTenants: false,
    });
    opened.push(harness);
    const run = await harness.services.memberInit.apply({
      actorId: 'admin-1',
      appCode: 'octop',
      casdoorUserId: LOCATOR,
      mode: 'resourcesOnly',
      idemKey: randomUUID(),
    });
    expect(stepOf(run, 'WK_SPACE')?.errorCode).toBe('WK_ACCESS_DENIED');
    expect(stepOf(run, 'MODEL_CHAT')?.errorCode).toBe('WAIT_SPACE');
    expect(stepOf(run, 'WK_USER')?.state).toBe('VERIFIED');
  });

  it('does not let an empty reservation hide a prior registration summary', async () => {
    const { harness } = await seedPortal();
    opened.push(harness);
    const run = await harness.services.memberInit.apply({
      actorId: 'admin-1',
      appCode: 'octop',
      casdoorUserId: LOCATOR,
      mode: 'resourcesOnly',
      idemKey: randomUUID(),
    });
    await insertReservation(harness, {
      status: 'PENDING',
      locator: LOCATOR,
      createdAt: new Date(Date.now() + 1000),
    });
    await insertReservation(harness, {
      status: 'FAILED',
      locator: LOCATOR,
      createdAt: new Date(Date.now() + 2000),
    });
    const summary =
      await harness.services.memberInit.registrationSummary('octop');
    expect(summary[LOCATOR]?.memberId).toBe(run.memberId);
    expect(summary[LOCATOR]?.latestRunId).toBe(run.runId);
    expect(summary[LOCATOR]?.weknora).toBe('registered');
  });

  it('rejects idempotent replay of an unfinished reservation', async () => {
    const { harness } = await seedPortal();
    opened.push(harness);
    const idemKey = randomUUID();
    await insertReservation(harness, {
      status: 'PENDING',
      locator: LOCATOR,
      createdAt: new Date(),
      leaseUntil: new Date(Date.now() + 60_000),
      idemKey,
      requestHash: requestDigest({
        mode: 'resourcesOnly',
        casdoorUserId: LOCATOR,
        templates: [],
      }),
    });
    await expect(
      harness.services.memberInit.apply({
        actorId: 'admin-1',
        appCode: 'octop',
        casdoorUserId: LOCATOR,
        mode: 'resourcesOnly',
        idemKey,
      }),
    ).rejects.toMatchObject({ reason: 'RESOURCE_BUSY' });
  });

  it('fails closed when a reserved idempotency key has no active lease', async () => {
    const { harness } = await seedPortal();
    opened.push(harness);
    const idemKey = randomUUID();
    await insertReservation(harness, {
      status: 'PENDING',
      locator: LOCATOR,
      createdAt: new Date(Date.now() - 60_000),
      leaseUntil: new Date(Date.now() - 1000),
      idemKey,
      requestHash: requestDigest({
        mode: 'resourcesOnly',
        casdoorUserId: LOCATOR,
        templates: [],
      }),
    });
    const replayed = await harness.services.memberInit.apply({
      actorId: 'admin-1',
      appCode: 'octop',
      casdoorUserId: LOCATOR,
      mode: 'resourcesOnly',
      idemKey,
    });
    expect(replayed.status).toBe('FAILED');
    expect(replayed.errorCode).toBe('REMOTE_UNKNOWN');
    expect(replayed.steps).toEqual([]);
  });

  it('keeps a recent legacy reservation busy instead of failing it', async () => {
    const { harness } = await seedPortal();
    opened.push(harness);
    const idemKey = randomUUID();
    await insertReservation(harness, {
      status: 'PENDING',
      locator: LOCATOR,
      createdAt: new Date(),
      leaseUntil: null,
      idemKey,
      requestHash: requestDigest({
        mode: 'resourcesOnly',
        casdoorUserId: LOCATOR,
        templates: [],
      }),
    });
    await expect(
      harness.services.memberInit.apply({
        actorId: 'admin-1',
        appCode: 'octop',
        casdoorUserId: LOCATOR,
        mode: 'resourcesOnly',
        idemKey,
      }),
    ).rejects.toMatchObject({ reason: 'RESOURCE_BUSY' });
  });

  it('does not overwrite a completed run when failing an expired reservation', async () => {
    const { harness } = await seedPortal();
    opened.push(harness);
    const idemKey = randomUUID();
    const requestHash = requestDigest({
      mode: 'resourcesOnly',
      casdoorUserId: LOCATOR,
      templates: [],
    });
    await insertReservation(harness, {
      status: 'PENDING',
      locator: LOCATOR,
      createdAt: new Date(Date.now() - 60_000),
      leaseUntil: new Date(Date.now() - 1000),
      idemKey,
      requestHash,
    });
    await harness.database
      .connection()
      .query.updateTable('enterprisePortalMemberInitRuns')
      .set({
        status: 'SUCCEEDED',
        errorCode: null,
        plan: JSON.stringify({
          locator: LOCATOR,
          steps: [
            {
              stepKey: 'WK_USER',
              action: 'REUSE',
              state: 'VERIFIED',
              attempt: 1,
              retryable: false,
              nextAction: 'NONE',
            },
          ],
          effects: {
            octopWrites: 0,
            issuedTokens: 0,
            userPosts: 0,
            spaceWrites: 0,
            keyWrites: 0,
            modelWrites: 0,
            defaultWrites: 0,
            probeCalls: 0,
            replayedOctopCreates: 0,
          },
        }),
        updatedAt: new Date(),
      })
      .where('idemKey', '=', idemKey)
      .execute();
    const replayed = await harness.services.memberInit.apply({
      actorId: 'admin-1',
      appCode: 'octop',
      casdoorUserId: LOCATOR,
      mode: 'resourcesOnly',
      idemKey,
    });
    expect(replayed.status).toBe('SUCCEEDED');
    expect(replayed.steps).toHaveLength(1);
  });

  it('marks a deleted space key UNKNOWN on reconcile and clears stale step errors', async () => {
    const { harness } = await seedPortal();
    opened.push(harness);
    const run = await harness.services.memberInit.apply({
      actorId: 'admin-1',
      appCode: 'octop',
      casdoorUserId: LOCATOR,
      mode: 'resourcesOnly',
      idemKey: randomUUID(),
    });
    const stored = await harness.database
      .connection()
      .query.selectFrom('enterprisePortalMemberInitRuns')
      .select(['plan'])
      .where('id', '=', run.runId)
      .executeTakeFirst();
    const plan = JSON.parse(String(stored?.plan ?? '{}')) as {
      steps?: Array<{ stepKey: string; errorCode?: string; state: string }>;
      resources?: {
        spaceKey?: { state?: string; remoteId?: string | null };
      };
    };
    plan.resources = {
      ...plan.resources,
      spaceKey: { state: 'VERIFIED', remoteId: 'key-gone' },
    };
    plan.steps = (plan.steps ?? []).map((step) =>
      step.stepKey === 'WK_SPACE'
        ? { ...step, errorCode: 'WAIT_SPACE' }
        : step.stepKey === 'WK_KEY'
          ? { ...step, state: 'VERIFIED', errorCode: undefined }
          : step,
    );
    await harness.database
      .connection()
      .query.updateTable('enterprisePortalMemberInitRuns')
      .set({ plan: JSON.stringify(plan), updatedAt: new Date() })
      .where('id', '=', run.runId)
      .execute();
    const reconciled = await harness.services.memberInit.reconcile(
      run.runId,
      'admin-1',
    );
    expect(stepOf(reconciled, 'WK_KEY')?.state).toBe('UNKNOWN');
    expect(stepOf(reconciled, 'WK_KEY')?.errorCode).toBe('REMOTE_UNKNOWN');
    expect(stepOf(reconciled, 'WK_SPACE')?.state).toBe('VERIFIED');
    expect(stepOf(reconciled, 'WK_SPACE')?.errorCode).toBeUndefined();
  });

  it('does not verify a listed space key without a sealed secret', async () => {
    const { harness } = await seedPortal({
      spaceKeys: [
        {
          id: 'k-managed',
          name: 'portal-retrieve',
          full_access: false,
          capabilities: ['retrieve'],
          status: 'active',
        },
      ],
    });
    opened.push(harness);
    const run = await harness.services.memberInit.apply({
      actorId: 'admin-1',
      appCode: 'octop',
      casdoorUserId: LOCATOR,
      mode: 'resourcesOnly',
      idemKey: randomUUID(),
    });
    const stored = await harness.database
      .connection()
      .query.selectFrom('enterprisePortalMemberInitRuns')
      .select(['plan'])
      .where('id', '=', run.runId)
      .executeTakeFirst();
    const plan = JSON.parse(String(stored?.plan ?? '{}')) as {
      steps?: Array<{ stepKey: string; errorCode?: string; state: string }>;
      resources?: {
        spaceKey?: {
          state?: string;
          remoteId?: string | null;
          errorCode?: string;
        };
      };
    };
    plan.resources = {
      ...plan.resources,
      spaceKey: {
        state: 'BLOCKED',
        remoteId: 'k-managed',
        errorCode: 'SECRET_UNAVAILABLE',
      },
    };
    plan.steps = (plan.steps ?? []).map((step) =>
      step.stepKey === 'WK_KEY'
        ? {
            ...step,
            state: 'BLOCKED',
            errorCode: 'SECRET_UNAVAILABLE',
          }
        : step,
    );
    await harness.database
      .connection()
      .query.updateTable('enterprisePortalMemberInitRuns')
      .set({ plan: JSON.stringify(plan), updatedAt: new Date() })
      .where('id', '=', run.runId)
      .execute();
    const reconciled = await harness.services.memberInit.reconcile(
      run.runId,
      'admin-1',
    );
    expect(stepOf(reconciled, 'WK_KEY')?.state).not.toBe('VERIFIED');
    expect(stepOf(reconciled, 'WK_KEY')?.errorCode).toBe('SECRET_UNAVAILABLE');
  });

  it('verifies a listed space key using this space sealed binding', async () => {
    const { harness } = await seedPortal({
      spaceKeys: [
        {
          id: 'k-managed',
          name: 'portal-retrieve',
          full_access: false,
          capabilities: ['retrieve'],
          status: 'active',
        },
      ],
    });
    opened.push(harness);
    const run = await harness.services.memberInit.apply({
      actorId: 'admin-1',
      appCode: 'octop',
      casdoorUserId: LOCATOR,
      mode: 'resourcesOnly',
      idemKey: randomUUID(),
    });
    const space = await harness.database
      .connection()
      .query.selectFrom('enterprisePortalWeKnoraSpaceBindings')
      .select(['id'])
      .where('targetTenantId', '=', HOME_TENANT)
      .executeTakeFirst();
    expect(space?.id).toBeTruthy();
    await insertSealedSpaceKey(harness, String(space?.id), 'k-managed');
    await patchSpaceKey(harness, run.runId, {
      state: 'VERIFIED',
      remoteId: 'k-managed',
    });
    const reconciled = await harness.services.memberInit.reconcile(
      run.runId,
      'admin-1',
    );
    expect(stepOf(reconciled, 'WK_KEY')?.state).toBe('VERIFIED');
    expect(stepOf(reconciled, 'WK_KEY')?.errorCode).toBeUndefined();
  });

  it('does not verify a listed key sealed for another space', async () => {
    const { harness } = await seedPortal({
      spaceKeys: [
        {
          id: 'k-managed',
          name: 'portal-retrieve',
          full_access: false,
          capabilities: ['retrieve'],
          status: 'active',
        },
      ],
    });
    opened.push(harness);
    const run = await harness.services.memberInit.apply({
      actorId: 'admin-1',
      appCode: 'octop',
      casdoorUserId: LOCATOR,
      mode: 'resourcesOnly',
      idemKey: randomUUID(),
    });
    await insertSealedSpaceKey(harness, randomUUID(), 'k-managed');
    await patchSpaceKey(harness, run.runId, {
      state: 'VERIFIED',
      remoteId: 'k-managed',
    });
    const reconciled = await harness.services.memberInit.reconcile(
      run.runId,
      'admin-1',
    );
    expect(stepOf(reconciled, 'WK_KEY')?.state).not.toBe('VERIFIED');
    expect(stepOf(reconciled, 'WK_KEY')?.errorCode).toBe('SECRET_UNAVAILABLE');
  });
});

async function insertSealedSpaceKey(
  harness: PortalHarness,
  spaceId: string,
  remoteId: string,
): Promise<void> {
  const now = new Date();
  await harness.database
    .connection()
    .query.insertInto('enterprisePortalWeKnoraResourceBindings')
    .values({
      id: randomUUID(),
      spaceId,
      slot: 'space-api-key',
      type: 'space-api-key',
      purposes: JSON.stringify(['retrieve']),
      managedFields: JSON.stringify(['full_access', 'capabilities']),
      lastApplied: null,
      observedHash: null,
      scope: JSON.stringify({
        name: 'portal-retrieve',
        full_access: false,
        capabilities: ['retrieve'],
      }),
      leaseOwner: null,
      leaseUntil: null,
      fence: 0,
      rev: 1,
      remoteId,
      sealed: 'sealed-space-key',
      keyVersion: 1,
      state: 'VERIFIED',
      verifiedAt: now,
      createdAt: now,
      updatedAt: now,
    })
    .execute();
}

async function patchSpaceKey(
  harness: PortalHarness,
  runId: string,
  spaceKey: { readonly state: string; readonly remoteId: string },
): Promise<void> {
  const stored = await harness.database
    .connection()
    .query.selectFrom('enterprisePortalMemberInitRuns')
    .select(['plan'])
    .where('id', '=', runId)
    .executeTakeFirst();
  const plan = JSON.parse(String(stored?.plan ?? '{}')) as {
    steps?: Array<{ stepKey: string; errorCode?: string; state: string }>;
    resources?: {
      spaceKey?: { state?: string; remoteId?: string | null };
    };
  };
  plan.resources = {
    ...plan.resources,
    spaceKey,
  };
  plan.steps = (plan.steps ?? []).map((step) =>
    step.stepKey === 'WK_KEY'
      ? { ...step, state: spaceKey.state, errorCode: undefined }
      : step,
  );
  await harness.database
    .connection()
    .query.updateTable('enterprisePortalMemberInitRuns')
    .set({ plan: JSON.stringify(plan), updatedAt: new Date() })
    .where('id', '=', runId)
    .execute();
}

async function insertReservation(
  harness: PortalHarness,
  input: {
    readonly status: 'PENDING' | 'FAILED';
    readonly locator: string;
    readonly createdAt: Date;
    readonly leaseUntil?: Date | null;
    readonly idemKey?: string;
    readonly requestHash?: string;
  },
): Promise<void> {
  const runId = randomUUID();
  await harness.database
    .connection()
    .query.insertInto('enterprisePortalMemberInitRuns')
    .values({
      id: runId,
      kind: 'apply',
      actorId: 'admin-1',
      appCode: 'octop',
      memberId: null,
      parentRunId: null,
      planId: runId,
      plan: JSON.stringify({
        locator: input.locator,
        steps: [],
        effects: {
          octopWrites: 0,
          issuedTokens: 0,
          userPosts: 0,
          spaceWrites: 0,
          keyWrites: 0,
          modelWrites: 0,
          defaultWrites: 0,
          probeCalls: 0,
          replayedOctopCreates: 0,
        },
      }),
      planHash: null,
      expiresAt: null,
      idemKey: input.idemKey ?? randomUUID(),
      requestHash: input.requestHash ?? randomUUID().replaceAll('-', ''),
      configRevision: '0',
      operationId: null,
      status: input.status,
      errorCode: input.status === 'FAILED' ? 'REMOTE_UNKNOWN' : null,
      leaseUntil: input.leaseUntil ?? null,
      fence: 0,
      createdAt: input.createdAt,
      updatedAt: input.createdAt,
    })
    .execute();
}
