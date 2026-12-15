import { describe, expect, it } from 'vitest';

import { WeKnoraInitClient } from '../../server/services/weknora/init-client.js';
import type { WeKnoraInstanceRecord } from '../../server/services/weknora/instance-store.js';
import {
  createWeKnoraAccount,
  resolveManagementServiceRole,
  verifyPersonalSpace,
} from '../../server/services/weknora/member-account.js';
import { positiveIntegerId } from '../../server/services/weknora/tenant-id.js';

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

const instance = { id: 'inst-1' } as WeKnoraInstanceRecord;
const writeGuard = { beginRemoteWrite: () => ({ release() {} }) };

function client(fetchImpl: typeof fetch): WeKnoraInitClient {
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

async function loggedIn(fetchImpl: typeof fetch): Promise<WeKnoraInitClient> {
  const init = client(fetchImpl);
  await init.loginSystemAdmin();
  return init;
}

describe('WeKnora account adoption', () => {
  it('logs in, finds the existing employee, and does not create', async () => {
    const calls: string[] = [];
    const fetchImpl = (async (url, init) => {
      const target = String(url);
      calls.push(target);
      if (target.includes('/auth/login')) {
        return json(200, { success: true, token: 'wk-token' });
      }
      const headers = init?.headers as Record<string, string> | undefined;
      expect(headers?.authorization).toBe('Bearer wk-token');
      return json(200, {
        success: true,
        data: {
          items: [
            {
              id: 'u1',
              username: 'SMC-SZ-HR21007',
              email: 'wangdonghui@smartcore-cloud.com',
              tenant_id: '9',
            },
          ],
          has_more: false,
        },
      });
    }) as typeof fetch;
    const result = await createWeKnoraAccount(await loggedIn(fetchImpl), {
      employeeNo: 'SMC-SZ-HR21007',
      email: 'wangdonghui@smartcore-cloud.com',
    });
    expect(calls.some((call) => call.includes('/users/create'))).toBe(false);
    expect(result).toEqual({
      state: 'VERIFIED',
      reused: true,
      remoteId: 'u1',
      homeTenantId: '9',
    });
  });

  it('verifies the personal space by native id, not by employee-number name', async () => {
    const calls: string[] = [];
    const fetchImpl = (async (url) => {
      const target = String(url);
      calls.push(target);
      if (target.includes('/auth/login')) {
        return json(200, { success: true, token: 'wk-token' });
      }
      if (target.includes('/tenants/search')) {
        throw new Error('must not search spaces by name');
      }
      if (target.includes('/tenants/current')) {
        return json(200, { success: true, data: { id: 17 } });
      }
      return json(200, {
        success: true,
        data: {
          members: [
            {
              user_id: 'u-native',
              username: 'renamed-employee',
              role: 'owner',
              status: 'active',
            },
          ],
          total: 1,
          page: 1,
          page_size: 100,
        },
      });
    }) as typeof fetch;
    const result = await verifyPersonalSpace(await loggedIn(fetchImpl), {
      weknoraUserId: 'u-native',
      homeTenantId: '17',
      isNewAccount: false,
    });
    expect(calls.some((call) => call.includes('/tenants/search'))).toBe(false);
    expect(result).toMatchObject({
      state: 'VERIFIED',
      targetTenantId: '17',
      homeTenantId: '17',
      employeeIsOwner: true,
      ownerUserId: 'u-native',
    });
  });

  it('keeps WAIT_SPACE when a historical account has no home tenant id', async () => {
    const result = await verifyPersonalSpace(
      await loggedIn(async () => json(500, {})),
      {
        weknoraUserId: 'u-native',
        homeTenantId: null,
        isNewAccount: false,
      },
    );
    expect(result).toMatchObject({
      state: 'BLOCKED',
      errorCode: 'WAIT_SPACE',
    });
  });

  it('reports PERSONAL_SPACE_MISSING after a new account without tenant_id', async () => {
    const result = await verifyPersonalSpace(
      await loggedIn(async () => json(500, {})),
      {
        weknoraUserId: 'u-native',
        homeTenantId: '0',
        isNewAccount: true,
      },
    );
    expect(result.errorCode).toBe('PERSONAL_SPACE_MISSING');
  });
});

describe('management service role', () => {
  it('does not infer model management from system-admin alone', () => {
    expect(resolveManagementServiceRole('none', false)).toBe('none');
    expect(resolveManagementServiceRole('none', true)).toBe('admin');
    expect(resolveManagementServiceRole('admin', false)).toBe('admin');
    expect(resolveManagementServiceRole('owner', true)).toBe('owner');
  });
});

describe('tenant id', () => {
  it('keeps positive integer ids as lossless strings and rejects zero', () => {
    expect(positiveIntegerId(10017)).toBe('10017');
    expect(positiveIntegerId('10017')).toBe('10017');
    expect(positiveIntegerId(0)).toBeNull();
    expect(positiveIntegerId('')).toBeNull();
    expect(positiveIntegerId(null)).toBeNull();
  });
});
