import {
  defineMigration,
  type MigrationContext,
  type MigrationDefinition,
} from '@nocobase/db';

/**
 * Records the executor lease generation an admission decision was bound to.
 *
 * The column is nullable. Decisions stored before this migration, and
 * evaluations that have no generation yet, leave it empty. Stage two
 * compares the generation only when the decision recorded one.
 *
 * Collection names are spelled here. This file does not import live tables.
 */
const migration: MigrationDefinition = defineMigration({
  name: 'identity_hub_202611300005_admission_lease_generation',

  async up({ builder }: MigrationContext) {
    await builder.alterCollection(
      'identityHubAdmissionDecisions',
      (collection) => {
        collection.integer('leaseGeneration').nullable();
      },
    );
  },

  async down({ builder }: MigrationContext) {
    await builder.alterCollection(
      'identityHubAdmissionDecisions',
      (collection) => {
        collection.dropField('leaseGeneration');
      },
    );
  },
});

export default migration;
