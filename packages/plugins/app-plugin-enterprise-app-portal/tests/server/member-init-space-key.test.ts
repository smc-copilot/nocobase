import { describe, expect, it } from 'vitest';

import {
  issueDedicatedSpaceKey,
  spaceKeyListedState,
} from '../../server/services/member-initialization/space-key.js';
import { WeKnoraInitClient } from '../../server/services/weknora/init-client.js';
import type { WeKnoraInstanceRecord } from '../../server/services/weknora/instance-store.js';

const instance = {
  id: 'inst-1',
  managementEnabled: true,
  writeFrozen: false,
} as WeKnoraInstanceRecord;

const writeGuard = { beginRemoteWrite: () => ({ release() {} }) };

function clientFor(
  fetchImpl: typeof fetch,
): WeKnoraInitClient {
  return new WeKnoraInitClient(
    'https://wk.example.com',
    {
      kind: 'systemAdminSession',
      ref: 'weknora-sysadmin',
      email: 'admin@example.com',
      password: 'secret',
    },
    fetchImpl,
    15_000,
    { writeGuard, instance },
  );
}

describe('issueDedicatedSpaceKey', () => {
  it('does not create a key when the list request fails', async () => {
    const methods: string[] = [];
    const result = await issueDedicatedSpaceKey(
      clientFor(async (url, init) => {
        methods.push(`${init?.method ?? 'GET'} ${String(url)}`);
        return Response.json({ success: false }, { status: 500 });
      }),
      { tenantId: '17', policy: { coverage: 'dedicated', knowledgeBaseIds: [], ttlDays: 30 } },
    );
    expect(result).toMatchObject({
      state: 'UNKNOWN',
      errorCode: 'REMOTE_UNKNOWN',
    });
    expect(methods.some((entry) => entry.startsWith('POST '))).toBe(false);
  });

  it('does not reuse an unrelated or full-access key', async () => {
    const methods: string[] = [];
    const result = await issueDedicatedSpaceKey(
      clientFor(async (url, init) => {
        const method = init?.method ?? 'GET';
        methods.push(`${method} ${String(url)}`);
        if (method === 'GET') {
          return Response.json({
            success: true,
            data: [
              {
                id: 'k-full',
                name: 'portal-retrieve',
                full_access: true,
                capabilities: ['retrieve'],
              },
            ],
          });
        }
        return Response.json({
          success: true,
          data: { id: 'k-new', api_key: 'wk-space-secret' },
        });
      }),
      { tenantId: '17', policy: { coverage: 'dedicated', knowledgeBaseIds: [], ttlDays: 30 } },
    );
    expect(result).toMatchObject({
      state: 'VERIFIED',
      reused: false,
      remoteId: 'k-new',
    });
    expect(result.secret).toBe('wk-space-secret');
    expect(methods.some((entry) => entry.startsWith('POST '))).toBe(true);
  });

  it('reuses a dedicated retrieve-only key with the portal name', async () => {
    const methods: string[] = [];
    const result = await issueDedicatedSpaceKey(
      clientFor(async (url, init) => {
        methods.push(`${init?.method ?? 'GET'} ${String(url)}`);
        return Response.json({
          success: true,
          data: [
            {
              id: 'k-managed',
              name: 'portal-retrieve',
              full_access: false,
              capabilities: ['retrieve'],
              status: 'active',
              expires_at: '2099-01-01T00:00:00.000Z',
            },
          ],
        });
      }),
      { tenantId: '17', policy: { coverage: 'dedicated', knowledgeBaseIds: [], ttlDays: 30 } },
    );
    expect(result).toMatchObject({
      state: 'VERIFIED',
      reused: true,
      remoteId: 'k-managed',
    });
    expect(methods.some((entry) => entry.startsWith('POST '))).toBe(false);
    expect(result.secret).toBeUndefined();
  });

  it('does not issue another key when a dedicated key is expired', async () => {
    const methods: string[] = [];
    const result = await issueDedicatedSpaceKey(
      clientFor(async (url, init) => {
        methods.push(`${init?.method ?? 'GET'} ${String(url)}`);
        return Response.json({
          success: true,
          data: [
            {
              id: 'k-old',
              name: 'portal-retrieve',
              full_access: false,
              capabilities: ['retrieve'],
              status: 'expired',
            },
          ],
        });
      }),
      {
        tenantId: '17',
        policy: { coverage: 'dedicated', knowledgeBaseIds: [], ttlDays: 30 },
      },
    );
    expect(result.state).not.toBe('VERIFIED');
    expect(methods.some((entry) => entry.startsWith('POST '))).toBe(false);
  });

  it('does not treat a missing or expired listed key as present', () => {
    expect(
      spaceKeyListedState({ success: true, data: [] }, 'k-managed').state,
    ).toBe('UNKNOWN');
    expect(
      spaceKeyListedState(
        {
          success: true,
          data: [
            {
              id: 'k-managed',
              name: 'portal-retrieve',
              full_access: false,
              capabilities: ['retrieve'],
              status: 'expired',
            },
          ],
        },
        'k-managed',
      ).state,
    ).toBe('UNKNOWN');
    expect(
      spaceKeyListedState(
        {
          success: true,
          data: [
            {
              id: 'k-managed',
              name: 'portal-retrieve',
              full_access: true,
              capabilities: ['retrieve'],
              status: 'active',
            },
          ],
        },
        'k-managed',
      ).state,
    ).toBe('UNKNOWN');
    expect(
      spaceKeyListedState(
        {
          success: true,
          data: [
            {
              id: 'k-managed',
              name: 'portal-retrieve',
              full_access: false,
              capabilities: ['retrieve'],
              status: 'active',
            },
          ],
        },
        'k-managed',
      ).state,
    ).toBe('PRESENT');
  });
});
