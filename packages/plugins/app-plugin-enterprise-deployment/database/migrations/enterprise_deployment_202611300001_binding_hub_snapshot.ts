import { defineMigration, type MigrationDefinition } from '@nocobase/db';

/**
 * Stores the Hub environment and the policy facts accepted at binding create.
 *
 * Both columns stay nullable so a local binding can omit them. `hubEnvironment`
 * is the Hub environment string, not the Releases environment id.
 *
 * Collection names are spelled here. This file does not import live tables.
 */
const migration: MigrationDefinition = defineMigration({
  name: 'enterprise_deployment_202611300001_binding_hub_snapshot',

  async up({ builder }) {
    await builder.alterCollection(
      'enterpriseDeploymentBindings',
      (collection) => {
        collection.string('hubEnvironment', { length: 64 }).nullable();
        collection.json('hubPolicySnapshot').nullable();
        collection.index('hubEnvironment', {
          name: 'idx_enterprise_deployment_bindings_hub_environment',
        });
      },
    );
  },

  async down({ builder }) {
    await builder.dropIndex(
      'enterpriseDeploymentBindings',
      'idx_enterprise_deployment_bindings_hub_environment',
    );
    await builder.alterCollection(
      'enterpriseDeploymentBindings',
      (collection) => {
        collection.dropField('hubPolicySnapshot');
        collection.dropField('hubEnvironment');
      },
    );
  },
});

export default migration;
