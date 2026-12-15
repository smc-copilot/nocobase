import { defineMigration, type MigrationDefinition } from '@nocobase/db';

/**
 * D1-FIX: probe space, confirmed identity, occupancy, and capability context.
 * Does not edit enterprise_app_portal_202612030001_weknora_instances.
 * Does not connect to WeKnora, Casdoor, or Octop.
 */
const migration: MigrationDefinition = defineMigration({
  name: 'enterprise_app_portal_202612040001_weknora_d1_fix',

  async up({ builder, query }) {
    await builder.alterCollection(
      'enterprisePortalWeKnoraInstances',
      (collection) => {
        collection.string('probeTenantId', { length: 32 }).nullable();
        collection.text('confirmedIdentity').nullable();
        collection
          .string('confirmedNormalizedTarget', { length: 512 })
          .nullable();
        collection.boolean('identityNeedsConfirmation', {
          nullable: false,
          defaultValue: true,
        });
      },
    );
    await builder.alterCollection(
      'enterprisePortalWeKnoraInstances',
      (collection) => {
        collection.unique('confirmedNormalizedTarget', {
          name: 'uq_enterprise_portal_weknora_confirmed_target',
          mode: 'index',
        });
      },
    );

    await builder.alterCollection(
      'enterprisePortalWeKnoraCapabilityChecks',
      (collection) => {
        collection.integer('schemaVersion').nullable();
        collection.integer('configRevision').nullable();
        collection.datetime('startedAt').nullable();
        collection.datetime('finishedAt').nullable();
        collection.string('probeTenantId', { length: 32 }).nullable();
        collection.string('expectedVersion', { length: 32 }).nullable();
        collection.string('identityFingerprint', { length: 64 }).nullable();
        collection.string('targetFingerprint', { length: 512 }).nullable();
        collection.string('policyFingerprint', { length: 64 }).nullable();
        collection.text('credentialMaterialMark').nullable();
        collection.text('principalRefs').nullable();
        collection.text('checkPayload').nullable();
      },
    );
    await builder.alterCollection(
      'enterprisePortalWeKnoraCapabilityChecks',
      (collection) => {
        collection.index(['instanceId', 'startedAt'], {
          name: 'idx_enterprise_portal_weknora_checks_started',
        });
      },
    );

    await builder.createCollection(
      'enterprisePortalWeKnoraTargetOccupancy',
      (collection) => {
        collection.string('id', { length: 64 }).notNull();
        collection.string('instanceId', { length: 64 }).notNull();
        collection.string('normalizedTarget', { length: 512 }).notNull();
        collection.datetime('createdAt').notNull();
        collection.primary('id', {
          name: 'pk_enterprise_portal_weknora_target_occupancy',
        });
        collection.unique('normalizedTarget', {
          name: 'uq_enterprise_portal_weknora_target_occupancy',
          mode: 'index',
        });
        collection.index(['instanceId'], {
          name: 'idx_enterprise_portal_weknora_target_instance',
        });
      },
    );

    const rows = await query
      .selectFrom('enterprisePortalWeKnoraInstances')
      .selectAll()
      .execute();
    const planned = new Map<string, string[]>();
    for (const row of rows) {
      const id = String(row.id);
      const current = typeof row.apiBaseUrl === 'string' ? row.apiBaseUrl : '';
      const normalized = normalizeStoredUrl(current) ?? current;
      const existing = planned.get(normalized) ?? [];
      existing.push(id);
      planned.set(normalized, existing);
    }
    const collisions = [...planned.entries()].filter(
      (entry) => entry[1].length > 1,
    );
    if (collisions.length > 0) {
      const detail = collisions
        .map(([url, ids]) => `${url} => ${ids.join(',')}`)
        .join('; ');
      throw new Error(
        `WeKnora D1-FIX URL backfill stopped on normalized URL collisions without merging records: ${detail}`,
      );
    }

    const now = new Date();
    for (const row of rows) {
      const id = String(row.id);
      const current = typeof row.apiBaseUrl === 'string' ? row.apiBaseUrl : '';
      const normalized = normalizeStoredUrl(current) ?? current;
      await query
        .updateTable('enterprisePortalWeKnoraInstances')
        .set({
          apiBaseUrl: normalized,
          identityNeedsConfirmation: true,
          writeFrozen: true,
          freezeReason:
            typeof row.freezeReason === 'string' && row.freezeReason
              ? row.freezeReason
              : 'IDENTITY_CONFIRMATION_REQUIRED',
          confirmedIdentity: null,
          confirmedNormalizedTarget: null,
        })
        .where('id', '=', id)
        .execute();
      await query
        .insertInto('enterprisePortalWeKnoraTargetOccupancy')
        .values({
          id: `${id}-candidate`,
          instanceId: id,
          normalizedTarget: normalized,
          createdAt: now,
        })
        .execute();
    }
  },

  async down({ builder }) {
    await builder.dropCollection('enterprisePortalWeKnoraTargetOccupancy');
    await builder.dropIndex(
      'enterprisePortalWeKnoraCapabilityChecks',
      'idx_enterprise_portal_weknora_checks_started',
    );
    await builder.alterCollection(
      'enterprisePortalWeKnoraCapabilityChecks',
      (collection) => {
        collection.dropField('checkPayload');
        collection.dropField('principalRefs');
        collection.dropField('credentialMaterialMark');
        collection.dropField('policyFingerprint');
        collection.dropField('targetFingerprint');
        collection.dropField('identityFingerprint');
        collection.dropField('expectedVersion');
        collection.dropField('probeTenantId');
        collection.dropField('finishedAt');
        collection.dropField('startedAt');
        collection.dropField('configRevision');
        collection.dropField('schemaVersion');
      },
    );
    await builder.alterCollection(
      'enterprisePortalWeKnoraInstances',
      (collection) => {
        collection.dropField('identityNeedsConfirmation');
        collection.dropField('confirmedNormalizedTarget');
        collection.dropField('confirmedIdentity');
        collection.dropField('probeTenantId');
      },
    );
  },
});

function normalizeStoredUrl(raw: string): string | undefined {
  const trimmed = raw.trim();
  if (
    !trimmed ||
    trimmed.includes('\\') ||
    trimmed.includes('#') ||
    trimmed.includes('@') ||
    /%2f|%5c/iu.test(trimmed)
  ) {
    return undefined;
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return undefined;
  }
  if (parsed.search || parsed.username || parsed.password) return undefined;
  const host = parsed.hostname.toLowerCase().replace(/\.$/u, '');
  const port = parsed.port;
  const defaultPort =
    parsed.protocol === 'https:'
      ? '443'
      : parsed.protocol === 'http:'
        ? '80'
        : '';
  const origin =
    !port || port === defaultPort
      ? `${parsed.protocol}//${host}`
      : `${parsed.protocol}//${host}:${port}`;
  const collapsed = parsed.pathname.replace(/\/{2,}/gu, '/');
  let path = collapsed.replace(/\/+$/u, '') || '/';
  if (path.endsWith('/api/v1')) path = path.slice(0, -'/api/v1'.length) || '/';
  else if (path === '/api') path = '/';
  return path === '/' ? origin : `${origin}${path}`;
}

export default migration;
