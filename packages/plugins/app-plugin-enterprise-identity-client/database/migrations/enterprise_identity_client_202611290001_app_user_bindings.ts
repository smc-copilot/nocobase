import { defineMigration, type MigrationDefinition } from '@nocobase/db';

/**
 * Local person bindings and one-time OIDC transactions.
 * `stateHash` is stored; the raw state is not. The code verifier is stored as
 * AES-256-GCM ciphertext. This file does not import live collection definitions.
 */
const migration: MigrationDefinition = defineMigration({
  name: 'enterprise_identity_client_202611290001_app_user_bindings',

  async up({ builder }) {
    await builder.createCollection('appUserBindings', (collection) => {
      collection.string('bindingId', { length: 64 }).primary().notNull();
      collection.string('personId', { length: 64 }).notNull();
      collection.string('localUserId', { length: 64 }).notNull();
      collection.string('appId', { length: 128 }).notNull();
      collection.string('deploymentId', { length: 128 }).notNull();
      collection.string('issuer', { length: 512 }).notNull();
      collection.string('subject', { length: 255 }).notNull();
      collection.string('status', { length: 32 }).notNull();
      collection.integer('personRevision').notNull().defaultTo(1);
      collection.integer('membershipRevision').notNull().defaultTo(1);
      collection.integer('sourceRevision').nullable();
      collection.datetime('lastSyncedAt').nullable();
      collection.datetime('createdAt').notNull();
      collection.datetime('updatedAt').notNull();
      collection.unique('personId', {
        name: 'uq_app_user_bindings_person',
        mode: 'index',
      });
      collection.unique('localUserId', {
        name: 'uq_app_user_bindings_user',
        mode: 'index',
      });
      collection.index('deploymentId', {
        name: 'idx_app_user_bindings_deployment',
      });
    });

    await builder.createCollection(
      'enterpriseIdentityOidcTransactions',
      (collection) => {
        collection.string('transactionId', { length: 64 }).primary().notNull();
        collection.string('stateHash', { length: 128 }).notNull();
        collection.string('nonce', { length: 255 }).notNull();
        collection.text('codeVerifierCiphertext').notNull();
        collection.string('redirectUri', { length: 2048 }).notNull();
        collection.string('returnTo', { length: 2048 }).nullable();
        collection.datetime('createdAt').notNull();
        collection.datetime('expiresAt').notNull();
        collection.datetime('consumedAt').nullable();
        collection.unique('stateHash', {
          name: 'uq_identity_client_oidc_state',
          mode: 'index',
        });
        collection.index('expiresAt', {
          name: 'idx_identity_client_oidc_expires',
        });
      },
    );
  },

  async down({ builder }) {
    await builder.dropCollection('enterpriseIdentityOidcTransactions');
    await builder.dropCollection('appUserBindings');
  },
});

export default migration;
