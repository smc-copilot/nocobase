import { defineMigration, type MigrationDefinition } from '@nocobase/db';

/**
 * Who may view or operate one binding. Revocation sets `revokedAt` and keeps
 * the row. `(bindingId, userId)` stays unique, so a later grant updates it.
 *
 * Collection names are spelled here. This file does not import live tables.
 */
const migration: MigrationDefinition = defineMigration({
  name: 'enterprise_deployment_202611300002_binding_publishers',

  async up({ builder }) {
    await builder.createCollection(
      'enterpriseDeploymentBindingPublishers',
      (collection) => {
        collection.string('assignmentId', { length: 64 }).primary().notNull();
        collection.string('bindingId', { length: 64 }).notNull();
        collection.string('userId', { length: 64 }).notNull();
        collection.string('role', { length: 32 }).notNull();
        collection.string('grantedBy', { length: 64 }).nullable();
        collection.datetime('grantedAt').notNull();
        collection.datetime('revokedAt').nullable();
        collection.integer('revision').notNull().defaultTo(1);
        collection.datetime('createdAt').notNull();
        collection.datetime('updatedAt').notNull();
        collection.unique(['bindingId', 'userId'], {
          name: 'uq_enterprise_deployment_binding_publishers_binding_user',
          mode: 'index',
        });
        collection.index('userId', {
          name: 'idx_enterprise_deployment_binding_publishers_user',
        });
        collection.foreignKey('bindingId', {
          name: 'fk_enterprise_deployment_binding_publishers_binding',
          references: {
            collection: 'enterpriseDeploymentBindings',
            fields: ['bindingId'],
          },
          onDelete: 'no action',
        });
      },
    );
  },

  async down({ builder }) {
    await builder.dropCollection('enterpriseDeploymentBindingPublishers');
  },
});

export default migration;
