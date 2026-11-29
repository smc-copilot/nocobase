/** Drops agent-injected DB_* overrides before a test database is provisioned. */
export function clearDatabaseEnv(): void {
  for (const key of Object.keys(process.env)) {
    if (key.startsWith('DB_')) delete process.env[key];
  }
}

clearDatabaseEnv();

/**
 * Enterprise identity client persistence tests run on PostgreSQL only.
 */
if (process.env.NOCOBASE_TEST_DB_DIALECT !== 'postgres') {
  throw new Error(
    'Enterprise identity client database tests require NOCOBASE_TEST_DB_DIALECT=postgres.',
  );
}
