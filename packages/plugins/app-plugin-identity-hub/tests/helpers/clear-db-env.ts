/** Drops agent-injected DB_* overrides before a test database is provisioned. */
export function clearDatabaseEnv(): void {
  for (const key of Object.keys(process.env)) {
    if (key.startsWith('DB_')) delete process.env[key];
  }
}

clearDatabaseEnv();

/**
 * Identity Hub tests run on PostgreSQL only. SQLite fallback is forbidden for
 * this package so Person/OIDC persistence is never validated against another dialect.
 */
if (process.env.NOCOBASE_TEST_DB_DIALECT !== 'postgres') {
  throw new Error(
    'Identity Hub tests require NOCOBASE_TEST_DB_DIALECT=postgres. SQLite fallback is not allowed.',
  );
}
