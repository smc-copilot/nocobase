import { describe, expect, it } from 'vitest';
import {
  configureEmployeeModels,
  reconcileEmployeeModels,
} from '../../server/services/member-initialization/models.js';
import type { WeKnoraInitClient } from '../../server/services/weknora/init-client.js';

const names = {
  chat: 'deepseek-flash',
  vision: 'deepseek-flash',
  embedding: 'qwen3-vl-embedding',
  rerank: 'qwen3.7-text-rerank',
};
const input = {
  tenantId: '17',
  employeeKey: 'employee-fixture',
  modelBaseUrl: 'https://models.example/v1',
  names,
};
const defaults = {
  chat_model_id: '',
  vlm_model_id: '',
  embedding_model_id: '',
  rerank_model_id: '',
  utility_model_id: 'utility-1',
  asr_model_id: 'asr-2',
};
type Row = Record<string, unknown>;
function json(body: unknown, status = 200) {
  return { status, headers: { 'content-type': 'application/json' }, body };
}
function stored(id: string, data: Row): Row {
  const params = { ...(data.parameters as Row) };
  delete params.api_key;
  return {
    description: '',
    ...data,
    parameters: params,
    id,
    tenant_id: 17,
    is_builtin: false,
    status: 'active',
    credentials: { api_key: { configured: true } },
  };
}
function fixture() {
  const calls: { method: string; path: string; body: Row; tenantId: string }[] =
    [];
  const rows = new Map<string, Row>();
  const state = {
    defaults: { ...defaults } as Row,
    intercept: undefined as
      | ((method: string, path: string) => ReturnType<typeof json> | undefined)
      | undefined,
  };
  const request = async (
    method: string,
    path: string,
    body: Row = {},
    tenantId: string,
  ) => {
    calls.push({ method, path, body, tenantId });
    const mocked = state.intercept?.(method, path);
    if (mocked) return mocked;
    if (path === '/models') {
      if (method === 'GET')
        return json({ success: true, data: [...rows.values()] });
      const id = `m-${rows.size + 1}`;
      rows.set(id, stored(id, body));
      return json({ success: true, data: rows.get(id) }, 201);
    }
    if (path.startsWith('/models/')) {
      const id = path.slice('/models/'.length);
      if (method === 'PUT') rows.set(id, stored(id, body));
      return json({ success: true, data: rows.get(id) });
    }
    if (path === '/tenants/kv/default-settings') {
      if (method === 'PUT') state.defaults = { ...body };
      return json({ success: true, data: { ...state.defaults } });
    }
    return json({}, 404);
  };
  const client = {
    principalKind: () => 'platformKey',
    get: request.bind(null, 'GET'),
    post: request.bind(null, 'POST'),
    put: request.bind(null, 'PUT'),
  } as unknown as WeKnoraInitClient;
  const shared = stored('m-1', {
    name: names.chat,
    display_name: 'Portal chat',
    description: 'Keep this description',
    type: 'KnowledgeQA',
    source: 'remote',
    parameters: {
      provider: 'generic',
      base_url: input.modelBaseUrl,
      supports_vision: false,
      context_window: 22000,
      extra_config: { remote_model_name: 'remote-alias' },
      custom_headers: { 'X-Trace': 'portal' },
    },
  });
  const seed = () => {
    rows.set('m-1', shared);
    return {
      ...input,
      known: [{ purpose: 'chat', name: names.chat, modelId: 'm-1' }],
    };
  };
  return { state, rows, calls, client, shared, seed };
}
describe('employee model configuration with a platform key', () => {
  it('creates three models for four uses and verifies stored defaults, with zero inference', async () => {
    const { client, calls, state } = fixture();
    const result = await configureEmployeeModels(client, input);
    expect(result).toMatchObject({
      createdModels: 3,
      modelWrites: 3,
      probeCalls: 0,
      sharedChatVision: true,
      chat: { modelId: 'm-1', verified: true },
      vision: { modelId: 'm-1', verified: true },
      defaults: { state: 'VERIFIED', verifiedCount: 4, defaultWrites: 1 },
    });
    expect(state.defaults).toEqual({
      ...defaults,
      chat_model_id: 'm-1',
      vlm_model_id: 'm-1',
      embedding_model_id: 'm-2',
      rerank_model_id: 'm-3',
    });
    expect(calls.every((c) => c.tenantId === '17')).toBe(true);
    expect(
      calls.filter((c) => c.method === 'POST').map((c) => c.body.type),
    ).toEqual(['KnowledgeQA', 'Embedding', 'Rerank']);
    expect(
      calls.find((c) => c.method === 'POST')?.body.parameters,
    ).toMatchObject({ supports_vision: true, api_key: input.employeeKey });
    expect(JSON.stringify(result)).not.toContain(input.employeeKey);
    const known = Object.keys(names).map((p) => ({
      purpose: p,
      name: names[p as keyof typeof names],
      modelId: result[p as keyof typeof names]?.modelId ?? null,
    }));
    calls.length = 0;
    const second = await configureEmployeeModels(client, { ...input, known });
    expect(second.defaults?.state).toBe('VERIFIED');
    expect(calls.every((c) => c.method === 'GET')).toBe(true);
  });
  it('uses a standalone VLLM when vision is distinct', async () => {
    const { client, calls } = fixture();
    const result = await configureEmployeeModels(client, {
      ...input,
      names: { ...names, vision: 'vlm' },
    });
    expect(result.modelWrites).toBe(4);
    expect(calls.filter((c) => c.method === 'POST')[1]?.body.type).toBe('VLLM');
  });
  it.each([401, 403, 500, 200])(
    'does not write on rejected or invalid list %i',
    async (status) => {
      const { client, calls, state } = fixture();
      state.intercept = () => json({ success: false }, status);
      const r = await configureEmployeeModels(client, input);
      expect(calls.map((c) => c.method)).toEqual(['GET']);
      expect(r.chat?.verified).toBe(false);
      expect(r.chat?.errorCode).toBe(
        status === 401
          ? 'WK_PLATFORM_KEY_INVALID'
          : status === 403
            ? 'WK_ACCESS_DENIED'
            : 'REMOTE_UNKNOWN',
      );
      expect(r.defaults?.state).not.toBe('VERIFIED');
    },
  );
  it('rejects a session client before dispatch', async () => {
    const { client, calls } = fixture();
    Object.assign(client, { principalKind: () => 'systemAdminSession' });
    const r = await configureEmployeeModels(client, input);
    expect(calls).toEqual([]);
    expect(r.chat?.verified).toBe(false);
  });
  it.each([
    'success-false',
    'missing-success',
    'missing-id',
    'wrong-id',
    'wrong-tenant',
    'null',
    'array',
    'string',
    'http',
    'unknown-credentials',
    'builtin',
    'wrong-type',
  ])('does not overwrite shared settings on %s', async (kind) => {
    const { client, state, calls, shared, seed } = fixture();
    const config = seed();
    const data = { ...shared };
    if (kind === 'missing-id') delete data.id;
    if (kind === 'wrong-id') data.id = 'm-2';
    if (kind === 'wrong-tenant') data.tenant_id = 88;
    if (kind === 'builtin') data.is_builtin = true;
    if (kind === 'wrong-type') data.type = 'Agent';
    if (kind === 'unknown-credentials') delete data.credentials;
    if (['array', 'null', 'string'].includes(kind))
      data.parameters = kind === 'array' ? [] : kind === 'null' ? null : 'bad';
    state.intercept = (_, path) =>
      path === '/models/m-1'
        ? json(
            {
              success:
                kind === 'missing-success'
                  ? undefined
                  : kind !== 'success-false',
              data,
            },
            kind === 'http' ? 500 : 200,
          )
        : undefined;
    const r = await configureEmployeeModels(client, config);
    expect(
      calls.filter((c) => c.method === 'PUT' && c.path === '/models/m-1'),
    ).toEqual([]);
    expect(r.vision?.verified).toBe(false);
    expect(r.defaults?.state).not.toBe('VERIFIED');
  });
  it('does not claim a same-name model based on its label', async () => {
    const { client, seed, calls } = fixture();
    seed();
    const r = await configureEmployeeModels(client, input);
    expect(r.chat?.errorCode).toBe('MODEL_CONFLICT');
    expect(
      calls.some((c) => c.method === 'PUT' && c.path === '/models/m-1'),
    ).toBe(false);
  });
  it('preserves parameters and description, leaves the credential untouched, and reads back', async () => {
    const { client, calls, shared, seed } = fixture();
    const r = await configureEmployeeModels(client, seed());
    const put = calls.find(
      (c) => c.method === 'PUT' && c.path === '/models/m-1',
    );
    expect(put?.body.parameters).toEqual({
      ...(shared.parameters as Row),
      supports_vision: true,
    });
    expect(put?.body.description).toBe(shared.description);
    expect(
      calls.filter((c) => c.method === 'GET' && c.path === '/models/m-1')
        .length,
    ).toBeGreaterThanOrEqual(2);
    expect(r.vision?.verified).toBe(true);
  });
  it.each(['bad-envelope', 'not-persisted', 'denied'])(
    'cannot claim vision after %s write',
    async (kind) => {
      const { client, state, shared, seed, calls } = fixture();
      state.intercept = (m, p) =>
        m === 'PUT' && p === '/models/m-1'
          ? json(
              { success: kind !== 'bad-envelope', data: shared },
              kind === 'denied' ? 403 : 200,
            )
          : undefined;
      const r = await configureEmployeeModels(client, seed());
      expect(r.vision?.verified).toBe(false);
      expect(r.defaults?.state).not.toBe('VERIFIED');
      if (kind === 'denied') expect(calls.at(-1)?.path).toBe('/models/m-1');
    },
  );
  it.each(['incomplete', 'false-success', 'no-persistence', 'forbidden'])(
    'does not report defaults success on %s',
    async (kind) => {
      const { client, calls, state } = fixture();
      state.intercept = (m, p) => {
        if (!p.endsWith('/default-settings')) return undefined;
        if (kind === 'incomplete')
          return json({ success: true, data: { chat_model_id: '' } });
        if (m !== 'PUT') return undefined;
        if (kind === 'forbidden') return json({}, 403);
        return json({
          success: kind !== 'false-success',
          data: state.defaults,
        });
      };
      const result = await configureEmployeeModels(client, input);
      expect(result.defaults.state).not.toBe('VERIFIED');
      expect(result.defaults.defaultWrites).toBe(kind === 'incomplete' ? 0 : 1);
      expect(calls.filter((c) => c.method === 'PUT')).toHaveLength(
        kind === 'incomplete' ? 0 : 1,
      );
    },
  );
  it('preserves manual defaults and detects concurrent edits', async () => {
    const { client, calls, state } = fixture();
    let reads = 0;
    state.intercept = (m, p) => {
      if (m === 'GET' && p.endsWith('/default-settings') && ++reads === 2)
        state.defaults.extra = 'concurrent';
      return undefined;
    };
    const r = await configureEmployeeModels(client, input);
    expect(r.defaults?.errorCode).toBe('DEFAULT_DRIFT');
    expect(calls.some((c) => c.method === 'PUT')).toBe(false);
  });
  it('does not overwrite a manual default', async () => {
    const { client, state } = fixture();
    state.defaults.chat_model_id = 'manual';
    const r = await configureEmployeeModels(client, input);
    expect(r.defaults?.state).not.toBe('VERIFIED');
    expect(state.defaults.chat_model_id).toBe('manual');
  });
  it.each([
    'chat_model_id',
    'vlm_model_id',
    'embedding_model_id',
    'rerank_model_id',
    'bad-envelope',
    'missing-field',
    'wrong-type',
    'no-id',
    'missing-model',
    'unchanged',
  ])('rechecks recorded settings read-only for %s', async (kind) => {
    const { client, state, rows, calls } = fixture();
    const r = await configureEmployeeModels(client, input);
    const known = Object.keys(names).map((p) => ({
      purpose: p,
      name: names[p as keyof typeof names],
      modelId: r[p as keyof typeof names]?.modelId ?? null,
    }));
    if (kind.endsWith('_id')) state.defaults[kind] = 'changed';
    if (kind === 'bad-envelope')
      state.intercept = (_, p) =>
        p.endsWith('default-settings')
          ? json({ success: false, data: state.defaults })
          : undefined;
    if (kind === 'missing-field') delete state.defaults.rerank_model_id;
    if (kind === 'wrong-type') state.defaults.vlm_model_id = 42;
    if (kind === 'no-id' && known[0]) known[0].modelId = null;
    if (kind === 'missing-model') rows.delete('m-2');
    calls.length = 0;
    const result = await reconcileEmployeeModels(client, {
      tenantId: input.tenantId,
      known,
      modelBaseUrl: input.modelBaseUrl,
    });
    expect(calls.every((c) => c.method === 'GET')).toBe(true);
    expect(result.defaults?.state).toBe(
      kind === 'unchanged'
        ? 'VERIFIED'
        : ['bad-envelope', 'missing-field', 'wrong-type', 'no-id'].includes(
              kind,
            )
          ? 'UNKNOWN'
          : 'BLOCKED',
    );
    if (kind.endsWith('_id')) expect(result.defaults?.verifiedCount).toBe(3);
  });
});
