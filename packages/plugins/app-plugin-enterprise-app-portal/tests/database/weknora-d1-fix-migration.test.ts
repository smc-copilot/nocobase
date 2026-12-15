// @vitest-environment node
import { fileURLToPath } from 'node:url';

import {
  createTestDatabase,
  type TestDatabase,
} from '@nocobase/app-testing/server';
import { createMigrator } from '@nocobase/db';
import { afterEach, describe, expect, it } from 'vitest';

const ORIGINAL = 'enterprise_app_portal_202612030001_weknora_instances';
const FIX = 'enterprise_app_portal_202612040001_weknora_d1_fix';
const INSTANCES = 'enterprisePortalWeKnoraInstances';
const OCCUPANCY = 'enterprisePortalWeKnoraTargetOccupancy';

describe('WeKnora D1-FIX migration paths (isolation)', () => {
  let testDatabase: TestDatabase | undefined;

  afterEach(async () => {
    await testDatabase?.destroy();
    testDatabase = undefined;
  });

  async function migrator() {
    testDatabase = await createTestDatabase();
    return createMigrator({
      database: testDatabase.database,
      packageName: '@superice/app-plugin-enterprise-app-portal',
      directory: fileURLToPath(
        new URL('../../database/migrations', import.meta.url),
      ),
    });
  }

  it('upgrades an original D1 row without connecting to WeKnora, Casdoor, or Octop', async () => {
    const runner = await migrator();
    await runner.upTo(ORIGINAL);
    const now = new Date();
    await testDatabase!.database
      .connection()
      .query.insertInto(INSTANCES)
      .values({
        id: 'inst-upgrade',
        appCode: 'weknora',
        deploymentKey: 'wk-prod',
        apiBaseUrl: 'https://wk.example.com/api/v1',
        expectedVersion: 'v0.9.0',
        managementEnabled: false,
        platformApiKeyRef: null,
        systemAdminCredentialRef: null,
        tenantOperatorCredentialRefs: '[]',
        sourceTenantKeyRefs: '[]',
        accountControlMode: 'observe',
        catalogAppTypeSnapshot: 'weknora',
        casdoorAppKeySnapshot: null,
        writeFrozen: false,
        freezeReason: null,
        revision: 1,
        createdAt: now,
        updatedAt: now,
      })
      .execute();
    const result = await runner.latest();
    expect(result.executed).toContain(FIX);
    const row = await testDatabase!.database
      .connection()
      .query.selectFrom(INSTANCES)
      .selectAll()
      .where('id', '=', 'inst-upgrade')
      .executeTakeFirst();
    expect(row?.apiBaseUrl).toBe('https://wk.example.com');
    expect(Boolean(row?.identityNeedsConfirmation)).toBe(true);
    expect(Boolean(row?.writeFrozen)).toBe(true);
    expect(row?.confirmedIdentity ?? null).toBeNull();
    expect(row?.confirmedNormalizedTarget ?? null).toBeNull();
    const occupied = await testDatabase!.database
      .connection()
      .query.selectFrom(OCCUPANCY)
      .selectAll()
      .execute();
    expect(occupied).toHaveLength(1);
    expect(occupied[0]).toMatchObject({
      instanceId: 'inst-upgrade',
      normalizedTarget: 'https://wk.example.com',
    });
  });

  it('stops URL backfill on collisions without merging records', async () => {
    const runner = await migrator();
    await runner.upTo(ORIGINAL);
    const now = new Date();
    const base = {
      expectedVersion: 'v0.9.0',
      managementEnabled: false,
      platformApiKeyRef: null,
      systemAdminCredentialRef: null,
      tenantOperatorCredentialRefs: '[]',
      sourceTenantKeyRefs: '[]',
      accountControlMode: 'observe',
      catalogAppTypeSnapshot: 'weknora',
      casdoorAppKeySnapshot: null,
      writeFrozen: false,
      freezeReason: null,
      revision: 1,
      createdAt: now,
      updatedAt: now,
    };
    await testDatabase!.database
      .connection()
      .query.insertInto(INSTANCES)
      .values([
        {
          ...base,
          id: 'inst-a',
          appCode: 'weknora-a',
          deploymentKey: 'wk-a',
          apiBaseUrl: 'https://wk.example.com/api',
        },
        {
          ...base,
          id: 'inst-b',
          appCode: 'weknora-b',
          deploymentKey: 'wk-b',
          apiBaseUrl: 'https://wk.example.com/api/v1',
        },
      ])
      .execute();
    await expect(runner.latest()).rejects.toThrow(
      /collisions without merging/i,
    );
  });
});
