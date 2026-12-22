import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';

import { createTestDatabase } from '@nocobase/app-testing/server';
import { createMigrator } from '@nocobase/db';
import { afterEach, describe, expect, it } from 'vitest';

import { createEnterprisePortalServices } from '@superice/app-plugin-enterprise-app-portal/server';

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

describe('app NEW-API key issue persistence', () => {
  const opened: Array<{ destroy: () => Promise<void> }> = [];
  afterEach(async () => {
    await Promise.all(opened.splice(0).map((item) => item.destroy()));
  });

  it('uses the app receipt table for idempotent issue and concurrent reuse', async () => {
    const testDatabase = await createTestDatabase();
    opened.push(testDatabase);
    const database = testDatabase.database;
    await createMigrator({
      database,
      packageName: '@superice/app-enterprise-portal',
      directory: fileURLToPath(
        new URL('../../database/main/migrations', import.meta.url),
      ),
    }).latest();
    await createMigrator({
      database,
      packageName: '@superice/app-plugin-enterprise-app-portal',
      directory: fileURLToPath(
        new URL(
          '../../../../plugins/app-plugin-enterprise-app-portal/database/migrations',
          import.meta.url,
        ),
      ),
    }).latest();

    const receipts = await database
      .connection()
      .query.selectFrom('mutationReceipts')
      .select('id')
      .execute();
    expect(Array.isArray(receipts)).toBe(true);

    let tokenPosts = 0;
    const vault = new Map<string, string>();
    let sealCount = 0;
    const fetchImpl: typeof fetch = async (input, init) => {
      const url = new URL(
        typeof input === 'string'
          ? input
          : input instanceof URL
            ? input.toString()
            : input.url,
      );
      const method = (init?.method ?? 'GET').toUpperCase();
      if (
        url.hostname === 'casdoor.test' &&
        url.pathname === '/api/get-users'
      ) {
        return json({
          status: 'ok',
          data: [
            {
              id: 'casdoor-uid-e001',
              owner: 'smartcore',
              name: 'E001',
              displayName: 'Employee',
              email: 'e001@example.com',
              employeeNo: 'E001',
              isForbidden: false,
              isDeleted: false,
            },
          ],
          data2: 1,
        });
      }
      if (url.hostname === 'gateway.example.com') {
        if (url.pathname === '/api/user/self/groups') {
          return json({ success: true, data: ['default'] });
        }
        if (url.pathname === '/api/token/search') {
          return json({ success: true, data: { items: [], total: 0 } });
        }
        if (url.pathname === '/api/token/' && method === 'POST') {
          tokenPosts += 1;
          return json({
            success: true,
            data: { id: 42, key: 'sk-employee-key-fixture' },
          });
        }
        if (url.pathname.endsWith('/key')) {
          return json({
            success: true,
            data: { key: 'sk-employee-key-fixture' },
          });
        }
      }
      return json({ status: 'ok', data: [] });
    };

    const services = createEnterprisePortalServices(
      () => database,
      () => ({
        access: {
          source: 'managementApi',
          managementApi: {
            endpoint: 'https://casdoor.test',
            organization: 'smartcore',
          },
        },
        memberInitialization: {
          enabled: true,
          tokenPolicy: {
            group: 'default',
            unlimited: false,
            quota: 10000,
            ttlDays: 30,
            allowedModels: [
              'deepseek-flash',
              'qwen3-vl-embedding',
              'qwen3.7-text-rerank',
            ],
          },
        },
      }),
      {
        fetchImpl,
        env: {
          CASDOOR_CLIENT_ID: 'portal-client',
          CASDOOR_CLIENT_SECRET: 'portal-secret',
          MEMBER_INIT_ENABLED: 'true',
          NEW_API_BASE_URL: 'https://gateway.example.com',
          NEW_API_ACCESS_TOKEN: 'admin-token',
          NEW_API_USER_ID: '1',
          NEW_API_MODEL_CHAT: 'deepseek-flash',
          NEW_API_MODEL_VISION: 'deepseek-flash',
          NEW_API_MODEL_EMBEDDING: 'qwen3-vl-embedding',
          NEW_API_MODEL_RERANK: 'qwen3.7-text-rerank',
        },
        seal: (plaintext) => {
          sealCount += 1;
          const sealed = `sealed-${sealCount}`;
          vault.set(sealed, plaintext);
          return { sealed, keyVersion: 1 };
        },
        unseal: (sealed) => {
          const value = vault.get(sealed);
          if (!value) throw new Error('SECRET_UNAVAILABLE');
          return value;
        },
      },
    );

    const firstKey = randomUUID();
    const first = await services.newApiKeys.issue({
      actorId: 'admin-1',
      locator: 'smartcore/E001',
      idemKey: firstKey,
    });
    expect(first.result).toEqual({
      state: 'VERIFIED',
      action: 'CREATE',
      gatewayId: 'new-api',
    });
    const replay = await services.newApiKeys.issue({
      actorId: 'admin-1',
      locator: 'smartcore/E001',
      idemKey: firstKey,
    });
    expect(replay.replayed).toBe(true);
    expect(replay.result.action).toBe('CREATE');

    const raced = await Promise.allSettled([
      services.newApiKeys.issue({
        actorId: 'admin-1',
        locator: 'smartcore/E001',
        idemKey: randomUUID(),
      }),
      services.newApiKeys.issue({
        actorId: 'admin-2',
        locator: 'smartcore/E001',
        idemKey: randomUUID(),
      }),
    ]);
    expect(raced.some((item) => item.status === 'fulfilled')).toBe(true);
    expect(tokenPosts).toBe(1);

    const keys = await database
      .connection()
      .query.selectFrom('enterprisePortalMemberModelKeys')
      .selectAll()
      .execute();
    expect(keys).toHaveLength(1);
    expect(String(keys[0]?.state)).toBe('VERIFIED');
    const storedReceipts = await database
      .connection()
      .query.selectFrom('mutationReceipts')
      .selectAll()
      .execute();
    expect(storedReceipts.length).toBeGreaterThan(0);
    expect(JSON.stringify(storedReceipts)).not.toContain(
      'sk-employee-key-fixture',
    );
  });
});
