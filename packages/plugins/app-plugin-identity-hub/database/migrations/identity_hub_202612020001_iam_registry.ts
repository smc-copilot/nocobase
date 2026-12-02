import { defineMigration, type MigrationDefinition } from '@nocobase/db';

/**
 * Adds Identity Hub IAM registry collections: permission manifests, resources,
 * actions, roles, role permissions, assignments, policy revisions, deliveries,
 * and historical App ID aliases.
 *
 * Collection names are spelled here. This file does not import live tables.
 */
const migration: MigrationDefinition = defineMigration({
  name: 'identity_hub_202612020001_iam_registry',

  async up({ builder }) {
    await builder.createCollection(
      'identityHubPermissionManifests',
      (collection) => {
        collection.string('manifestId', { length: 64 }).primary().notNull();
        collection.string('appId', { length: 128 }).notNull();
        collection.string('packageName', { length: 255 }).notNull();
        collection.string('appVersion', { length: 64 }).notNull();
        collection.integer('manifestVersion').notNull();
        collection.string('digest', { length: 128 }).notNull();
        collection.json('payload').notNull();
        collection.string('status', { length: 32 }).notNull();
        collection.string('createdBy', { length: 64 }).nullable();
        collection.datetime('createdAt').notNull();
        collection.datetime('updatedAt').notNull();
        collection.unique(['appId', 'manifestVersion'], {
          name: 'uq_identity_hub_manifests_app_version',
          mode: 'index',
        });
        collection.index('appId', {
          name: 'idx_identity_hub_manifests_app',
        });
      },
    );

    await builder.createCollection(
      'identityHubPermissionResources',
      (collection) => {
        collection.string('resourceId', { length: 64 }).primary().notNull();
        collection.string('appId', { length: 128 }).notNull();
        collection.string('manifestId', { length: 64 }).notNull();
        collection.string('resourceKey', { length: 128 }).notNull();
        collection.string('displayName', { length: 255 }).notNull();
        collection.json('scopes').nullable();
        collection.string('status', { length: 32 }).notNull();
        collection.datetime('createdAt').notNull();
        collection.datetime('updatedAt').notNull();
        collection.unique(['manifestId', 'resourceKey'], {
          name: 'uq_identity_hub_resources_manifest_key',
          mode: 'index',
        });
        collection.index('appId', {
          name: 'idx_identity_hub_resources_app',
        });
      },
    );

    await builder.createCollection(
      'identityHubPermissionActions',
      (collection) => {
        collection.string('actionId', { length: 64 }).primary().notNull();
        collection.string('resourceId', { length: 64 }).notNull();
        collection.string('actionKey', { length: 128 }).notNull();
        collection.string('displayName', { length: 255 }).notNull();
        collection.datetime('createdAt').notNull();
        collection.unique(['resourceId', 'actionKey'], {
          name: 'uq_identity_hub_actions_resource_key',
          mode: 'index',
        });
        collection.index('resourceId', {
          name: 'idx_identity_hub_actions_resource',
        });
      },
    );

    await builder.createCollection('identityHubRoles', (collection) => {
      collection.string('roleId', { length: 64 }).primary().notNull();
      collection.string('appId', { length: 128 }).notNull();
      collection.string('roleKey', { length: 128 }).notNull();
      collection.string('displayName', { length: 255 }).notNull();
      collection.string('status', { length: 32 }).notNull();
      collection.integer('revision').notNull().defaultTo(1);
      collection.string('createdBy', { length: 64 }).nullable();
      collection.string('updatedBy', { length: 64 }).nullable();
      collection.datetime('createdAt').notNull();
      collection.datetime('updatedAt').notNull();
      collection.unique(['appId', 'roleKey'], {
        name: 'uq_identity_hub_roles_app_key',
        mode: 'index',
      });
      collection.index('appId', { name: 'idx_identity_hub_roles_app' });
    });

    await builder.createCollection(
      'identityHubRolePermissions',
      (collection) => {
        collection.string('bindingId', { length: 64 }).primary().notNull();
        collection.string('roleId', { length: 64 }).notNull();
        collection.string('resourceKey', { length: 128 }).notNull();
        collection.string('actionKey', { length: 128 }).notNull();
        collection.string('dataScope', { length: 64 }).nullable();
        collection.json('fieldScope').nullable();
        collection.string('status', { length: 32 }).notNull();
        collection.datetime('createdAt').notNull();
        collection.datetime('updatedAt').notNull();
        collection.unique(['roleId', 'resourceKey', 'actionKey'], {
          name: 'uq_identity_hub_role_permissions',
          mode: 'index',
        });
        collection.index('roleId', {
          name: 'idx_identity_hub_role_permissions_role',
        });
      },
    );

    await builder.createCollection(
      'identityHubRoleAssignments',
      (collection) => {
        collection.string('assignmentId', { length: 64 }).primary().notNull();
        collection.string('appId', { length: 128 }).notNull();
        collection.string('roleKey', { length: 128 }).notNull();
        collection.string('subjectType', { length: 32 }).notNull();
        collection.string('subjectId', { length: 64 }).notNull();
        collection.string('status', { length: 32 }).notNull();
        collection.string('source', { length: 32 }).notNull();
        collection.datetime('validFrom').nullable();
        collection.datetime('validTo').nullable();
        collection.integer('revision').notNull().defaultTo(1);
        collection.string('reason', { length: 512 }).nullable();
        collection.string('createdBy', { length: 64 }).nullable();
        collection.string('updatedBy', { length: 64 }).nullable();
        collection.datetime('createdAt').notNull();
        collection.datetime('updatedAt').notNull();
        collection.index(['appId', 'roleKey'], {
          name: 'idx_identity_hub_assignments_role',
        });
        collection.index(['subjectType', 'subjectId'], {
          name: 'idx_identity_hub_assignments_subject',
        });
        collection.index('status', {
          name: 'idx_identity_hub_assignments_status',
        });
      },
    );

    await builder.createCollection(
      'identityHubPolicyRevisions',
      (collection) => {
        collection.string('policyId', { length: 64 }).primary().notNull();
        collection.string('appId', { length: 128 }).notNull();
        collection.string('deploymentId', { length: 128 }).notNull();
        collection.integer('policyRevision').notNull();
        collection.integer('manifestVersion').notNull();
        collection.string('policyDigest', { length: 128 }).notNull();
        collection.json('payload').notNull();
        collection.string('publishedBy', { length: 64 }).nullable();
        collection.string('reason', { length: 512 }).nullable();
        collection.datetime('publishedAt').notNull();
        collection.unique(['deploymentId', 'policyRevision'], {
          name: 'uq_identity_hub_policies_deployment_revision',
          mode: 'index',
        });
        collection.index('appId', {
          name: 'idx_identity_hub_policies_app',
        });
      },
    );

    await builder.createCollection(
      'identityHubPolicyDeliveries',
      (collection) => {
        collection.string('deliveryId', { length: 64 }).primary().notNull();
        collection.string('policyId', { length: 64 }).notNull();
        collection.string('deploymentId', { length: 128 }).notNull();
        collection.string('status', { length: 32 }).notNull();
        collection.integer('attempts').notNull().defaultTo(0);
        collection.text('lastError').nullable();
        collection.integer('acknowledgedRevision').nullable();
        collection.datetime('acknowledgedAt').nullable();
        collection.datetime('lastAttemptAt').nullable();
        collection.datetime('createdAt').notNull();
        collection.datetime('updatedAt').notNull();
        collection.unique(['policyId', 'deploymentId'], {
          name: 'uq_identity_hub_deliveries_policy_deployment',
          mode: 'index',
        });
        collection.index('deploymentId', {
          name: 'idx_identity_hub_deliveries_deployment',
        });
        collection.index('status', {
          name: 'idx_identity_hub_deliveries_status',
        });
      },
    );

    await builder.createCollection('identityHubAppIdAliases', (collection) => {
      collection.string('aliasAppId', { length: 128 }).primary().notNull();
      collection.string('canonicalAppId', { length: 128 }).notNull();
      collection.string('aliasPackageName', { length: 255 }).nullable();
      collection.string('canonicalPackageName', { length: 255 }).nullable();
      collection.string('batchId', { length: 64 }).notNull();
      collection.string('actorId', { length: 64 }).nullable();
      collection.string('reason', { length: 512 }).nullable();
      collection.datetime('effectiveAt').notNull();
      collection.index('canonicalAppId', {
        name: 'idx_identity_hub_aliases_canonical',
      });
    });
  },

  async down({ builder }) {
    await builder.dropCollection('identityHubAppIdAliases');
    await builder.dropCollection('identityHubPolicyDeliveries');
    await builder.dropCollection('identityHubPolicyRevisions');
    await builder.dropCollection('identityHubRoleAssignments');
    await builder.dropCollection('identityHubRolePermissions');
    await builder.dropCollection('identityHubRoles');
    await builder.dropCollection('identityHubPermissionActions');
    await builder.dropCollection('identityHubPermissionResources');
    await builder.dropCollection('identityHubPermissionManifests');
  },
});

export default migration;
