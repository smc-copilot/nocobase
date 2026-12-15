import { describe, expect, it } from 'vitest';

import { WeKnoraInitClient } from '../../server/services/weknora/init-client.js';
import { WeKnoraManagementClient } from '../../server/services/weknora/http-client.js';
import type { WeKnoraInstanceRecord } from '../../server/services/weknora/instance-store.js';

const instance = {
  id: 'inst-1',
  managementEnabled: true,
  writeFrozen: false,
} as WeKnoraInstanceRecord;

const writeGuard = { beginRemoteWrite: () => ({ release() {} }) };

function systemAdmin() {
  return {
    kind: 'systemAdminSession' as const,
    ref: 'weknora-sysadmin',
    email: 'admin@example.com',
    password: 'secret',
  };
}

describe('WeKnora initialization client', () => {
  it('allows PUT and does not redact login tokens from the response body', async () => {
    const methods: string[] = [];
    const client = new WeKnoraInitClient(
      'https://wk.example.com',
      systemAdmin(),
      (async (url, init) => {
        methods.push(`${init?.method ?? 'GET'} ${String(url)}`);
        if (String(url).includes('/auth/login')) {
          return Response.json({ success: true, token: 'wk-session' });
        }
        return Response.json({ success: true, data: { id: 'm1' } });
      }) as typeof fetch,
      15_000,
      { writeGuard, instance },
    );
    await expect(client.loginSystemAdmin()).resolves.toBe(true);
    const put = await client.put('/models/m1', { name: 'chat' }, '17');
    expect(put.body).toEqual({ success: true, data: { id: 'm1' } });
    expect(methods.some((entry) => entry.startsWith('PUT '))).toBe(true);
  });

  it('rejects redirects and does not follow them', async () => {
    const client = new WeKnoraInitClient(
      'https://wk.example.com',
      systemAdmin(),
      (async (_url, init) => {
        expect(init?.redirect).toBe('manual');
        return new Response(null, {
          status: 302,
          headers: { location: 'https://evil.test/steal' },
        });
      }) as typeof fetch,
      15_000,
      { writeGuard, instance },
    );
    await expect(
      client.get('/tenants/current', undefined, '17'),
    ).rejects.toMatchObject({ reason: 'WEKNORA_API_URL_NOT_ALLOWED' });
  });

  it('leaves the check client classifying model writes as blocked', () => {
    const check = new WeKnoraManagementClient(
      'https://wk.example.com',
      systemAdmin(),
      (async () => Response.json({ success: true })) as typeof fetch,
      15_000,
    );
    expect(check.isWritePath('/models')).toBe(true);
    expect(check.isWritePath('/auth/login')).toBe(false);
  });
});
