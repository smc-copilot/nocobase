import { defineMigration, type MigrationDefinition } from '@nocobase/db';

/**
 * Local policy projection, Hub-owned permission-set grants, and an inbox for
 * at-least-once Identity Hub events. Collection names are spelled here.
 */
const migration: MigrationDefinition = defineMigration({
  name: 'enterprise_identity_client_202612020001_policy_inbox',

  async up({ builder }) {
    await builder.createCollection('enterpriseIdentityInbox', (collection) => {
      collection.string('eventId', { length: 64 }).primary().notNull();
      collection.string('eventType', { length: 128 }).notNull();
      collection.string('personId', { length: 64 }).nullable();
      collection.string('appId', { length: 128 }).nullable();
      collection.json('payload').notNull();
      collection.string('status', { length: 32 }).notNull();
      collection.text('lastError').nullable();
      collection.integer('attempts').notNull().defaultTo(0);
      collection.datetime('processedAt').nullable();
      collection.datetime('createdAt').notNull();
      collection.datetime('updatedAt').notNull();
      collection.index('personId', {
        name: 'idx_enterprise_identity_inbox_person',
      });
      collection.index('status', {
        name: 'idx_enterprise_identity_inbox_status',
      });
    });

    await builder.createCollection(
      'enterpriseIdentityPolicyProjections',
      (collection) => {
        collection.string('projectionId', { length: 64 }).primary().notNull();
        collection.string('localUserId', { length: 64 }).notNull();
        collection.string('personId', { length: 64 }).notNull();
        collection.string('deploymentId', { length: 128 }).notNull();
        collection.integer('policyRevision').notNull();
        collection.string('policyDigest', { length: 128 }).notNull();
        collection.json('appliedRoleKeys').notNull();
        collection.string('status', { length: 32 }).notNull();
        collection.text('lastError').nullable();
        collection.datetime('acknowledgedAt').nullable();
        collection.datetime('updatedAt').notNull();
        collection.unique('localUserId', {
          name: 'uq_enterprise_identity_policy_user',
          mode: 'index',
        });
        collection.index('personId', {
          name: 'idx_enterprise_identity_policy_person',
        });
      },
    );

    await builder.createCollection(
      'enterpriseIdentityRoleGrants',
      (collection) => {
        collection.string('grantId', { length: 64 }).primary().notNull();
        collection.string('localUserId', { length: 64 }).notNull();
        collection.string('personId', { length: 64 }).notNull();
        collection.string('roleKey', { length: 128 }).notNull();
        collection.string('permissionSetKey', { length: 255 }).notNull();
        collection.datetime('createdAt').notNull();
        collection.datetime('updatedAt').notNull();
        collection.unique(['localUserId', 'permissionSetKey'], {
          name: 'uq_enterprise_identity_role_grants',
          mode: 'index',
        });
        collection.index('personId', {
          name: 'idx_enterprise_identity_role_grants_person',
        });
      },
    );
  },

  async down({ builder }) {
    await builder.dropCollection('enterpriseIdentityRoleGrants');
    await builder.dropCollection('enterpriseIdentityPolicyProjections');
    await builder.dropCollection('enterpriseIdentityInbox');
  },
});

export default migration;
