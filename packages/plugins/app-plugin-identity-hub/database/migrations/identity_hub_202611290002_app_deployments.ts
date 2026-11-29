import {
  defineMigration,
  type MigrationContext,
  type MigrationDefinition,
} from '@nocobase/db';

/**
 * Splits a logical application from its deployments.
 *
 * Each existing `identityHubApps` row becomes one deployment whose id is
 * `${appId}-${environment}`, with a blank environment stored as `production`.
 * Memberships move from `appId` to that `deploymentId`. OIDC client fields
 * leave the application row. `down` copies the preferred deployment (production
 * when one exists) back onto the application and restores membership `appId`.
 *
 * The query adapter has no string-concatenation expression, so each row is
 * copied with a bounded read-then-write. Collection names are spelled here.
 */
const migration: MigrationDefinition = defineMigration({
  name: 'identity_hub_202611290002_app_deployments',

  async up({ builder, query }: MigrationContext) {
    await builder.createCollection(
      'identityHubAppDeployments',
      (collection) => {
        collection.string('deploymentId', { length: 128 }).primary().notNull();
        collection.string('appId', { length: 128 }).notNull();
        collection.string('environment', { length: 64 }).notNull();
        collection.string('publicOrigin', { length: 512 }).nullable();
        collection.string('oidcClientId', { length: 255 }).nullable();
        collection.string('issuer', { length: 512 }).nullable();
        collection.json('redirectUris').nullable();
        collection.json('postLogoutRedirectUris').nullable();
        collection.string('releaseId', { length: 128 }).nullable();
        collection.string('status', { length: 32 }).notNull();
        collection.json('metadata').nullable();
        collection.string('apiKeyHash', { length: 255 }).nullable();
        collection.datetime('createdAt').notNull();
        collection.datetime('updatedAt').notNull();
        collection.unique(['appId', 'environment'], {
          name: 'uq_identity_hub_deployments_app_env',
          mode: 'index',
        });
        collection.index('appId', {
          name: 'idx_identity_hub_deployments_app',
        });
        collection.foreignKey('appId', {
          name: 'fk_identity_hub_deployments_app',
          references: {
            collection: 'identityHubApps',
            fields: ['appId'],
          },
          onDelete: 'no action',
        });
      },
    );

    const apps = await query
      .selectFrom('identityHubApps')
      .selectAll()
      .execute();
    for (const row of apps) {
      const record = row as Record<string, unknown>;
      const appId = text(record.appId);
      const environment = text(record.environment).trim() || 'production';
      await query
        .insertInto('identityHubAppDeployments')
        .values({
          deploymentId: `${appId}-${environment}`,
          appId,
          environment,
          publicOrigin: null,
          oidcClientId: record.oidcClientId ?? null,
          issuer: record.issuer ?? null,
          redirectUris: record.redirectUris ?? null,
          postLogoutRedirectUris: record.postLogoutRedirectUris ?? null,
          releaseId: null,
          status: text(record.status).trim() || 'active',
          metadata: record.metadata ?? null,
          apiKeyHash: null,
          createdAt: asDate(record.createdAt),
          updatedAt: asDate(record.updatedAt),
        })
        .execute();
    }

    await builder.alterCollection('identityHubAppMemberships', (collection) => {
      collection.string('deploymentId', { length: 128 }).nullable();
    });
    await backfillMembershipDeployments(query);

    await builder.dropConstraint(
      'identityHubAppMemberships',
      'uq_identity_hub_memberships_person_app',
    );
    await builder.dropIndex(
      'identityHubAppMemberships',
      'idx_identity_hub_memberships_app',
    );
    await builder.alterCollection('identityHubAppMemberships', (collection) => {
      collection.dropField('appId');
    });
    await builder.alterField('identityHubAppMemberships', 'deploymentId', {
      type: 'string',
      length: 128,
      nullable: false,
    });
    await builder.alterCollection('identityHubAppMemberships', (collection) => {
      collection.unique(['personId', 'deploymentId'], {
        name: 'uq_identity_hub_memberships_person_deployment',
        mode: 'index',
      });
      collection.index('deploymentId', {
        name: 'idx_identity_hub_memberships_deployment',
      });
    });

    await builder.alterCollection('identityHubApps', (collection) => {
      collection.dropField('environment');
      collection.dropField('oidcClientId');
      collection.dropField('issuer');
      collection.dropField('redirectUris');
      collection.dropField('postLogoutRedirectUris');
      collection.string('packageName', { length: 255 }).nullable();
    });
  },

  async down({ builder, query }: MigrationContext) {
    await builder.alterCollection('identityHubApps', (collection) => {
      collection.string('environment', { length: 64 }).nullable();
      collection.string('oidcClientId', { length: 255 }).nullable();
      collection.string('issuer', { length: 512 }).nullable();
      collection.json('redirectUris').nullable();
      collection.json('postLogoutRedirectUris').nullable();
    });
    await restoreAppsFromDeployments(query);
    await builder.alterField('identityHubApps', 'environment', {
      type: 'string',
      length: 64,
      nullable: false,
    });
    await builder.alterCollection('identityHubApps', (collection) => {
      collection.dropField('packageName');
    });

    await builder.alterCollection('identityHubAppMemberships', (collection) => {
      collection.string('appId', { length: 128 }).nullable();
    });
    await restoreMembershipApps(query);
    await builder.dropConstraint(
      'identityHubAppMemberships',
      'uq_identity_hub_memberships_person_deployment',
    );
    await builder.dropIndex(
      'identityHubAppMemberships',
      'idx_identity_hub_memberships_deployment',
    );
    await builder.alterCollection('identityHubAppMemberships', (collection) => {
      collection.dropField('deploymentId');
    });
    await builder.alterField('identityHubAppMemberships', 'appId', {
      type: 'string',
      length: 128,
      nullable: false,
    });
    await builder.alterCollection('identityHubAppMemberships', (collection) => {
      collection.unique(['personId', 'appId'], {
        name: 'uq_identity_hub_memberships_person_app',
        mode: 'index',
      });
      collection.index('appId', {
        name: 'idx_identity_hub_memberships_app',
      });
    });

    await builder.dropCollection('identityHubAppDeployments');
  },
});

async function backfillMembershipDeployments(
  query: MigrationContext['query'],
): Promise<void> {
  const apps = await query
    .selectFrom('identityHubApps')
    .select(['appId', 'environment'])
    .execute();
  const deploymentIds = new Map<string, string>();
  for (const row of apps) {
    const record = row as Record<string, unknown>;
    const appId = text(record.appId);
    deploymentIds.set(appId, deploymentIdFor(appId, record.environment));
  }
  const memberships = await query
    .selectFrom('identityHubAppMemberships')
    .select(['membershipId', 'appId'])
    .execute();
  for (const row of memberships) {
    const record = row as Record<string, unknown>;
    const membershipId = text(record.membershipId);
    const appId = text(record.appId);
    const deploymentId = deploymentIds.get(appId);
    if (!deploymentId) {
      throw new Error(
        `Cannot backfill identityHubAppMemberships.${membershipId}: identityHubApps has no row for appId "${appId}".`,
      );
    }
    await query
      .updateTable('identityHubAppMemberships')
      .set({ deploymentId })
      .where('membershipId', '=', membershipId)
      .execute();
  }
}

async function restoreAppsFromDeployments(
  query: MigrationContext['query'],
): Promise<void> {
  const deployments = await query
    .selectFrom('identityHubAppDeployments')
    .select([
      'appId',
      'environment',
      'oidcClientId',
      'issuer',
      'redirectUris',
      'postLogoutRedirectUris',
    ])
    .execute();
  const chosen = new Map<string, Record<string, unknown>>();
  for (const row of deployments) {
    const record = row as Record<string, unknown>;
    const appId = text(record.appId);
    const current = chosen.get(appId);
    const nextIsProduction = text(record.environment).trim() === 'production';
    const currentIsProduction =
      current !== undefined &&
      text(current.environment).trim() === 'production';
    if (!current || (nextIsProduction && !currentIsProduction)) {
      chosen.set(appId, record);
    }
  }
  for (const [appId, row] of chosen) {
    await query
      .updateTable('identityHubApps')
      .set({
        environment: text(row.environment).trim() || 'production',
        oidcClientId: row.oidcClientId ?? null,
        issuer: row.issuer ?? null,
        redirectUris: row.redirectUris ?? null,
        postLogoutRedirectUris: row.postLogoutRedirectUris ?? null,
      })
      .where('appId', '=', appId)
      .execute();
  }
  await query
    .updateTable('identityHubApps')
    .set({ environment: 'production' })
    .where('environment', 'is', null)
    .execute();
}

async function restoreMembershipApps(
  query: MigrationContext['query'],
): Promise<void> {
  const deployments = await query
    .selectFrom('identityHubAppDeployments')
    .select(['deploymentId', 'appId'])
    .execute();
  const appIds = new Map<string, string>();
  for (const row of deployments) {
    const record = row as Record<string, unknown>;
    appIds.set(text(record.deploymentId), text(record.appId));
  }
  const memberships = await query
    .selectFrom('identityHubAppMemberships')
    .select(['membershipId', 'deploymentId'])
    .execute();
  for (const row of memberships) {
    const record = row as Record<string, unknown>;
    const membershipId = text(record.membershipId);
    const deploymentId = text(record.deploymentId);
    const appId = appIds.get(deploymentId);
    if (!appId) {
      throw new Error(
        `Cannot restore identityHubAppMemberships.${membershipId}: identityHubAppDeployments has no row for deploymentId "${deploymentId}".`,
      );
    }
    await query
      .updateTable('identityHubAppMemberships')
      .set({ appId })
      .where('membershipId', '=', membershipId)
      .execute();
  }
}

function deploymentIdFor(appId: string, environment: unknown): string {
  return `${appId}-${text(environment).trim() || 'production'}`;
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
