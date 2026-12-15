import { defineMigration, type MigrationDefinition } from '@nocobase/db';

/**
 * Creates the WeKnora instance-config and capability-check snapshot tables.
 * Does not scan or adopt remote users or spaces. No plaintext secrets.
 *
 * Shape is spelled out here rather than imported from a live collection
 * definition so a later schema change cannot alter what this migration
 * already applied.
 */
const migration: MigrationDefinition = defineMigration({
  name: 'enterprise_app_portal_202612030001_weknora_instances',

  async up({ builder }) {
    await builder.createCollection(
      'enterprisePortalWeKnoraInstances',
      (collection) => {
        collection.string('id', { length: 64 }).notNull();
        collection.string('appCode', { length: 64 }).notNull();
        collection.string('deploymentKey', { length: 128 }).notNull();
        collection.string('apiBaseUrl', { length: 512 }).notNull();
        collection.string('expectedVersion', { length: 32 }).notNull();
        collection.boolean('managementEnabled', {
          nullable: false,
          defaultValue: false,
        });
        collection.string('platformApiKeyRef', { length: 128 }).nullable();
        collection
          .string('systemAdminCredentialRef', { length: 128 })
          .nullable();
        collection.text('tenantOperatorCredentialRefs').nullable();
        collection.text('sourceTenantKeyRefs').nullable();
        collection.string('accountControlMode', { length: 32 }).notNull();
        collection.string('catalogAppTypeSnapshot', { length: 32 }).notNull();
        collection.string('casdoorAppKeySnapshot', { length: 128 }).nullable();
        collection.boolean('writeFrozen', {
          nullable: false,
          defaultValue: false,
        });
        collection.string('freezeReason', { length: 64 }).nullable();
        collection.integer('revision', { nullable: false, defaultValue: 1 });
        collection.datetime('createdAt').notNull();
        collection.datetime('updatedAt').notNull();

        collection.primary('id', {
          name: 'pk_enterprise_portal_weknora_instances',
        });
        collection.unique('appCode', {
          name: 'uq_enterprise_portal_weknora_app_code',
          mode: 'index',
        });
        collection.unique('deploymentKey', {
          name: 'uq_enterprise_portal_weknora_deployment_key',
          mode: 'index',
        });
        collection.unique('apiBaseUrl', {
          name: 'uq_enterprise_portal_weknora_api_base_url',
          mode: 'index',
        });
      },
    );

    await builder.createCollection(
      'enterprisePortalWeKnoraCapabilityChecks',
      (collection) => {
        collection.string('id', { length: 64 }).notNull();
        collection.string('instanceId', { length: 64 }).notNull();
        collection.datetime('checkedAt').notNull();
        collection.string('networkStatus', { length: 64 }).notNull();
        collection.string('versionStatus', { length: 64 }).notNull();
        collection.string('platformCredentialStatus', { length: 64 }).notNull();
        collection.string('userManagementStatus', { length: 64 }).notNull();
        collection.string('spaceOperationsStatus', { length: 64 }).notNull();
        collection.string('rbacEnforcementStatus', { length: 64 }).notNull();
        collection.string('modelsAgentsStatus', { length: 64 }).notNull();
        collection.string('sharingStatus', { length: 64 }).notNull();
        collection.text('sanitizedEvidence').nullable();
        collection.datetime('createdAt').notNull();

        collection.primary('id', {
          name: 'pk_enterprise_portal_weknora_checks',
        });
        collection.index(['instanceId', 'checkedAt'], {
          name: 'idx_enterprise_portal_weknora_checks_instance',
        });
      },
    );
  },

  async down({ builder }) {
    await builder.dropCollection('enterprisePortalWeKnoraCapabilityChecks');
    await builder.dropCollection('enterprisePortalWeKnoraInstances');
  },
});

export default migration;
