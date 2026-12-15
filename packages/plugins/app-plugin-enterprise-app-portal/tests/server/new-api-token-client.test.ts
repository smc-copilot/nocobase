import { describe, expect, it } from 'vitest';

import { issueEmployeeToken } from '../../server/services/new-api/token-client.js';

const env = {
  NEW_API_BASE_URL: 'http://gateway.example',
  NEW_API_ACCESS_TOKEN: 'admin-token',
  NEW_API_USER_ID: '1',
};
const policy = {
  group: 'default',
  unlimited: false,
  quota: 1000,
  ttlDays: 30,
  allowedModels: ['chat'],
};

function json(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
}

describe('NEW-API employee token', () => {
  it('adopts the unique token when create returns success without an id', async () => {
    const calls: string[] = [];
    let searches = 0;
    let sealed = '';
    const result = await issueEmployeeToken(
      env,
      { name: 'p-employee', policy },
      async (url, init) => {
        const target = String(url);
        calls.push(`${init?.method ?? 'GET'} ${target}`);
        if (target.includes('/search')) {
          searches += 1;
          if (searches === 1)
            return json({ success: true, data: { items: [], total: 0 } });
          return json({
            success: true,
            data: { items: [{ id: 42, name: 'p-employee' }], total: 1 },
          });
        }
        if (target.endsWith('/api/token/')) {
          return json({ success: true, message: '' });
        }
        if (target.endsWith('/key')) {
          return json({ success: true, data: { key: 'sk-secret' } });
        }
        return json({ success: false });
      },
      (value) => {
        sealed = value;
        return 'sealed';
      },
    );
    expect(calls.filter((call) => call.startsWith('POST'))).toHaveLength(1);
    expect(sealed).toBe('sk-secret');
    expect(result).toMatchObject({
      state: 'VERIFIED',
      remoteId: '42',
      reused: false,
    });
    expect(result.sealed).toBe('sealed');
    expect(result.keyVersion).toBe(1);
  });

  it('does not claim a same-name token without ownership evidence', async () => {
    const result = await issueEmployeeToken(
      env,
      { name: 'p-employee', policy },
      async (url) => {
        if (String(url).includes('/search')) {
          return json({
            success: true,
            data: { items: [{ id: 7, name: 'p-employee' }], total: 1 },
          });
        }
        throw new Error('must not issue a second token');
      },
      () => 'sealed',
    );
    expect(result).toMatchObject({
      state: 'BLOCKED',
      errorCode: 'TOKEN_CONFLICT',
    });
  });

  it('does not issue a token when the same-name search fails', async () => {
    const result = await issueEmployeeToken(
      env,
      { name: 'p-employee', policy },
      async (url) => {
        if (String(url).includes('/search')) {
          return new Response('no', { status: 500 });
        }
        throw new Error('must not issue after a failed search');
      },
      () => 'sealed',
    );
    expect(result.state).toBe('UNKNOWN');
    expect(result.errorCode).toBe('REMOTE_UNKNOWN');
  });

  it('does not treat a full keyword page as proof that no token exists', async () => {
    const result = await issueEmployeeToken(
      env,
      { name: 'p-employee', policy },
      async (url) => {
        if (String(url).includes('/search')) {
          return json({
            success: true,
            data: {
              items: Array.from({ length: 20 }, (_, index) => ({
                id: index + 1,
                name: `other-${String(index)}`,
              })),
              total: 40,
            },
          });
        }
        throw new Error('must not issue after an incomplete search page');
      },
      () => 'sealed',
    );
    expect(result.state).toBe('UNKNOWN');
    expect(result.errorCode).toBe('REMOTE_UNKNOWN');
  });

  it('does not mark KEY VERIFIED when the secret cannot be retrieved', async () => {
    const result = await issueEmployeeToken(
      env,
      {
        name: 'p-employee',
        policy,
        existing: {
          externalTokenId: '42',
          sealed: null,
          keyVersion: null,
          tokenName: 'p-employee',
        },
      },
      async (url) => {
        if (String(url).endsWith('/key')) {
          return json({ success: true, data: {} });
        }
        return json({ success: true });
      },
      () => 'sealed',
    );
    expect(result.state).not.toBe('VERIFIED');
    expect(result.errorCode).toBe('SECRET_UNAVAILABLE');
  });
});
