import { describe, expect, it } from 'vitest';
import {
  MemberInitializationService,
  type MemberInitRunView,
} from '../../server/services/member-initialization/service.js';
import type { WeKnoraInitClient } from '../../server/services/weknora/init-client.js';
import { resolveWeKnoraRuntime } from '../../server/services/weknora/runtime-config.js';

type Row = Record<string, unknown>;
type Deps = ConstructorParameters<typeof MemberInitializationService>;
const locator = 'org/employee01';
const subject = {
  id: 'subject',
  owner: 'org',
  name: 'employee01',
  email: 'employee@example.com',
  displayName: 'Example',
};
const user = {
  id: 'native',
  username: subject.name,
  email: subject.email,
  tenant_id: 17,
};
const key = {
  id: 'personal',
  name: 'portal-retrieve',
  full_access: false,
  capabilities: ['retrieve'],
  status: 'active',
  expires_at: '2099-01-01T00:00:00Z',
};
interface Options {
  platform?:
    | 'absent'
    | 'empty'
    | 'unapproved'
    | 'denied'
    | 'invalid'
    | 'timeout'
    | 'deniedDefaults';
  deniedSpace?: boolean;
  existingUser?: boolean;
  envOnly?: boolean;
  legacyPortalKey?: boolean;
  missingApiPlatformKey?: boolean;
  wrongBinding?: boolean;
  owner?: boolean;
  sealed?: string | null;
  issue?: boolean;
  legacyProbe?: boolean;
}

function fixture(options: Options = {}) {
  const requests: {
    method: string;
    path: string;
    host: string;
    tenant: string | null;
    authorization: string | null;
    platform: string | null;
    body: Row;
  }[] = [];
  const models = new Map<string, Row>();
  const runs: MemberInitRunView[] = [];
  const state = {
    defaults: {
      chat_model_id: '',
      vlm_model_id: '',
      embedding_model_id: '',
      rerank_model_id: '',
      utility_model_id: 'keep',
      asr_model_id: '',
    } as Row,
    revision: 1,
  };
  const instance = {
    id: 'instance',
    apiBaseUrl: 'https://wk.example.com',
    revision: 1,
    systemAdminCredentialRef: 'admin',
    platformApiKeyRef: options.legacyPortalKey
      ? 'WEKNORA_PORTAL_MODEL_KEY'
      : options.platform === 'absent'
        ? null
        : 'WK_PLATFORM',
  };
  const config = {
    memberInitialization: {
      enabled: true,
      allowModelProbe: options.legacyProbe === true,
    },
    weknora: {
      apiHostAllowlist: ['wk.example.com'],
      platformApiKeyRefs:
        options.platform === 'unapproved' || options.envOnly
          ? []
          : options.legacyPortalKey
            ? ['WEKNORA_PORTAL_MODEL_KEY']
            : ['WK_PLATFORM'],
      systemAdminCredentialRefs: [
        { name: 'admin', emailEnv: 'WK_MAIL', passwordEnv: 'WK_PASSWORD' },
      ],
    },
  } as ReturnType<Deps[1]>;
  const env = {
    MEMBER_INIT_WEKNORA_INSTANCE_ID: 'instance',
    WEKNORA_API_HOST: 'https://wk.example.com',
    WEKNORA_API_USERNAME: 'admin@example.com',
    WEKNORA_API_PASSWORD: 'password-fixture',
    WEKNORA_API_PLATFORM_KEY:
      options.missingApiPlatformKey || options.platform === 'empty'
        ? ''
        : 'platform-fixture',
    WEKNORA_PORTAL_MODEL_KEY: 'legacy-fixture',
    WEKNORA_DECOY_PLATFORM_KEY: 'decoy-fixture',
    WK_MAIL: 'admin@example.com',
    WK_PASSWORD: 'password-fixture',
    WK_PLATFORM: 'stored-ref-fixture',
    WEKNORA_SPACE_KEY_TTL_DAYS: '30',
    NEW_API_MODEL_BASE_URL: 'https://gateway.example.com/v1',
    NEW_API_MODEL_CHAT: 'chat-1',
    NEW_API_MODEL_VISION: 'chat-1',
    NEW_API_MODEL_EMBEDDING: 'embed-1',
    NEW_API_MODEL_RERANK: 'rerank-1',
    NEW_API_BASE_URL: 'https://gateway.example.com',
    NEW_API_USER_ID: '1',
    NEW_API_ACCESS_TOKEN: 'issuer-fixture',
    NEW_API_TOKEN_GROUP: 'default',
    NEW_API_MODEL_AMOUNT: '500',
  };
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input);
    const path = url.pathname;
    const method = init?.method ?? 'GET';
    const headers = new Headers(init?.headers);
    const body = JSON.parse(String(init?.body ?? '{}')) as Row;
    requests.push({
      path,
      method,
      host: url.host,
      body,
      tenant: headers.get('X-Tenant-ID'),
      platform: headers.get('X-API-Key'),
      authorization: headers.get('authorization'),
    });
    const ok = (data: unknown, status = 200) =>
      Response.json({ success: true, data }, { status });
    if (url.host === 'gateway.example.com') {
      if (path === '/api/status')
        return ok({
          quota_per_unit: 500000,
          quota_display_type: 'CNY',
          usd_exchange_rate: 7,
        });
      if (path === '/api/user/self/groups') return ok(['default']);
      if (path === '/api/token/search') return ok({ items: [], total: 0 });
      if (path === '/api/token/') return ok({ id: 1, key: 'employee-fixture' });
      throw new Error('unapproved model call');
    }
    if (path === '/api/v1/auth/login')
      return Response.json({ success: true, token: 'admin-fixture' });
    if (path === '/api/v1/auth/me')
      return ok({
        user: {
          id: options.owner ? user.id : 'admin',
          is_system_admin: true,
          can_access_all_tenants: true,
        },
      });
    if (path === '/api/v1/system/admin/users')
      return Response.json({
        users: options.existingUser ? [user] : [],
        has_more: false,
      });
    if (path === '/api/v1/system/admin/users/status') return ok({});
    if (path === '/api/v1/system/admin/users/create') return ok(user, 201);
    if (path === '/api/v1/tenants/current')
      return ok({ id: 17 }, options.deniedSpace ? 403 : 200);
    if (path === '/api/v1/tenants/17/members')
      return ok({
        members: [{ user_id: user.id, role: 'owner', status: 'active' }],
        total: 1,
        page: 1,
        page_size: 100,
      });
    if (path === '/api/v1/tenants/17/api-keys') return ok([key]);
    if (path === '/api/v1/models') {
      if (options.platform === 'invalid') return ok({}, 401);
      if (options.platform === 'denied') return ok({}, 403);
      if (options.platform === 'timeout')
        throw new Error('mock transport failure');
      if (method === 'GET') return ok([...models.values()]);
      const id = 'model-' + String(models.size + 1);
      const parameters = { ...(body.parameters as Row) };
      delete parameters.api_key;
      const row = {
        ...body,
        parameters,
        id,
        tenant_id: 17,
        status: 'active',
        is_builtin: false,
        description: '',
        credentials: { api_key: { configured: true } },
      };
      models.set(id, row);
      return ok(row, 201);
    }
    if (path.startsWith('/api/v1/models/') && method === 'GET')
      return ok(models.get(path.split('/').at(-1) ?? ''));
    if (path === '/api/v1/tenants/kv/default-settings') {
      if (options.platform === 'deniedDefaults') return ok({}, 403);
      if (method === 'PUT') state.defaults = body;
      return ok(state.defaults);
    }
    throw new Error('Unexpected request');
  };
  const history = {
    selectFrom: (table: string) => {
      if (table !== 'enterprisePortalMemberInitRuns')
        throw new Error('Unexpected table');
      return history;
    },
    select: () => history,
    where: () => history,
    orderBy: () => history,
    execute: async () =>
      runs
        .slice()
        .reverse()
        .map((view) => ({ plan: JSON.stringify(view) })),
  };
  const service = new MemberInitializationService(
    (() => ({ connection: () => ({ query: history }) })) as unknown as Deps[0],
    () => config,
    () => env,
    {} as Deps[3],
    {
      listAuthorizedEmployees: async () => [{ casdoorUserId: locator }],
    } as unknown as Deps[4],
    { findUser: async () => subject } as unknown as Deps[5],
    {
      runtime: () => resolveWeKnoraRuntime(config),
      getInstanceById: async () =>
        options.envOnly ? undefined : { ...instance, revision: state.revision },
      beginRemoteWrite: () => ({ release: () => undefined }),
    } as unknown as Deps[6],
    fetchImpl,
    async () => [{ address: '93.184.216.34', family: 4 }],
    () => ({ sealed: 'employee-sealed', keyVersion: 1 }),
    (value) => {
      if (value === 'employee-sealed') return 'employee-fixture';
      if (value === 'space-sealed') return 'space-fixture';
      throw new Error('invalid');
    },
  );
  // Substitute persistence and directory services only. Keep the production
  // clients, credential resolution, tenant verification, executor and reconcile.
  Object.assign(service, {
    upsertMember: async () => ({ id: 'member' }),
    loadUserBinding: async () => null,
    loadModelKey: async () =>
      options.issue ? null : { state: 'VERIFIED', sealed: 'employee-sealed' },
    upsertModelKey: async () => undefined,
    upsertWeKnoraBinding: async () => 'user-binding',
    upsertWeKnoraSpace: async () => 'space-binding',
    loadWeKnoraBinding: async () => ({
      instanceId: instance.id,
      weknoraUserId: user.id,
      email: subject.email,
      spaceId: options.wrongBinding ? '18' : '17',
    }),
    loadSpaceKeyBinding: async () => ({
      remoteId: key.id,
      sealed: options.sealed ?? null,
      keyVersion: 1,
    }),
    findSpaceBindingId: async () => 'space-binding',
    recordStepIntent: async () => undefined,
    persist: async (view: MemberInitRunView) => {
      runs.push(view);
    },
    getRun: async () => runs.at(-1),
  });
  const internal = service as unknown as {
    run(input: Row): Promise<MemberInitRunView>;
    modelClient(inst: Row, tenant: string): WeKnoraInitClient;
  };
  const run = () =>
    internal.run({
      actorId: 'operator',
      appCode: 'app',
      casdoorUserId: locator,
      mode: 'resourcesOnly',
      kind: 'apply',
      write: true,
      idemKey: null,
    });
  return {
    service,
    run,
    requests,
    models,
    state,
    runs,
    client: () => internal.modelClient(instance, '17'),
  };
}

function step(run: MemberInitRunView, key: string) {
  return run.steps.find((s) => s.stepKey === key);
}
function isConfig(path: string) {
  return (
    path.startsWith('/api/v1/models') || path.endsWith('/default-settings')
  );
}
describe('Portal admin and platform credential separation', () => {
  it.each([false, true])(
    'configures after account initialization without inference, legacy switch %s',
    async (legacyProbe) => {
      const f = fixture({
        legacyProbe,
        existingUser: legacyProbe,
        issue: !legacyProbe,
      });
      const run = await f.run();
      expect(step(run, 'WK_USER')?.state).toBe('VERIFIED');
      expect(run.effects.userPosts).toBe(legacyProbe ? 0 : 1);
      expect(step(run, 'WK_SPACE')?.state).toBe('VERIFIED');
      expect(step(run, 'WK_KEY')?.errorCode).toBe('WAIT_OWNER');
      expect(step(run, 'KEY')?.state).toBe('VERIFIED');
      expect(step(run, 'CATALOG')?.state).toBe('SKIPPED');
      expect(run.resources?.defaults.verifiedCount).toBe(4);
      expect(run.effects).toMatchObject({
        probeCalls: 0,
        modelWrites: 3,
        defaultWrites: 1,
        octopWrites: 0,
      });
      expect(run.status).toBe('PARTIAL');
      expect(JSON.stringify(f.runs)).not.toMatch(
        /platform-fixture|stored-ref-fixture|legacy-fixture|admin-fixture|employee-fixture|password-fixture/u,
      );
      for (const req of f.requests) {
        if (req.host === 'gateway.example.com') {
          expect(req.path).toMatch(
            /^\/api\/(user\/self\/groups|token\/search|status|token\/)$/u,
          );
          expect(req.platform).toBeNull();
        } else if (isConfig(req.path)) {
          expect(req.tenant).toBe('17');
          expect(req.platform).toBe('platform-fixture');
          expect(req.authorization).toBeNull();
          expect(JSON.stringify(req.body)).not.toContain('platform-fixture');
          if (req.method === 'POST')
            expect((req.body.parameters as Row).api_key).toBe(
              'employee-fixture',
            );
        } else {
          expect(req.platform).toBeNull();
          expect(req.authorization).toBe(
            req.path.endsWith('/auth/login') ? null : 'Bearer admin-fixture',
          );
        }
      }
      expect(f.requests.some((r) => r.path.includes('/debug'))).toBe(false);
    },
  );
  it.each(['empty', 'invalid', 'denied', 'timeout'] as const)(
    'does not fall back to JWT on %s platform access',
    async (platform) => {
      const f = fixture({ platform });
      const run = await f.run();
      expect(step(run, 'WK_SPACE')?.state).toBe('VERIFIED');
      expect(step(run, 'MODEL_CHAT')?.errorCode).toBe(
        platform === 'invalid'
          ? 'WK_PLATFORM_KEY_INVALID'
          : platform === 'denied'
            ? 'WK_ACCESS_DENIED'
            : platform === 'timeout'
              ? 'REMOTE_UNKNOWN'
              : 'WK_PLATFORM_KEY_UNAVAILABLE',
      );
      expect(run.effects.modelWrites).toBe(0);
      const requests = f.requests.filter((r) => isConfig(r.path));
      expect(requests.length).toBe(platform === 'empty' ? 0 : 1);
      expect(
        requests.every(
          (r) => r.platform === 'platform-fixture' && !r.authorization,
        ),
      ).toBe(true);
      expect(
        f.requests.some(
          (r) =>
            r.platform === 'stored-ref-fixture' ||
            r.platform === 'legacy-fixture' ||
            r.platform === 'decoy-fixture',
        ),
      ).toBe(false);
    },
  );
  it('keeps env-only onboarding and reads WEKNORA_API_PLATFORM_KEY', async () => {
    const f = fixture({ envOnly: true });
    const run = await f.run();
    expect(run.resources?.defaults.state).toBe('VERIFIED');
    expect(
      f.requests.find((r) => r.path.endsWith('/users/create'))?.authorization,
    ).toBe('Bearer admin-fixture');
    expect(f.requests.find((r) => r.path.endsWith('/models'))?.platform).toBe(
      'platform-fixture',
    );
    expect(f.requests.some((r) => r.platform === 'decoy-fixture')).toBe(false);
    expect(
      (await f.service.reconcile(run.runId, 'operator')).resources?.defaults
        .state,
    ).toBe('VERIFIED');
  });
  it('reads WEKNORA_API_PLATFORM_KEY for env-only even when the refs list is empty', async () => {
    const f = fixture({ envOnly: true, platform: 'unapproved' });
    const run = await f.run();
    expect(run.resources?.defaults.state).toBe('VERIFIED');
    expect(f.requests.find((r) => r.path.endsWith('/models'))?.platform).toBe(
      'platform-fixture',
    );
    expect(f.requests.some((r) => r.platform === 'decoy-fixture')).toBe(false);
  });
  it('reads WEKNORA_API_PLATFORM_KEY when WEKNORA_PLATFORM_API_KEY_REFS is empty', async () => {
    const f = fixture({ platform: 'unapproved' });
    const run = await f.run();
    expect(run.resources?.defaults.state).toBe('VERIFIED');
    expect(f.requests.find((r) => r.path.endsWith('/models'))?.platform).toBe(
      'platform-fixture',
    );
  });
  it('reads WEKNORA_API_PLATFORM_KEY even when the stored ref names another approved variable', async () => {
    const f = fixture();
    const run = await f.run();
    expect(run.resources?.defaults.state).toBe('VERIFIED');
    const config = f.requests.filter((r) => isConfig(r.path));
    expect(config.length).toBeGreaterThan(0);
    expect(config.every((r) => r.platform === 'platform-fixture')).toBe(true);
    expect(
      f.requests.some(
        (r) =>
          r.platform === 'stored-ref-fixture' ||
          r.platform === 'legacy-fixture' ||
          r.platform === 'decoy-fixture',
      ),
    ).toBe(false);
  });
  it('does not fall back to a stored ref env when WEKNORA_API_PLATFORM_KEY is empty', async () => {
    const f = fixture({ missingApiPlatformKey: true });
    const run = await f.run();
    expect(run.resources?.weknoraSpace.state).toBe('VERIFIED');
    expect(step(run, 'MODEL_CHAT')?.errorCode).toBe(
      'WK_PLATFORM_KEY_UNAVAILABLE',
    );
    expect(f.requests.filter((r) => r.platform)).toHaveLength(0);
  });
  it('does not guess another env var when WEKNORA_API_PLATFORM_KEY is empty', async () => {
    const f = fixture({ envOnly: true, missingApiPlatformKey: true });
    const run = await f.run();
    expect(run.resources?.weknoraSpace.state).toBe('VERIFIED');
    expect(step(run, 'MODEL_CHAT')?.errorCode).toBe(
      'WK_PLATFORM_KEY_UNAVAILABLE',
    );
    expect(f.requests.filter((r) => r.platform)).toHaveLength(0);
  });
  it('uses WEKNORA_API_PLATFORM_KEY when the stored instance has no platformApiKeyRef', async () => {
    const f = fixture({ platform: 'absent', existingUser: true });
    const run = await f.run();
    expect(run.resources?.defaults.state).toBe('VERIFIED');
    expect(f.requests.find((r) => r.path.endsWith('/models'))?.platform).toBe(
      'platform-fixture',
    );
    expect(
      (await f.service.reconcile(run.runId, 'operator')).resources?.defaults
        .state,
    ).toBe('VERIFIED');
    expect((await f.service.weknoraResource(locator)).models.chat).toEqual([
      { id: 'model-1', name: 'chat-1' },
    ]);
  });
  it('uses WEKNORA_API_PLATFORM_KEY when the stored ref is still WEKNORA_PORTAL_MODEL_KEY', async () => {
    const f = fixture({ legacyPortalKey: true });
    const run = await f.run();
    expect(run.resources?.defaults.state).toBe('VERIFIED');
    expect(f.requests.find((r) => r.path.endsWith('/models'))?.platform).toBe(
      'platform-fixture',
    );
    expect(f.requests.some((r) => r.platform === 'decoy-fixture')).toBe(false);
    expect(
      (await f.service.reconcile(run.runId, 'operator')).resources?.defaults
        .state,
    ).toBe('VERIFIED');
  });
  it('uses recorded ids on repeat apply and uses the platform key on resource detail', async () => {
    const f = fixture({ existingUser: true });
    const run = await f.run();
    expect(run.resources?.defaults.verifiedCount).toBe(4);
    f.requests.length = 0;
    const again = await f.run();
    expect(again.resources?.defaults.verifiedCount).toBe(4);
    expect(again.effects).toMatchObject({
      modelWrites: 0,
      defaultWrites: 0,
      probeCalls: 0,
      issuedTokens: 0,
      userPosts: 0,
    });
    f.requests.length = 0;
    const detail = await f.service.weknoraResource(locator);
    expect(detail.models.chat).toEqual([{ id: 'model-1', name: 'chat-1' }]);
    expect(detail.models.vision).toEqual(detail.models.chat);
    expect(f.requests.filter((r) => isConfig(r.path))).toEqual([
      expect.objectContaining({
        method: 'GET',
        tenant: '17',
        authorization: null,
        platform: 'platform-fixture',
      }),
    ]);
    expect(
      f.requests.find((r) => r.path.endsWith('/admin/users'))?.authorization,
    ).toBe('Bearer admin-fixture');
  });
  it('keeps account activation and deactivation on Admin JWT without a platform key', async () => {
    const f = fixture({ existingUser: true, platform: 'absent' });
    for (const active of [false, true]) {
      expect(await f.service.setWeKnoraActive(locator, active)).toEqual({
        active,
      });
    }
    const writes = f.requests.filter((r) => r.path.endsWith('/users/status'));
    expect(writes).toEqual(
      [false, true].map((active) =>
        expect.objectContaining({
          method: 'POST',
          authorization: 'Bearer admin-fixture',
          platform: null,
          body: { user_id: user.id, is_active: active },
        }),
      ),
    );
    expect(f.requests.some((r) => isConfig(r.path))).toBe(false);
  });

  it('reads per-purpose default markers without an extra settings request', async () => {
    const f = fixture({ existingUser: true });
    await f.run();
    f.requests.length = 0;
    const shared = f.models.get('model-1');
    if (!shared) throw new Error('expected a shared model');
    shared.default_for = ['KnowledgeQA'];
    const detail = await f.service.weknoraResource(locator);
    expect(detail.models.chat).toEqual([
      { id: 'model-1', name: 'chat-1', isDefault: true },
    ]);
    expect(detail.models.vision).toEqual([{ id: 'model-1', name: 'chat-1' }]);
    expect(
      f.requests.filter((r) => isConfig(r.path)).map((r) => r.path),
    ).toEqual(['/api/v1/models']);
    expect(JSON.stringify(detail)).not.toContain('fixture');
  });
  it('does not display rows for a different tenant or malformed entries as an empty list', async () => {
    const f = fixture({ existingUser: true });
    f.models.set('unexpected', {
      id: 'unexpected',
      tenant_id: 99,
      type: 'Embedding',
      name: 'foreign',
    });
    const wrong = await f.service.weknoraResource(locator);
    expect(wrong.errorCode).toBe('TARGET_MISMATCH');
    expect(wrong.models.embedding).toEqual([]);
    f.models.set('unexpected', { id: 'unexpected', tenant_id: 17 });
    expect((await f.service.weknoraResource(locator)).errorCode).toBe(
      'REMOTE_UNKNOWN',
    );
  });
  it('keeps the original account result when model detail access is denied', async () => {
    const f = fixture({ existingUser: true, platform: 'denied' });
    const detail = await f.service.weknoraResource(locator);
    expect(detail.active).toBe(true);
    expect(detail.errorCode).toBe('WK_ACCESS_DENIED');
    expect(f.requests.filter((r) => isConfig(r.path))).toEqual([
      expect.objectContaining({
        tenant: '17',
        platform: 'platform-fixture',
        authorization: null,
      }),
    ]);
  });
  it('does not query another space from a stale resource binding', async () => {
    const f = fixture({ existingUser: true, wrongBinding: true });
    const detail = await f.service.weknoraResource(locator);
    expect(detail.errorCode).toBe('TARGET_MISMATCH');
    expect(f.requests.some((r) => isConfig(r.path))).toBe(false);
  });

  it('reports a separate defaults permission error after model writes', async () => {
    const f = fixture({ platform: 'deniedDefaults' });
    const run = await f.run();
    expect(step(run, 'MODEL_CHAT')?.state).toBe('VERIFIED');
    expect(step(run, 'DEFAULTS')?.errorCode).toBe('WK_ACCESS_DENIED');
    expect(run.effects.defaultWrites).toBe(0);
  });
  it('does not attempt a platform request before verifying the employee space', async () => {
    const f = fixture({ deniedSpace: true });
    const run = await f.run();
    expect(step(run, 'WK_SPACE')?.errorCode).toBe('WK_ACCESS_DENIED');
    expect(step(run, 'MODEL_CHAT')?.errorCode).toBe('WAIT_SPACE');
    expect(f.requests.some((r) => r.platform !== null)).toBe(false);
  });
  it('limits platform calls to the original tenant, approved endpoints and revision', async () => {
    const f = fixture();
    const client = f.client();
    await expect(client.get('/models', undefined, '19')).rejects.toThrow();
    await expect(
      client.post('/system/admin/users/create', {}, '17'),
    ).rejects.toThrow();
    await expect(client.post('/models/debug', {}, '17')).rejects.toThrow();
    await expect(
      client.get('/tenants/17/api-keys', undefined, '17'),
    ).rejects.toThrow();
    f.state.revision++;
    await expect(client.get('/models', undefined, '17')).rejects.toThrow();
    expect(f.requests).toEqual([]);
  });
  it('reconciles reads with separate headers and cannot inherit prior success', async () => {
    const f = fixture({ owner: true, sealed: 'space-sealed' });
    const run = await f.run();
    expect(run.status).toBe('SUCCEEDED');
    const parent = f.runs[0];
    if (!parent?.resources) throw new Error('Missing parent fixture');
    Object.assign(parent.resources.spaceKey, { remoteId: null });
    f.state.defaults.vlm_model_id = 'manual';
    f.requests.length = 0;
    const check = await f.service.reconcile(run.runId, 'operator');
    expect(check.runId).not.toBe(run.runId);
    expect(check.status).toBe('UNKNOWN');
    expect(step(check, 'DEFAULTS')?.errorCode).toBe('VERIFY_MISMATCH');
    expect(check.resources?.defaults.verifiedCount).toBe(3);
    expect(step(check, 'WK_KEY')?.state).toBe('UNKNOWN');
    expect(check.resources?.spaceKey.state).toBe('UNKNOWN');
    expect(parent.resources?.defaults.state).toBe('VERIFIED');
    expect(f.requests.some((r) => r.path.endsWith('/api-keys'))).toBe(false);
    expect(
      f.requests.every(
        (r) => r.method === 'GET' || r.path.endsWith('/auth/login'),
      ),
    ).toBe(true);
    expect(
      f.requests
        .filter((r) => isConfig(r.path))
        .every(
          (r) =>
            r.platform === 'platform-fixture' &&
            r.tenant === '17' &&
            !r.authorization,
        ),
    ).toBe(true);
    expect(Object.values(check.effects).every((n) => n === 0)).toBe(true);
  });
  it.each([null, 'invalid', 'space-sealed'])(
    'checks the local sealed space credential (%s) separately',
    async (sealed) => {
      const f = fixture({ owner: true, sealed });
      const run = await f.run();
      expect(step(run, 'WK_KEY')?.state).toBe(
        sealed === 'space-sealed' ? 'VERIFIED' : 'BLOCKED',
      );
      const check = await f.service.reconcile(run.runId, 'operator');
      expect(step(check, 'WK_KEY')?.state).toBe(
        sealed === 'space-sealed' ? 'VERIFIED' : 'UNKNOWN',
      );
      expect(check.resources?.defaults.state).toBe('VERIFIED');
      expect(
        f.requests
          .filter((r) => r.path.endsWith('/api-keys'))
          .every(
            (r) => r.authorization === 'Bearer admin-fixture' && !r.platform,
          ),
      ).toBe(true);
    },
  );
});
