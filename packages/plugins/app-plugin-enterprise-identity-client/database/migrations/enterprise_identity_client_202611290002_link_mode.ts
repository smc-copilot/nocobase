import { defineMigration, type MigrationDefinition } from '@nocobase/db';

/**
 * Stores the authenticated local user id for a linkMode OIDC transaction.
 *
 * When `enterpriseIdentityClient.linkMode` is true, login records the current
 * session user here so the callback binds that person without creating an
 * account. Collection names are spelled here and do not import live tables.
 */
const migration: MigrationDefinition = defineMigration({
  name: 'enterprise_identity_client_202611290002_link_mode',

  async up({ builder }) {
    await builder.alterCollection(
      'enterpriseIdentityOidcTransactions',
      (collection) => {
        collection.string('linkLocalUserId', { length: 64 }).nullable();
      },
    );
  },

  async down({ builder }) {
    await builder.alterCollection(
      'enterpriseIdentityOidcTransactions',
      (collection) => {
        collection.dropField('linkLocalUserId');
      },
    );
  },
});

export default migration;
