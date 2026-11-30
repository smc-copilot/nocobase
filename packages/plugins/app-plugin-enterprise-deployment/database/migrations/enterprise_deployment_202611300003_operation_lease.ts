import { defineMigration, type MigrationDefinition } from '@nocobase/db';

/**
 * Lease columns so one worker owns an operation, and an index the scan uses
 * to find due work. Both columns stay nullable: an operation with no lease
 * is free to claim.
 *
 * Collection names are spelled here. This file does not import live tables.
 */
const migration: MigrationDefinition = defineMigration({
  name: 'enterprise_deployment_202611300003_operation_lease',

  async up({ builder }) {
    await builder.alterCollection(
      'enterpriseDeploymentOperations',
      (collection) => {
        collection.string('leasedBy', { length: 128 }).nullable();
        collection.datetime('leaseExpiresAt').nullable();
        collection.index(['state', 'nextAttemptAt'], {
          name: 'idx_enterprise_deployment_operations_state_next_attempt',
        });
      },
    );
  },

  async down({ builder }) {
    await builder.dropIndex(
      'enterpriseDeploymentOperations',
      'idx_enterprise_deployment_operations_state_next_attempt',
    );
    await builder.alterCollection(
      'enterpriseDeploymentOperations',
      (collection) => {
        collection.dropField('leaseExpiresAt');
        collection.dropField('leasedBy');
      },
    );
  },
});

export default migration;
