import {
  defineMigration,
  type MigrationContext,
  type MigrationDefinition,
} from '@nocobase/db';

/**
 * Registry core for Identity Hub Phase 3.
 *
 * Persons gain `legalName` and `employeeNoScopeKey` (`organizationId|employeeNo`
 * when both are set). The global employee-number unique index is replaced by a
 * unique index on that scope key. NULL scope keys stay distinct: dialects with
 * partial indexes use `WHERE employeeNoScopeKey IS NOT NULL`; the others keep a
 * plain unique index, which already treats NULL as distinct.
 *
 * Identities gain `linkedAt`, `unlinkedAt`, and `liveIdentityKey`. The key
 * equals `identityKey` while status is `active` or `pending`, and stays NULL
 * otherwise, so an unlinked row no longer blocks a later link. The old
 * `(providerId, identityKey)` unique index becomes `(providerId, liveIdentityKey)`
 * with the same NULL-distinct rule. Active rows copy `createdAt` into `linkedAt`.
 *
 * Organizations and departments gain `code`. Departments also gain
 * `ownerPersonId`. Status stays a string; archived is a service-layer value.
 * `identityHubPersonDepartments` records primary and concurrent membership.
 * `identityHubPersonAliases` records a merge. Admission decisions are not
 * created here.
 *
 * Applications gain `appKind`, `repository`, and `releaseEligible`. A catalog
 * snapshot that stored those values on `metadata` is copied into the columns.
 * Deployments gain registry fields. `currentReleaseId` is copied from
 * `releaseId`. `disabled` becomes `suspended`, and `production` becomes `prod`.
 * `deploymentId` is left unchanged.
 *
 * Value rewrites are not reversed in `down`: the previous status and
 * environment are not stored. Schema changes are reversed in full.
 * Collection names are spelled here. This file does not import live tables.
 */
const migration: MigrationDefinition = defineMigration({
  name: 'identity_hub_202611300001_registry_core',

  async up({ builder, query, connection }: MigrationContext) {
    const partialIndexes = connection.capabilities.partialIndexes;

    await builder.alterCollection('identityHubPersons', (collection) => {
      collection.string('legalName', { length: 255 }).nullable();
      collection.string('employeeNoScopeKey', { length: 160 }).nullable();
    });
    await backfillPersonScopeKeys(query);
    await builder.dropConstraint(
      'identityHubPersons',
      'uq_identity_hub_persons_employee_no',
    );
    await builder.alterCollection('identityHubPersons', (collection) => {
      collection.unique('employeeNoScopeKey', {
        name: 'uq_identity_hub_persons_employee_no_scope',
        mode: 'index',
        ...nullDistinctPredicate(partialIndexes, 'employeeNoScopeKey'),
      });
    });

    await builder.alterCollection(
      'identityHubPersonIdentities',
      (collection) => {
        collection.datetime('linkedAt').nullable();
        collection.datetime('unlinkedAt').nullable();
        collection.string('liveIdentityKey', { length: 255 }).nullable();
      },
    );
    await backfillIdentityLinks(query);
    await builder.dropConstraint(
      'identityHubPersonIdentities',
      'uq_identity_hub_identities_provider_key',
    );
    await builder.alterCollection(
      'identityHubPersonIdentities',
      (collection) => {
        collection.unique(['providerId', 'liveIdentityKey'], {
          name: 'uq_identity_hub_identities_provider_live_key',
          mode: 'index',
          ...nullDistinctPredicate(partialIndexes, 'liveIdentityKey'),
        });
      },
    );

    await builder.alterCollection('identityHubOrganizations', (collection) => {
      collection.string('code', { length: 64 }).nullable();
    });
    await builder.alterCollection('identityHubDepartments', (collection) => {
      collection.string('code', { length: 64 }).nullable();
      collection.string('ownerPersonId', { length: 64 }).nullable();
    });

    await builder.createCollection(
      'identityHubPersonDepartments',
      (collection) => {
        collection.string('id', { length: 64 }).primary().notNull();
        collection.string('personId', { length: 64 }).notNull();
        collection.string('departmentId', { length: 64 }).notNull();
        collection.string('kind', { length: 32 }).notNull();
        collection.datetime('createdAt').notNull();
        collection.datetime('updatedAt').notNull();
        collection.unique(['personId', 'departmentId'], {
          name: 'uq_identity_hub_person_departments_pair',
          mode: 'index',
        });
        collection.index('personId', {
          name: 'idx_identity_hub_person_departments_person',
        });
        collection.index('departmentId', {
          name: 'idx_identity_hub_person_departments_department',
        });
      },
    );

    await builder.alterCollection('identityHubApps', (collection) => {
      collection.string('appKind', { length: 32 }).nullable();
      collection.string('repository', { length: 512 }).nullable();
      collection.boolean('releaseEligible', {
        nullable: false,
        defaultValue: true,
      });
    });
    await backfillAppColumns(query);

    await builder.alterCollection('identityHubAppDeployments', (collection) => {
      collection.boolean('releaseEligible', {
        nullable: false,
        defaultValue: true,
      });
      collection.string('currentReleaseId', { length: 128 }).nullable();
      collection.json('allowedHosts').nullable();
      collection.json('allowedArtifactSources').nullable();
      collection.string('identityMode', { length: 64 }).nullable();
      collection.string('configProfile', { length: 128 }).nullable();
    });
    await backfillDeployments(query);

    await builder.createCollection('identityHubPersonAliases', (collection) => {
      collection.string('aliasPersonId', { length: 64 }).primary().notNull();
      collection.string('survivorPersonId', { length: 64 }).notNull();
      collection.string('mergedBy', { length: 64 }).nullable();
      collection.string('reason', { length: 512 }).nullable();
      collection.datetime('mergedAt').nullable();
      collection.datetime('createdAt').notNull();
      collection.index('survivorPersonId', {
        name: 'idx_identity_hub_person_aliases_survivor',
      });
    });
  },

  async down({ builder }: MigrationContext) {
    await builder.dropCollection('identityHubPersonAliases');
    await builder.dropCollection('identityHubPersonDepartments');

    await builder.alterCollection('identityHubAppDeployments', (collection) => {
      collection.dropField('configProfile');
      collection.dropField('identityMode');
      collection.dropField('allowedArtifactSources');
      collection.dropField('allowedHosts');
      collection.dropField('currentReleaseId');
      collection.dropField('releaseEligible');
    });
    await builder.alterCollection('identityHubApps', (collection) => {
      collection.dropField('releaseEligible');
      collection.dropField('repository');
      collection.dropField('appKind');
    });
    await builder.alterCollection('identityHubDepartments', (collection) => {
      collection.dropField('ownerPersonId');
      collection.dropField('code');
    });
    await builder.alterCollection('identityHubOrganizations', (collection) => {
      collection.dropField('code');
    });

    await builder.dropConstraint(
      'identityHubPersonIdentities',
      'uq_identity_hub_identities_provider_live_key',
    );
    await builder.alterCollection(
      'identityHubPersonIdentities',
      (collection) => {
        collection.unique(['providerId', 'identityKey'], {
          name: 'uq_identity_hub_identities_provider_key',
          mode: 'index',
        });
        collection.dropField('liveIdentityKey');
        collection.dropField('unlinkedAt');
        collection.dropField('linkedAt');
      },
    );

    await builder.dropConstraint(
      'identityHubPersons',
      'uq_identity_hub_persons_employee_no_scope',
    );
    await builder.alterCollection('identityHubPersons', (collection) => {
      collection.unique('employeeNo', {
        name: 'uq_identity_hub_persons_employee_no',
        mode: 'index',
      });
      collection.dropField('employeeNoScopeKey');
      collection.dropField('legalName');
    });
  },
});

function nullDistinctPredicate(
  partialIndexes: boolean,
  field: string,
): { predicate?: Record<string, { $notNull: true }> } {
  if (!partialIndexes) return {};
  return { predicate: { [field]: { $notNull: true } } };
}

async function backfillPersonScopeKeys(
  query: MigrationContext['query'],
): Promise<void> {
  const rows = await query
    .selectFrom('identityHubPersons')
    .select(['personId', 'organizationId', 'employeeNo'])
    .execute();
  const owners = new Map<string, string>();
  const updates: Array<{ personId: string; employeeNoScopeKey: string }> = [];
  for (const row of rows) {
    const record = row as Record<string, unknown>;
    const personId = text(record.personId);
    const organizationId = present(record.organizationId);
    const employeeNo = present(record.employeeNo);
    if (!organizationId || !employeeNo) continue;
    const employeeNoScopeKey = `${organizationId}|${employeeNo}`;
    const owner = owners.get(employeeNoScopeKey);
    if (owner !== undefined) {
      throw new Error(
        `Cannot add a unique employeeNoScopeKey index on identityHubPersons: "${employeeNoScopeKey}" is already used by "${owner}" and "${personId}". Resolve the duplicate before migrating.`,
      );
    }
    owners.set(employeeNoScopeKey, personId);
    updates.push({ personId, employeeNoScopeKey });
  }
  for (const update of updates) {
    await query
      .updateTable('identityHubPersons')
      .set({ employeeNoScopeKey: update.employeeNoScopeKey })
      .where('personId', '=', update.personId)
      .execute();
  }
}

async function backfillIdentityLinks(
  query: MigrationContext['query'],
): Promise<void> {
  const rows = await query
    .selectFrom('identityHubPersonIdentities')
    .select(['identityId', 'providerId', 'identityKey', 'status', 'createdAt'])
    .execute();
  const owners = new Map<string, Map<string, string>>();
  const updates: Array<{
    identityId: string;
    patch: Record<string, unknown>;
  }> = [];
  for (const row of rows) {
    const record = row as Record<string, unknown>;
    const identityId = text(record.identityId);
    const status = text(record.status);
    const patch: Record<string, unknown> = {};
    if (status === 'active' || status === 'pending') {
      const providerId = text(record.providerId);
      const identityKey = present(record.identityKey);
      if (!identityKey) {
        throw new Error(
          `Cannot backfill identityHubPersonIdentities.${identityId}: status is "${status}" but identityKey is empty.`,
        );
      }
      const byProvider = owners.get(providerId) ?? new Map<string, string>();
      const owner = byProvider.get(identityKey);
      if (owner !== undefined) {
        throw new Error(
          `Cannot add a unique (providerId, liveIdentityKey) index on identityHubPersonIdentities: provider "${providerId}" key "${identityKey}" is already used by "${owner}" and "${identityId}". Resolve the duplicate before migrating.`,
        );
      }
      byProvider.set(identityKey, identityId);
      owners.set(providerId, byProvider);
      patch.liveIdentityKey = identityKey;
    }
    if (status === 'active') {
      patch.linkedAt = asDate(record.createdAt);
    }
    if (Object.keys(patch).length === 0) continue;
    updates.push({ identityId, patch });
  }
  for (const update of updates) {
    await query
      .updateTable('identityHubPersonIdentities')
      .set(update.patch)
      .where('identityId', '=', update.identityId)
      .execute();
  }
}

async function backfillAppColumns(
  query: MigrationContext['query'],
): Promise<void> {
  const rows = await query
    .selectFrom('identityHubApps')
    .select(['appId', 'metadata'])
    .execute();
  for (const row of rows) {
    const record = row as Record<string, unknown>;
    const metadata = recordObject(record.metadata);
    if (!metadata) continue;
    const patch: Record<string, unknown> = {};
    const appKind = boundedText(metadata.appKind, 32);
    if (appKind) patch.appKind = appKind;
    if (typeof metadata.releaseEligible === 'boolean') {
      patch.releaseEligible = metadata.releaseEligible;
    }
    const repository = boundedText(metadata.repository, 512);
    if (repository) patch.repository = repository;
    if (Object.keys(patch).length === 0) continue;
    await query
      .updateTable('identityHubApps')
      .set(patch)
      .where('appId', '=', text(record.appId))
      .execute();
  }
}

/**
 * Copies `releaseId` onto `currentReleaseId` and rewrites registry vocabulary.
 * `deploymentId` is not derived from `environment`, so `production` → `prod`
 * does not rename an existing deployment.
 */
async function backfillDeployments(
  query: MigrationContext['query'],
): Promise<void> {
  const rows = await query
    .selectFrom('identityHubAppDeployments')
    .select(['deploymentId', 'releaseId'])
    .execute();
  for (const row of rows) {
    const record = row as Record<string, unknown>;
    const releaseId = present(record.releaseId);
    if (!releaseId) continue;
    await query
      .updateTable('identityHubAppDeployments')
      .set({ currentReleaseId: releaseId })
      .where('deploymentId', '=', text(record.deploymentId))
      .execute();
  }
  await query
    .updateTable('identityHubAppDeployments')
    .set({ status: 'suspended' })
    .where('status', '=', 'disabled')
    .execute();
  await query
    .updateTable('identityHubAppDeployments')
    .set({ environment: 'prod' })
    .where('environment', '=', 'production')
    .execute();
}

function recordObject(value: unknown): Record<string, unknown> | null {
  if (typeof value === 'string') {
    try {
      return recordObject(JSON.parse(value));
    } catch {
      return null;
    }
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function boundedText(value: unknown, max: number): string | null {
  const textValue = present(value);
  if (!textValue || textValue.length > max) return null;
  return textValue;
}

function present(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  if (value.trim().length === 0) return null;
  return value;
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

function asDate(value: unknown): Date {
  if (value instanceof Date && !Number.isNaN(value.getTime())) return value;
  if (typeof value === 'string' || typeof value === 'number') {
    const parsed = new Date(value);
    if (!Number.isNaN(parsed.getTime())) return parsed;
  }
  return new Date();
}

export default migration;
