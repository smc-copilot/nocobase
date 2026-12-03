import { describe, expect, it } from 'vitest';

import { WeKnoraManagementClient } from '../../server/services/weknora/http-client.js';

describe('WeKnora multi-principal HTTP client (isolation)', () => {
  it('rejects redirects and does not forward credentials to another host', async () => {
    const seen: { url: string; redirect?: RequestRedirect }[] = [];
    const client = new WeKnoraManagementClient(
      'https://wk.example.com',
      {
        kind: 'platformKey',
        ref: 'WEKNORA_PLATFORM_API_KEY',
        token: 'secret-token',
      },
      (async (input, init) => {
        seen.push({
          url: String(input),
          redirect: init?.redirect,
        });
        return new Response(null, {
          status: 302,
          headers: { location: 'https://evil.test/steal' },
        });
      }) as typeof fetch,
      15_000,
    );
    await expect(client.get('/tenants/all')).rejects.toMatchObject({
      reason: 'WEKNORA_API_URL_NOT_ALLOWED',
    });
    expect(seen[0]?.redirect).toBe('manual');
    expect(seen[0]?.url).toBe('https://wk.example.com/api/v1/tenants/all');
  });

  it('does not mix a platform key with a system-admin login', async () => {
    const client = new WeKnoraManagementClient(
      'https://wk.example.com',
      {
        kind: 'platformKey',
        ref: 'WEKNORA_PLATFORM_API_KEY',
        token: 'secret-token',
      },
      (async () => new Response('ok', { status: 200 })) as typeof fetch,
      15_000,
    );
    await expect(client.loginSystemAdmin()).rejects.toMatchObject({
      reason: 'WEKNORA_PRINCIPAL_MISMATCH',
    });
  });

  it('classifies user, space, model, and share creates as write paths', () => {
    const client = new WeKnoraManagementClient(
      'https://wk.example.com',
      {
        kind: 'systemAdminSession',
        ref: 'weknora-sysadmin',
        email: 'admin@example.com',
        password: 'secret',
      },
      (async () => new Response('ok', { status: 200 })) as typeof fetch,
      15_000,
    );
    expect(client.isWritePath('/system/admin/users/create')).toBe(true);
    expect(client.isWritePath('/tenants')).toBe(true);
    expect(client.isWritePath('/models')).toBe(true);
    expect(client.isWritePath('/shares')).toBe(true);
    expect(client.isWritePath('/version')).toBe(false);
    expect(client.isWritePath('/auth/login')).toBe(false);
  });
});
