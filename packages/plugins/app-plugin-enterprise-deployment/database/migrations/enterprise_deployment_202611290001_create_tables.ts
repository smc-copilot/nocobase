import { defineMigration, type MigrationDefinition } from '@nocobase/db';

/**
 * Bindings and operations for the enterprise deployment orchestrator.
 *
 * `releaseAppId` and `hubDeploymentId` are unique when set. SQL unique
 * indexes treat NULL as distinct, so several bindings may omit them until
 * an identifier is assigned. `hostScopeId` is the environment id, derived
 * on the server. Clients cannot set it.
 *
 * Collection names are spelled here. This file does not import live tables.
 */
const migration: MigrationDefinition = defineMigration({
  name: 'enterprise_deployment_202611290001_create_tables',

  async up({ builder }) {
    await builder.createCollection(
      'enterpriseDeploymentBindings',
      (collection) => {
        collection.string('bindingId', { length: 64 }).primary().notNull();
        collection.string('logicalAppId', { length: 128 }).notNull();
        collection.string('environmentId', { length: 128 }).notNull();
        collection.string('releaseAppId', { length: 128 }).nullable();
        collection.string('hostScopeId', { length: 128 }).notNull();
        collection.string('hubDeploymentId', { length: 128 }).nullable();
        collection.string('identityMode', { length: 32 }).notNull();
        collection.string('identityState', { length: 32 }).notNull();
        collection.integer('configRevision').notNull().defaultTo(1);
        collection.integer('lifecycleRevision').notNull().defaultTo(1);
        collection.string('status', { length: 32 }).notNull();
        collection.datetime('createdAt').notNull();
        collection.datetime('updatedAt').notNull();
        collection.unique(['logicalAppId', 'environmentId'], {
          name: 'uq_enterprise_deployment_bindings_logical_env',
          mode: 'index',
        });
        collection.unique('releaseAppId', {
          name: 'uq_enterprise_deployment_bindings_release_app',
          mode: 'index',
        });
        collection.unique('hubDeploymentId', {
          name: 'uq_enterprise_deployment_bindings_hub_deployment',
          mode: 'index',
        });
      },
    );

    await builder.createCollection(
      'enterpriseDeploymentOperations',
      (collection) => {
        collection.string('operationId', { length: 64 }).primary().notNull();
        collection.string('bindingId', { length: 64 }).notNull();
        collection.string('type', { length: 32 }).notNull();
        collection.string('idempotencyKey', { length: 128 }).notNull();
        collection.string('payloadHash', { length: 64 }).notNull();
        collection.integer('desiredRevision').notNull();
        collection.string('state', { length: 32 }).notNull();
        collection.string('step', { length: 64 }).nullable();
        collection.integer('attempt').notNull().defaultTo(1);
        collection.json('externalRefs').notNull();
        collection.string('lastErrorReason', { length: 128 }).nullable();
        collection.string('actorId', { length: 128 }).nullable();
        collection.string('traceId', { length: 128 }).notNull();
        collection.datetime('nextAttemptAt').nullable();
        collection.datetime('createdAt').notNull();
        collection.datetime('finishedAt').nullable();
        collection.unique(['bindingId', 'type', 'idempotencyKey'], {
          name: 'uq_enterprise_deployment_operations_idempotency',
          mode: 'index',
        });
        collection.index(['bindingId', 'state'], {
          name: 'idx_enterprise_deployment_operations_binding_state',
        });
        collection.foreignKey('bindingId', {
          name: 'fk_enterprise_deployment_operations_binding',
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
    await builder.dropCollection('enterpriseDeploymentOperations');
    await builder.dropCollection('enterpriseDeploymentBindings');
  },
});

export default migration;
