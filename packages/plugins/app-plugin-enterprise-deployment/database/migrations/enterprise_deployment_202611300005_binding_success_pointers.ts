import { defineMigration, type MigrationDefinition } from '@nocobase/db';

/**
 * Success pointers on a binding. Both stay null until the first verified
 * deploy writes them in the same transaction that marks the binding active.
 * A failed or unknown first deploy leaves them empty.
 *
 * Collection names are spelled here. This file does not import live tables.
 */
const migration: MigrationDefinition = defineMigration({
  name: 'enterprise_deployment_202611300005_binding_success_pointers',

  async up({ builder }) {
    await builder.alterCollection(
      'enterpriseDeploymentBindings',
      (collection) => {
        collection.string('currentDeploymentId', { length: 128 }).nullable();
        collection.string('currentReleaseId', { length: 128 }).nullable();
      },
    );
  },

  async down({ builder }) {
    await builder.alterCollection(
      'enterpriseDeploymentBindings',
      (collection) => {
        collection.dropField('currentReleaseId');
        collection.dropField('currentDeploymentId');
      },
    );
  },
});

export default migration;
