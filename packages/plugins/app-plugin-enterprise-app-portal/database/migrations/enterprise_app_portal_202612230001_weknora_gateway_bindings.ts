import { defineMigration, type MigrationDefinition } from '@nocobase/db';

/**
 * Local custody for weknora-gateway employee bindings. Does not call the
 * gateway, NEW-API, or native WeKnora, and does not alter older migrations.
 */
const migration: MigrationDefinition = defineMigration({
  name: 'enterprise_app_portal_202612230001_weknora_gateway_bindings',

  async up({ builder }) {
    await builder.createCollection(
      'enterprisePortalWeKnoraGatewayBindings',
      (collection) => {
        collection.string('id', { length: 64 }).notNull();
        collection.string('memberId', { length: 64 }).notNull();
        collection.string('gatewayScope', { length: 256 }).notNull();
        collection.string('subjectIdAtBind', { length: 128 }).nullable();
        collection.string('employeeNoAtBind', { length: 64 }).notNull();
        collection.string('emailAtBind', { length: 256 }).notNull();
        collection.string('userState', { length: 32 }).nullable();
        collection.text('sealedBusinessKey').nullable();
        collection.integer('businessKeyVersion').nullable();
        collection.string('userRequestId', { length: 128 }).nullable();
        collection.datetime('userConfirmedAt').nullable();
        collection.string('modelState', { length: 32 }).nullable();
        collection.integer('confirmedDefaults').nullable();
        collection.boolean('libraryReady').nullable();
        collection.string('sourceKeyId', { length: 64 }).nullable();
        collection.string('sourceKeyStamp', { length: 64 }).nullable();
        collection.string('modelRequestId', { length: 128 }).nullable();
        collection.datetime('modelsConfirmedAt').nullable();
        collection.string('lastAction', { length: 32 }).nullable();
        collection.string('lastResult', { length: 32 }).nullable();
        collection.string('reason', { length: 64 }).nullable();
        collection.string('lastRequestId', { length: 128 }).nullable();
        collection.string('pendingInputStamp', { length: 64 }).nullable();
        collection.string('leaseOwner', { length: 64 }).nullable();
        collection.datetime('leaseUntil').nullable();
        collection.integer('fence').notNull();
        collection.integer('rev').notNull();
        collection.datetime('createdAt').notNull();
        collection.datetime('updatedAt').notNull();
        collection.primary('id', {
          name: 'pk_enterprise_portal_weknora_gateway_bindings',
        });
        collection.unique(['memberId', 'gatewayScope'], {
          name: 'uq_enterprise_portal_weknora_gateway_member',
        });
        collection.index(['gatewayScope', 'employeeNoAtBind'], {
          name: 'ix_enterprise_portal_weknora_gateway_employee',
        });
      },
    );
  },

  async down({ builder }) {
    await builder.dropCollection('enterprisePortalWeKnoraGatewayBindings');
  },
});

export default migration;
