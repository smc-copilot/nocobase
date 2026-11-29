import {
  defineMigration,
  type MigrationContext,
  type MigrationDefinition,
} from '@nocobase/db';

/**
 * Records the source identity of a catalog application.
 *
 * `sourcePath`, `sourceVersion`, and `sourceCommit` stay nullable so a manual
 * application can exist without a repository snapshot. A non-null `packageName`
 * is unique. PostgreSQL, SQLite, and SQL Server get a partial unique index
 * (`WHERE packageName IS NOT NULL`). Dialects without partial indexes get a
 * plain unique index; SQL unique indexes already treat NULL as distinct, so
 * several manual apps may omit a package name.
 *
 * Duplicate non-null package names already stored are a conflict. This
 * migration stops and does not merge them.
 *
 * Collection names are spelled here. This file does not import live tables.
 */
const migration: MigrationDefinition = defineMigration({
  name: 'identity_hub_202611290004_app_source_identity',

  async up({ builder, query, connection }: MigrationContext) {
    await assertUniquePackageNames(query);
    await builder.alterCollection('identityHubApps', (collection) => {
      collection.string('sourcePath', { length: 255 }).nullable();
      collection.string('sourceVersion', { length: 128 }).nullable();
      collection.string('sourceCommit', { length: 64 }).nullable();
      collection.unique('packageName', {
        name: 'uq_identity_hub_apps_package_name',
        mode: 'index',
        ...(connection.capabilities.partialIndexes
          ? { predicate: { packageName: { $notNull: true } } }
          : {}),
      });
    });
  },

  async down({ builder }: MigrationContext) {
    await builder.dropConstraint(
      'identityHubApps',
      'uq_identity_hub_apps_package_name',
    );
    await builder.alterCollection('identityHubApps', (collection) => {
      collection.dropField('sourceCommit');
      collection.dropField('sourceVersion');
      collection.dropField('sourcePath');
    });
  },
});

async function assertUniquePackageNames(
  query: MigrationContext['query'],
): Promise<void> {
  const rows = await query
    .selectFrom('identityHubApps')
    .select(['appId', 'packageName'])
    .execute();
  const owners = new Map<string, string>();
  for (const row of rows) {
    const record = row as Record<string, unknown>;
    const packageName = packageNameOf(record.packageName);
    if (packageName === null) continue;
    const appId = text(record.appId);
    const owner = owners.get(packageName);
    if (owner !== undefined) {
      throw new Error(
        `Cannot add a unique packageName index on identityHubApps: "${packageName}" is already used by "${owner}" and "${appId}". Resolve the duplicate before migrating. Automatic merge is not allowed.`,
      );
    }
    owners.set(packageName, appId);
  }
}

function packageNameOf(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  return value.length === 0 ? null : value;
}

function text(value: unknown): string {
  if (typeof value === 'string') return value;
  if (
    typeof value === 'number' ||
    typeof value === 'boolean' ||
    typeof value === 'bigint'
  ) {
    return String(value);
  }
  return '';
}

export default migration;
