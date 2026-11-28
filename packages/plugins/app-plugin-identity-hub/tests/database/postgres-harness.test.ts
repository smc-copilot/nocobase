import {
  createTestDatabase,
  type TestDatabase,
} from '@nocobase/app-testing/server';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { clearDatabaseEnv } from '../helpers/clear-db-env.js';

clearDatabaseEnv();

describe('Identity Hub PostgreSQL harness', () => {
  let testDatabase: TestDatabase;

  beforeAll(async () => {
    testDatabase = await createTestDatabase();
  });

  afterAll(async () => {
    await testDatabase?.destroy();
  });

  test('PG-001 reports postgres dialect', () => {
    expect(process.env.NOCOBASE_TEST_DB_DIALECT).toBe('postgres');
    expect(testDatabase.dialect).toBe('postgres');
  });

  test('PG-002 reports a live PostgreSQL version', async () => {
    const client = await testDatabase.connection.client();
    const result = await client.raw('select version() as version');
    const version = String(
      (result as { rows?: Array<{ version: string }> }).rows?.[0]?.version ??
        '',
    );
    expect(version).toMatch(/PostgreSQL/i);
    // Surface for operators reading the test log (no credentials).

    console.info('[identity-hub] postgres version:', version);
  });

  test('PG-010 isolates each provision in its own schema', async () => {
    const schema = (
      testDatabase.connection.config as { schema?: string } | undefined
    )?.schema;
    expect(typeof schema).toBe('string');
    expect(schema).toBeTruthy();

    const other = await createTestDatabase();
    try {
      const otherSchema = (
        other.connection.config as { schema?: string } | undefined
      )?.schema;
      expect(otherSchema).toBeTruthy();
      expect(otherSchema).not.toBe(schema);
    } finally {
      await other.destroy();
    }
  });
});
