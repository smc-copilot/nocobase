import { describe, expect, it } from 'vitest';

import { configureEmployeeModels } from '../../server/services/member-initialization/models.js';
import type { WeKnoraInitClient } from '../../server/services/weknora/init-client.js';

const names = {
  chat: 'deepseek-flash',
  vision: 'deepseek-flash',
  embedding: 'qwen3-vl-embedding',
  rerank: 'qwen3.7-text-rerank',
};

const catalogEnv = {
  NEW_API_MODEL_BASE_URL: 'http://models.example',
};

function json(
  body: unknown,
  status = 200,
): { status: number; headers: Record<string, string>; body: unknown } {
  return { status, headers: { 'content-type': 'application/json' }, body };
}

function fakeClient(
  handler: (
    method: string,
    path: string,
    body?: unknown,
  ) => { status: number; headers: Record<string, string>; body: unknown },
): WeKnoraInitClient {
  return {
    get: async (path: string) => handler('GET', path),
    post: async (path: string, body?: unknown) => handler('POST', path, body),
    put: async (path: string, body?: unknown) => handler('PUT', path, body),
  } as unknown as WeKnoraInitClient;
}

function catalogFetch(url: string | URL | Request): Promise<Response> {
  const target = String(url);
  if (target.endsWith('/models')) {
    return Promise.resolve(
      Response.json({
        data: Object.values(names).map((id) => ({ id })),
      }),
    );
  }
  if (target.endsWith('/chat/completions')) {
    return Promise.resolve(
      Response.json({
        choices: [{ message: { content: 'PORTAL_OK extra vision' } }],
      }),
    );
  }
  if (target.endsWith('/embeddings')) {
    return Promise.resolve(
      Response.json({
        data: [{ embedding: [1, 0] }, { embedding: [0, 1] }],
      }),
    );
  }
  if (target.endsWith('/rerank')) {
    return Promise.resolve(Response.json({ results: [{ index: 0 }] }));
  }
  return Promise.resolve(Response.json({}));
}

describe('configureEmployeeModels', () => {
  it('does not create models when the space list cannot be read', async () => {
    const posts: string[] = [];
    const result = await configureEmployeeModels(
      fakeClient((method, path) => {
        if (method === 'POST') posts.push(path);
        return json({ success: false }, 500);
      }),
      {
        tenantId: '17',
        employeeKey: 'sk-test',
        modelBaseUrl: 'http://models.example',
        names,
        probeEnabled: true,
        env: catalogEnv,
        fetchImpl: catalogFetch,
      },
    );
    expect(posts).toEqual([]);
    expect(result.chat.errorCode).toBe('REMOTE_UNKNOWN');
    expect(result.createdModels).toBe(0);
  });

  it('reports MODEL_CONFLICT for a same-name model of the wrong type', async () => {
    const posts: string[] = [];
    const result = await configureEmployeeModels(
      fakeClient((method, path) => {
        if (method === 'POST') posts.push(path);
        if (path === '/models') {
          return json({
            success: true,
            data: Object.values(names).map((name, index) => ({
              id: `m-${String(index)}`,
              name,
              type: 'Agent',
              source: 'remote',
              parameters: { base_url: 'http://models.example' },
            })),
          });
        }
        return json({ success: true, data: {} });
      }),
      {
        tenantId: '17',
        employeeKey: 'sk-test',
        modelBaseUrl: 'http://models.example',
        names,
        probeEnabled: true,
        env: catalogEnv,
        fetchImpl: catalogFetch,
      },
    );
    expect(posts).toEqual([]);
    expect(result.chat.errorCode).toBe('MODEL_CONFLICT');
  });

  it('merges existing parameters when enabling vision on a shared model', async () => {
    const puts: unknown[] = [];
    const result = await configureEmployeeModels(
      fakeClient((method, path, body) => {
        if (method === 'GET' && path === '/models') {
          return json({ success: true, data: [] });
        }
        if (method === 'POST' && path === '/models') {
          return json({ success: true, data: { id: 'm-chat' } }, 201);
        }
        if (method === 'GET' && path === '/models/m-chat') {
          return json({
            success: true,
            data: {
              id: 'm-chat',
              name: 'deepseek-flash',
              type: 'KnowledgeQA',
              source: 'remote',
              parameters: {
                provider: 'generic',
                base_url: 'http://models.example',
                temperature: 0.2,
              },
            },
          });
        }
        if (method === 'PUT') {
          puts.push(body);
          return json({ success: true, data: { id: 'm-chat' } });
        }
        if (path.includes('default-settings')) {
          return json({
            success: true,
            data: { utility_model_id: 'u', asr_model_id: 'a' },
          });
        }
        return json({ success: true, data: {} });
      }),
      {
        tenantId: '17',
        employeeKey: 'sk-test',
        modelBaseUrl: 'http://models.example',
        names,
        probeEnabled: true,
        env: catalogEnv,
        fetchImpl: catalogFetch,
      },
    );
    const visionPut = puts[0] as {
      parameters?: Record<string, unknown>;
    };
    expect(visionPut.parameters?.supports_vision).toBe(true);
    expect(visionPut.parameters?.temperature).toBe(0.2);
    expect(visionPut.parameters?.base_url).toBe('http://models.example');
    expect(result.vision.verified).toBe(true);
  });

  it('does not PUT a shared vision model when the current record cannot be read', async () => {
    const puts: unknown[] = [];
    const result = await configureEmployeeModels(
      fakeClient((method, path, body) => {
        if (method === 'PUT' && path.startsWith('/models/')) {
          puts.push(body);
          return json({ success: true, data: { id: 'm-chat' } });
        }
        if (method === 'GET' && path === '/models') {
          return json({ success: true, data: [] });
        }
        if (method === 'POST' && path === '/models') {
          return json({ success: true, data: { id: 'm-chat' } }, 201);
        }
        if (method === 'GET' && path === '/models/m-chat') {
          return json({ success: false }, 500);
        }
        if (path.includes('default-settings')) {
          return json({
            success: true,
            data: { utility_model_id: 'u', asr_model_id: 'a' },
          });
        }
        return json({ success: true, data: {} });
      }),
      {
        tenantId: '17',
        employeeKey: 'sk-test',
        modelBaseUrl: 'http://models.example',
        names,
        probeEnabled: true,
        env: catalogEnv,
        fetchImpl: catalogFetch,
      },
    );
    expect(puts).toEqual([]);
    expect(result.vision.verified).toBe(false);
    expect(result.vision.errorCode).toBe('REMOTE_UNKNOWN');
  });
});
