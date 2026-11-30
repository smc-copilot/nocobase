import { defineMigration, type MigrationDefinition } from '@nocobase/db';

/**
 * Outbox for Hub runtime writeback. A row is inserted in the same database
 * transaction as the operation state it reports. `payloadHash` dedupes a
 * repeated snapshot. Delivery status is pending, delivered, or failed
 * (dead letter).
 *
 * Collection names are spelled here. This file does not import live tables.
 */
const migration: MigrationDefinition = defineMigration({
  name: 'enterprise_deployment_202611300004_hub_sync_outbox',

  async up({ builder }) {
    await builder.createCollection(
      'enterpriseDeploymentHubSyncOutbox',
      (collection) => {
        collection.string('outboxId', { length: 64 }).primary().notNull();
        collection.string('operationId', { length: 64 }).notNull();
        collection.string('bindingId', { length: 64 }).notNull();
        collection.string('hubDeploymentId', { length: 128 }).notNull();
        collection.string('eventType', { length: 64 }).notNull();
        collection.integer('eventSequence').notNull();
        collection.json('payload').notNull();
        collection.string('payloadHash', { length: 64 }).notNull();
        collection.string('status', { length: 32 }).notNull();
        collection.integer('attempt').notNull().defaultTo(0);
        collection.datetime('nextAttemptAt').nullable();
        collection.string('lastError', { length: 128 }).nullable();
        collection.datetime('createdAt').notNull();
        collection.datetime('deliveredAt').nullable();
        collection.unique('payloadHash', {
          name: 'uq_enterprise_deployment_outbox_payload_hash',
          mode: 'index',
        });
        collection.unique(['operationId', 'eventSequence'], {
          name: 'uq_enterprise_deployment_outbox_event',
          mode: 'index',
        });
        collection.index(['status', 'nextAttemptAt'], {
          name: 'idx_enterprise_deployment_outbox_status_next',
        });
        collection.foreignKey('operationId', {
          name: 'fk_enterprise_deployment_outbox_operation',
          references: {
            collection: 'enterpriseDeploymentOperations',
            fields: ['operationId'],
          },
          onDelete: 'no action',
        });
        collection.foreignKey('bindingId', {
          name: 'fk_enterprise_deployment_outbox_binding',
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
    await builder.dropCollection('enterpriseDeploymentHubSyncOutbox');
  },
});

export default migration;
