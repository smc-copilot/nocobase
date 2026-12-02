import { defineMigration, type MigrationDefinition } from '@nocobase/db';

/**
 * Maps a Portal catalog row to an Identity Hub App ID. Catalog registration
 * still does not grant access; Hub Membership remains the internal admission
 * authority.
 */
const migration: MigrationDefinition = defineMigration({
  name: 'enterprise_app_portal_202612020001_hub_app_id',

  async up({ builder }) {
    await builder.alterCollection(
      'enterprisePortalApplications',
      (collection) => {
        collection.string('hubAppId', { length: 128 }).nullable();
      },
    );
  },

  async down({ builder }) {
    await builder.alterCollection(
      'enterprisePortalApplications',
      (collection) => {
        collection.dropField('hubAppId');
      },
    );
  },
});

export default migration;
