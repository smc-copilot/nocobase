import {
  defineMigration,
  type MigrationContext,
  type MigrationDefinition,
} from '@nocobase/db';

/**
 * Host runtime snapshot on a deployment. These columns are not the registry
 * status. A failed deploy must not replace `currentReleaseId`.
 *
 * Every new column is nullable. Deployments stored before this migration
 * have no runtime observation.
 *
 * Collection names are spelled here. This file does not import live tables.
 */
const migration: MigrationDefinition = defineMigration({
  name: 'identity_hub_202611300004_deployment_runtime',

  async up({ builder }: MigrationContext) {
    await builder.alterCollection('identityHubAppDeployments', (collection) => {
      collection.string('runtimeStatus', { length: 32 }).nullable();
      collection.string('runtimeDeploymentId', { length: 128 }).nullable();
      collection.string('runtimeReleaseId', { length: 128 }).nullable();
      collection.string('runtimeHostId', { length: 128 }).nullable();
      collection.string('runtimeVersion', { length: 128 }).nullable();
      collection.datetime('runtimeObservedAt').nullable();
      collection.string('runtimeOperationId', { length: 64 }).nullable();
      collection.integer('runtimeRevision').nullable();
      collection.integer('runtimeEventSequence').nullable();
      collection.string('runtimeErrorCode', { length: 128 }).nullable();
      collection.string('runtimeErrorMessage', { length: 1024 }).nullable();
      collection.index('runtimeStatus', {
        name: 'idx_identity_hub_app_deployments_runtime_status',
      });
    });
  },

  async down({ builder }: MigrationContext) {
    await builder.dropIndex(
      'identityHubAppDeployments',
      'idx_identity_hub_app_deployments_runtime_status',
    );
    await builder.alterCollection('identityHubAppDeployments', (collection) => {
      collection.dropField('runtimeErrorMessage');
      collection.dropField('runtimeErrorCode');
      collection.dropField('runtimeEventSequence');
      collection.dropField('runtimeRevision');
      collection.dropField('runtimeOperationId');
      collection.dropField('runtimeObservedAt');
      collection.dropField('runtimeVersion');
      collection.dropField('runtimeHostId');
      collection.dropField('runtimeReleaseId');
      collection.dropField('runtimeDeploymentId');
      collection.dropField('runtimeStatus');
    });
  },
});

export default migration;
