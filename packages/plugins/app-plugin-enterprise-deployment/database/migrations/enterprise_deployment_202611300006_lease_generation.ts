import { defineMigration, type MigrationDefinition } from '@nocobase/db';

/**
 * Monotonic fencing token for an operation lease. Acquire increments it.
 * A later owner, a renewal, and a result write all require the generation
 * they were given, so a stale owner cannot overwrite the row.
 *
 * Collection names are spelled here. This file does not import live tables.
 */
const migration: MigrationDefinition = defineMigration({
  name: 'enterprise_deployment_202611300006_lease_generation',

  async up({ builder }) {
    await builder.alterCollection(
      'enterpriseDeploymentOperations',
      (collection) => {
        collection.integer('leaseGeneration').notNull().defaultTo(0);
      },
    );
  },

  async down({ builder }) {
    await builder.alterCollection(
      'enterpriseDeploymentOperations',
      (collection) => {
        collection.dropField('leaseGeneration');
      },
    );
  },
});

export default migration;
