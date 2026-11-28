import { defineMigration, type MigrationDefinition } from '@nocobase/db';

/**
 * OIDC authorization transactions. `stateHash` and `codeVerifierCiphertext`
 * are stored. The raw verifier and the client secret are not.
 * This file does not import live collection definitions.
 */
const migration: MigrationDefinition = defineMigration({
  name: 'identity_hub_202611290001_oidc_transactions',

  async up({ builder }) {
    await builder.createCollection(
      'identityHubOidcTransactions',
      (collection) => {
        collection.string('transactionId', { length: 64 }).primary().notNull();
        collection.string('providerId', { length: 128 }).notNull();
        collection.string('stateHash', { length: 128 }).notNull();
        collection.string('nonce', { length: 255 }).notNull();
        collection.text('codeVerifierCiphertext').notNull();
        collection.string('redirectUri', { length: 2048 }).notNull();
        collection.string('createdBy', { length: 64 }).nullable();
        collection.datetime('expiresAt').notNull();
        collection.datetime('consumedAt').nullable();
        collection.datetime('createdAt').notNull();
        collection.index('providerId', {
          name: 'idx_identity_hub_oidc_tx_provider',
        });
        collection.index('expiresAt', {
          name: 'idx_identity_hub_oidc_tx_expires',
        });
      },
    );
  },

  async down({ builder }) {
    await builder.dropCollection('identityHubOidcTransactions');
  },
});

export default migration;
