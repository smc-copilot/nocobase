import { describe, expect, it } from 'vitest';

import {
  findDirectoryUser,
  listTenantModels,
  setDirectoryUserActive,
} from '../../server/services/weknora/member-account.js';
import type { WeKnoraInitClient } from '../../server/services/weknora/init-client.js';
import { describeEmployeeToken } from '../../server/services/new-api/token-client.js';
import {
  MEMBER_RESOURCE_ROUTES,
  groupModels,
  maskSecret,
} from '../../server/services/member-initialization/resource-view.js';

describe('employee resource views', () => {
  it('keeps resource routes on the user, not an Octop application', () => {
    for (const route of MEMBER_RESOURCE_ROUTES) {
      expect(route.startsWith('/memberResources/users')).toBe(true);
      expect(route.includes('appCode')).toBe(false);
      expect(route.includes('applications')).toBe(false);
    }
    expect(MEMBER_RESOURCE_ROUTES).toContain(
      '/memberResources/users/:owner/:name/newApi/issue',
    );
    expect(MEMBER_RESOURCE_ROUTES).toContain(
      '/memberResources/users/:owner/:name/weknora/ensure',
    );
    expect(MEMBER_RESOURCE_ROUTES).toContain(
      '/memberResources/users/:owner/:name/weknora/models',
    );
    expect(MEMBER_RESOURCE_ROUTES[7]).toBe(
      '/memberResources/users/:owner/:name/weknora/knowledgeBases',
    );
  });

  it('masks a token without returning the original secret', () => {
    const secret = 'sk-abcdefghijklmnopqrstuvwxyz';
    const masked = maskSecret(secret);
    expect(masked.startsWith('sk-')).toBe(true);
    expect(masked.endsWith('wxyz')).toBe(true);
    expect(masked).not.toBe(secret);
    expect(masked.includes('abcdefghij')).toBe(false);
  });

  it('groups WeKnora models into the four read-only slots', () => {
    expect(
      groupModels([
        { id: '1', name: 'chat', type: 'KnowledgeQA' },
        { id: '2', name: 'see', type: 'VLLM' },
        { id: '3', name: 'embed', type: 'Embedding' },
        { id: '4', name: 'rank', type: 'Rerank' },
      ]),
    ).toEqual({
      chat: [{ id: '1', name: 'chat' }],
      vision: [{ id: '2', name: 'see' }],
      embedding: [{ id: '3', name: 'embed' }],
      rerank: [{ id: '4', name: 'rank' }],
    });
  });

  it('changes WeKnora account status without writing models', async () => {
    const calls: string[] = [];
    const client = {
      async get(path: string) {
        calls.push(`GET ${path}`);
        return {
          status: 200,
          headers: {},
          body: {
            success: true,
            data: [
              {
                id: 'user-1',
                username: 'smc',
                email: 'ella.chen@example.com',
                is_active: false,
              },
            ],
          },
        };
      },
      async post(path: string, json: unknown) {
        calls.push(`POST ${path}`);
        expect(json).toEqual({ user_id: 'user-1', is_active: false });
        return { status: 200, headers: {}, body: { success: true } };
      },
    } as unknown as WeKnoraInitClient;
    const updated = await setDirectoryUserActive(client, 'user-1', false);
    expect(updated).toEqual({ ok: true });
    expect(calls).toEqual(['POST /system/admin/users/status']);
    const reader = {
      async get(path: string) {
        calls.push(`GET ${path}`);
        return {
          status: 200,
          headers: {},
          body: {
            success: true,
            data: [{ id: 'm1', name: 'chat', type: 'KnowledgeQA' }],
          },
        };
      },
      async post() {
        throw new Error('listing models must not write');
      },
    } as unknown as WeKnoraInitClient;
    const listed = await listTenantModels(reader, '10019');
    expect(listed).toEqual({
      ok: true,
      models: [{ id: 'm1', name: 'chat', type: 'KnowledgeQA' }],
    });
    expect(calls.filter((call) => call.startsWith('POST'))).toEqual([
      'POST /system/admin/users/status',
    ]);
  });

  it('reads a directory user including a disabled account', async () => {
    const client = {
      async get() {
        return {
          status: 200,
          headers: {},
          body: {
            success: true,
            data: [
              {
                id: 'user-1',
                username: 'smc',
                email: 'ella.chen@example.com',
                is_active: false,
              },
            ],
          },
        };
      },
    } as unknown as WeKnoraInitClient;
    const found = await findDirectoryUser(client, 'user-1');
    expect(found.state).toBe('ok');
    if (found.state === 'ok') expect(found.user.disabled).toBe(true);
  });

  it('displays defaults per purpose including a shared model', () => {
    const grouped = groupModels([
      {
        id: 's',
        name: 'shared',
        type: 'KnowledgeQA',
        supportsVision: true,
        defaultFor: ['VLLM'],
      },
      { id: 'e', name: 'vector', type: 'Embedding', defaultFor: ['Embedding'] },
      { id: 'r', name: 'sort', type: 'Rerank', defaultFor: ['Rerank'] },
    ]);
    expect(grouped.chat[0]?.isDefault).toBeUndefined();
    for (const slot of ['vision', 'embedding', 'rerank'] as const)
      expect(grouped[slot][0]?.isDefault).toBe(true);
  });

  it('treats a gateway error in an HTTP 200 envelope as a failed read', async () => {
    const result = await describeEmployeeToken(
      {
        NEW_API_BASE_URL: 'https://example.test',
        NEW_API_ACCESS_TOKEN: 'fixture',
        NEW_API_USER_ID: '1',
      },
      'employee',
      async () =>
        Response.json({
          success: false,
          data: { items: [{ name: 'employee', model_limits: 'ignored' }] },
        }),
    );
    expect(result).toEqual({ ok: false, errorCode: 'REMOTE_UNKNOWN' });
  });

  it('does not attribute a replacement token with the same name to the stored key', async () => {
    const result = await describeEmployeeToken(
      {
        NEW_API_BASE_URL: 'https://example.test',
        NEW_API_ACCESS_TOKEN: 'fixture',
        NEW_API_USER_ID: '1',
      },
      'employee',
      async () =>
        Response.json({
          success: true,
          data: {
            items: [{ name: 'employee', id: 5, model_limits: 'foreign' }],
          },
        }),
      '3',
    );
    expect(result).toEqual({ ok: false, errorCode: 'TOKEN_CONFLICT' });
  });

  it('reads NEW-API model limits without returning the key', async () => {
    const result = await describeEmployeeToken(
      {
        NEW_API_BASE_URL: 'http://gateway.example',
        NEW_API_ACCESS_TOKEN: 'admin',
        NEW_API_USER_ID: '1',
      },
      'ella.chen',
      async () =>
        new Response(
          JSON.stringify({
            success: true,
            data: {
              items: [
                {
                  id: 9,
                  name: 'ella.chen',
                  key: 'sk-should-not-leak',
                  group: 'default',
                  model_limits: 'deepseek-flash,qwen3-vl-embedding',
                },
              ],
            },
          }),
          { status: 200 },
        ),
    );
    expect(result).toEqual({
      ok: true,
      group: 'default',
      models: ['deepseek-flash', 'qwen3-vl-embedding'],
    });
    expect(JSON.stringify(result).includes('sk-should-not-leak')).toBe(false);
  });
});
