import { describe, expect, it } from 'vitest';

import {
  createWeKnoraAccount,
  findPersonalSpace,
} from '../../server/services/weknora/member-account.js';

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

const env = {
  WEKNORA_API_HOST: 'http://wk.example',
  WEKNORA_API_USERNAME: 'admin@example.com',
  WEKNORA_API_PASSWORD: 'secret',
};

describe('WeKnora account adoption', () => {
  it('logs in, finds the existing employee, and does not create', async () => {
    const calls: string[] = [];
    const result = await createWeKnoraAccount(
      env,
      {
        employeeNo: 'SMC-SZ-HR21007',
        email: 'wangdonghui@smartcore-cloud.com',
      },
      async (url, init) => {
        const target = String(url);
        calls.push(target);
        if (target.endsWith('/auth/login')) {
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
      },
    );
    expect(calls.some((call) => call.endsWith('/users/create'))).toBe(false);
    expect(result).toEqual({
      state: 'VERIFIED',
      reused: true,
      remoteId: 'u1',
      homeTenantId: '9',
    });
  });

  it('does not call WeKnora when the admin username is not an email', async () => {
    let calls = 0;
    const result = await createWeKnoraAccount(
      { ...env, WEKNORA_API_USERNAME: 'admin' },
      { employeeNo: 'SMC-SZ-HR21007', email: 'a@example.com' },
      async () => {
        calls += 1;
        return json(500, {});
      },
    );
    expect(calls).toBe(0);
    expect(result.errorCode).toBe('WK_LOGIN_FAILED');
  });

  it('reads the personal space with the admin token and confirms the owner', async () => {
    const result = await findPersonalSpace(
      env,
      'smc-sz-hr17763',
      async (url) => {
        const target = String(url);
        if (target.endsWith('/auth/login')) {
          return json(200, { success: true, token: 'wk-token' });
        }
        if (target.includes('/tenants/search')) {
          return json(200, {
            success: true,
            data: {
              items: [
                {
                  id: 10018,
                  name: "smc-sz-hr17763's Workspace",
                  status: 'active',
                },
              ],
              total: 1,
            },
          });
        }
        return json(200, {
          success: true,
          data: {
            members: [
              {
                user_id: 'u9',
                username: 'smc-sz-hr17763',
                role: 'owner',
                email: 'a@b.c',
              },
            ],
          },
        });
      },
    );
    expect(result).toMatchObject({
      state: 'VERIFIED',
      remoteId: '10018',
      employeeIsOwner: true,
      ownerUserId: 'u9',
    });
  });
});
