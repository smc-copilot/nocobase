import { defineMigration, type MigrationDefinition } from '@nocobase/db';

/**
 * Maps a broker account subject to a Person.
 * The broker is not the person authority. This file does not import live
 * collection definitions. The client secret is not a column.
 */
const migration: MigrationDefinition = defineMigration({
  name: 'identity_hub_202611290003_broker_subjects',

  async up({ builder }) {
    await builder.createCollection(
      'identityHubBrokerSubjects',
      (collection) => {
        collection.string('mappingId', { length: 64 }).primary().notNull();
        collection.string('brokerId', { length: 128 }).notNull();
        collection.string('brokerIssuer', { length: 512 }).notNull();
        collection.string('brokerSubject', { length: 255 }).notNull();
        collection.string('personId', { length: 64 }).notNull();
        collection.string('status', { length: 32 }).notNull();
        collection.integer('revision').notNull().defaultTo(1);
        collection.datetime('createdAt').notNull();
        collection.datetime('updatedAt').notNull();
        collection.unique(['brokerId', 'brokerIssuer', 'brokerSubject'], {
          name: 'uq_identity_hub_broker_subjects',
          mode: 'index',
        });
        collection.index('personId', {
          name: 'idx_identity_hub_broker_subjects_person',
        });
      },
    );
  },

  async down({ builder }) {
    await builder.dropCollection('identityHubBrokerSubjects');
  },
});

export default migration;
