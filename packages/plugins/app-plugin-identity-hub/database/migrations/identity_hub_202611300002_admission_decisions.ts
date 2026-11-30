import {
  defineMigration,
  type MigrationContext,
  type MigrationDefinition,
} from '@nocobase/db';

/**
 * Stores one release-admission decision per evaluation.
 *
 * `identityHubAdmissionDecisions` is append-only at the schema level: each
 * evaluate call inserts a row and never updates it. Reading a decision does
 * not evaluate again. Collection names are spelled here. This file does not
 * import live tables.
 */
const migration: MigrationDefinition = defineMigration({
  name: 'identity_hub_202611300002_admission_decisions',

  async up({ builder }: MigrationContext) {
    await builder.createCollection(
      'identityHubAdmissionDecisions',
      (collection) => {
        collection.string('decisionId', { length: 64 }).primary().notNull();
        collection.string('deploymentId', { length: 128 }).notNull();
        collection.json('input').notNull();
        collection.json('checks').notNull();
        collection.string('outcome', { length: 32 }).notNull();
        collection.string('reason', { length: 1024 }).nullable();
        collection.string('actorId', { length: 64 }).nullable();
        collection.datetime('createdAt').notNull();
        collection.index('deploymentId', {
          name: 'idx_identity_hub_admission_decisions_deployment',
        });
      },
    );
  },

  async down({ builder }: MigrationContext) {
    await builder.dropCollection('identityHubAdmissionDecisions');
  },
});

export default migration;
