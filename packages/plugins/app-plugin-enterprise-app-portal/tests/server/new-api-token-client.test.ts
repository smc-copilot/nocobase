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
    expect(
      calls.filter(
        (call) =>
          call.startsWith('POST') &&
          call.endsWith('/api/token/') &&
          !call.includes('/key'),
      ),
    ).toHaveLength(1);
    expect(sealed).toBe('sk-secret');
    expect(result).toMatchObject({
      state: 'VERIFIED',
      remoteId: '42',
      reused: false,
    });
    expect(result.sealed).toBe('sealed');
    expect(result.keyVersion).toBe(1);
  });

  it('adopts the unique same-name token and reads its key', async () => {
    const result = await issueEmployeeToken(
      env,
      { name: 'p-employee', policy },
      async (url, init) => {
        const target = String(url);
        if (target.includes('/search')) {
          return json({
            success: true,
            data: { items: [{ id: 7, name: 'p-employee' }], total: 1 },
          });
        }
        if (target.endsWith('/key') && init?.method === 'POST') {
          return json({ success: true, data: { key: 'sk-adopted' } });
        }
        return json({ success: false });
      },
      (value) => value,
    );
    expect(result).toMatchObject({
      state: 'VERIFIED',
      remoteId: '7',
      reused: true,
      sealed: 'sk-adopted',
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

  it('creates a never-expiring token for the CNY display amount', async () => {
    let posted: Record<string, unknown> | undefined;
    const result = await issueEmployeeToken(
      env,
      {
        name: 'ella.chen',
        policy: { ...policy, quota: 0, amountCny: 300, ttlDays: -1 },
      },
      async (url, init) => {
        const target = String(url);
        if (target.endsWith('/api/status')) {
          return json({
            success: true,
            data: {
              quota_per_unit: 500000,
              quota_display_type: 'CNY',
              usd_exchange_rate: 7.3,
              custom_currency_exchange_rate: 1,
            },
          });
        }
        if (target.includes('/search')) {
          return json({ success: true, data: { items: [], total: 0 } });
        }
        if (target.endsWith('/api/token/')) {
          posted = JSON.parse(String(init?.body)) as Record<string, unknown>;
          return json({ success: true, data: { id: 9, key: 'sk-new' } });
        }
        return json({ success: false });
      },
      () => 'sealed',
    );
    expect(posted).toMatchObject({
      name: 'ella.chen',
      unlimited_quota: false,
      remain_quota: 20547945,
      expired_time: -1,
    });
    expect(result).toMatchObject({ state: 'VERIFIED', remoteId: '9' });
  });
});
