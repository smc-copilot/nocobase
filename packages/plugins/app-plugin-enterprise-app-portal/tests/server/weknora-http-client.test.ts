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

  it('sends platform API keys as X-API-Key and never as Bearer (isolation)', async () => {
    const headers: Record<string, string>[] = [];
    const client = new WeKnoraManagementClient(
      'https://wk.example.com',
      {
        kind: 'platformKey',
        ref: 'WEKNORA_PLATFORM_API_KEY',
        token: 'secret-token',
      },
      (async (_input, init) => {
        headers.push(Object.fromEntries(new Headers(init?.headers)));
        return Response.json({ success: true, data: { items: [] } });
      }) as typeof fetch,
      15_000,
    );
    await client.get('/tenants/all');
    expect(headers[0]?.['x-api-key'] ?? headers[0]?.['X-API-Key']).toBe(
      'secret-token',
    );
    expect(headers[0]?.authorization).toBeUndefined();
  });

  it('keeps the raw login token in private memory and does not send [redacted]', async () => {
    const authorizations: string[] = [];
    const client = new WeKnoraManagementClient(
      'https://wk.example.com',
      {
        kind: 'systemAdminSession',
        ref: 'weknora-sysadmin',
        email: 'admin@example.com',
        password: 'secret',
      },
      (async (input, init) => {
        const url = String(input);
        const headers = Object.fromEntries(new Headers(init?.headers));
        if (url.endsWith('/auth/login')) {
          return Response.json({
            success: true,
            token: 'real-access-token',
          });
        }
        authorizations.push(headers.authorization ?? '');
        return Response.json({ users: [] });
      }) as typeof fetch,
      15_000,
    );
    await expect(client.loginSystemAdmin()).resolves.toBe(true);
    await client.get('/system/admin/users');
    expect(authorizations).toEqual(['Bearer real-access-token']);
  });

  it('does not share mutable default headers across principals', async () => {
    const seen: { ref: string; apiKey?: string; authorization?: string }[] = [];
    const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const headers = Object.fromEntries(new Headers(init?.headers));
      seen.push({
        ref: String(input),
        apiKey: headers['x-api-key'] ?? headers['X-API-Key'],
        authorization: headers.authorization,
      });
      return Response.json({ ok: true });
    }) as typeof fetch;
    const platform = new WeKnoraManagementClient(
      'https://wk.example.com',
      {
        kind: 'platformKey',
        ref: 'WEKNORA_PLATFORM_API_KEY',
        token: 'platform-secret',
      },
      fetchImpl,
      15_000,
    );
    const admin = new WeKnoraManagementClient(
      'https://wk.example.com',
      {
        kind: 'systemAdminSession',
        ref: 'weknora-sysadmin',
        email: 'admin@example.com',
        password: 'secret',
      },
      fetchImpl,
      15_000,
    );
    await platform.get('/tenants/all');
    await admin.get('/system/admin/users');
    expect(seen[0]?.apiKey).toBe('platform-secret');
    expect(seen[0]?.authorization).toBeUndefined();
    expect(seen[1]?.apiKey).toBeUndefined();
    expect(seen[1]?.authorization).toBeUndefined();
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
