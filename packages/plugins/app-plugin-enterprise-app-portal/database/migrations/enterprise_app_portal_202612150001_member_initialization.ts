import { defineMigration, type MigrationDefinition } from '@nocobase/db';

/**
 * Local ledger for member initialization. Does not call Casdoor, Octop,
 * WeKnora, or NEW-API, and does not alter older migrations.
 */
const migration: MigrationDefinition = defineMigration({
  name: 'enterprise_app_portal_202612150001_member_initialization',

  async up({ builder }) {
    await builder.createCollection('enterprisePortalMembers', (collection) => {
      collection.string('id', { length: 64 }).notNull();
      collection.string('issuer', { length: 256 }).notNull();
      collection.string('org', { length: 128 }).notNull();
      collection.string('locator', { length: 256 }).notNull();
      collection.string('subjectId', { length: 128 }).nullable();
      collection.string('personId', { length: 64 }).nullable();
      collection.string('employeeNo', { length: 128 }).nullable();
      collection.string('email', { length: 256 }).nullable();
      collection.string('displayName', { length: 256 }).nullable();
      collection.string('identity', { length: 32 }).notNull();
      collection.string('leaseOwner', { length: 64 }).nullable();
      collection.datetime('leaseUntil').nullable();
      collection.integer('fence').notNull();
      collection.integer('rev').notNull();
      collection.datetime('createdAt').notNull();
      collection.datetime('updatedAt').notNull();
      collection.primary('id', { name: 'pk_enterprise_portal_members' });
      collection.unique(['issuer', 'org', 'locator'], {
        name: 'uq_enterprise_portal_members_locator',
      });
    });

    await builder.createCollection(
      'enterprisePortalMemberGrants',
      (collection) => {
        collection.string('id', { length: 64 }).notNull();
        collection.string('memberId', { length: 64 }).notNull();
        collection.string('appCode', { length: 128 }).notNull();
        collection.string('casdoorAppKey', { length: 128 }).notNull();
        collection.string('access', { length: 32 }).notNull();
        collection.text('sources').notNull();
        collection.boolean('stale', { nullable: false, defaultValue: true });
        collection.datetime('checkedAt').nullable();
        collection.string('batchId', { length: 64 }).nullable();
        collection.string('octopUserId', { length: 128 }).nullable();
        collection.string('grantOperationId', { length: 64 }).nullable();
        collection.string('leaseOwner', { length: 64 }).nullable();
        collection.datetime('leaseUntil').nullable();
        collection.integer('fence').notNull();
        collection.integer('rev').notNull();
        collection.datetime('createdAt').notNull();
        collection.datetime('updatedAt').notNull();
        collection.primary('id', {
          name: 'pk_enterprise_portal_member_grants',
        });
        collection.unique(['memberId', 'appCode'], {
          name: 'uq_enterprise_portal_member_grants_app',
        });
      },
    );

    await builder.createCollection(
      'enterprisePortalMemberModelKeys',
      (collection) => {
        collection.string('id', { length: 64 }).notNull();
        collection.string('memberId', { length: 64 }).notNull();
        collection.string('gatewayId', { length: 128 }).notNull();
        collection.string('issuanceId', { length: 64 }).notNull();
        collection.string('tokenName', { length: 64 }).notNull();
        collection.string('group', { length: 128 }).nullable();
        collection.string('externalTokenId', { length: 128 }).nullable();
        collection.text('sealed').nullable();
        collection.integer('keyVersion').notNull();
        collection.string('state', { length: 32 }).notNull();
        collection.text('catalog').notNull();
        collection.datetime('checkedAt').nullable();
        collection.text('roleMap').nullable();
        collection.string('leaseOwner', { length: 64 }).nullable();
        collection.datetime('leaseUntil').nullable();
        collection.integer('fence').notNull();
        collection.integer('rev').notNull();
        collection.datetime('createdAt').notNull();
        collection.datetime('updatedAt').notNull();
        collection.primary('id', {
          name: 'pk_enterprise_portal_member_model_keys',
        });
        collection.unique(['memberId', 'gatewayId'], {
          name: 'uq_enterprise_portal_member_model_keys',
        });
      },
    );

    await builder.createCollection(
      'enterprisePortalWeKnoraUserBindings',
      (collection) => {
        collection.string('id', { length: 64 }).notNull();
        collection.string('instanceId', { length: 64 }).notNull();
        collection.string('memberId', { length: 64 }).notNull();
        collection.string('locator', { length: 256 }).notNull();
        collection.string('emailAtBind', { length: 256 }).nullable();
        collection.string('weknoraUserId', { length: 128 }).nullable();
        collection.string('homeTenantId', { length: 128 }).nullable();
        collection.string('state', { length: 32 }).notNull();
        collection.datetime('verifiedAt').nullable();
        collection.string('leaseOwner', { length: 64 }).nullable();
        collection.datetime('leaseUntil').nullable();
        collection.integer('fence').notNull();
        collection.integer('rev').notNull();
        collection.datetime('createdAt').notNull();
        collection.datetime('updatedAt').notNull();
        collection.primary('id', {
          name: 'pk_enterprise_portal_weknora_user_bindings',
        });
        collection.unique(['instanceId', 'memberId'], {
          name: 'uq_enterprise_portal_weknora_user_member',
        });
      },
    );

    await builder.createCollection(
      'enterprisePortalWeKnoraSpaceBindings',
      (collection) => {
        collection.string('id', { length: 64 }).notNull();
        collection.string('instanceId', { length: 64 }).notNull();
        collection.string('userBindingId', { length: 64 }).notNull();
        collection.string('targetTenantId', { length: 128 }).nullable();
        collection.string('mode', { length: 32 }).notNull();
        collection.text('ownerIds').notNull();
        collection.string('employeeRole', { length: 32 }).nullable();
        collection.string('state', { length: 32 }).notNull();
        collection.datetime('verifiedAt').nullable();
        collection.string('leaseOwner', { length: 64 }).nullable();
        collection.datetime('leaseUntil').nullable();
        collection.integer('fence').notNull();
        collection.integer('rev').notNull();
        collection.datetime('createdAt').notNull();
        collection.datetime('updatedAt').notNull();
        collection.primary('id', {
          name: 'pk_enterprise_portal_weknora_space_bindings',
        });
      },
    );

    await builder.createCollection(
      'enterprisePortalWeKnoraResourceBindings',
      (collection) => {
        collection.string('id', { length: 64 }).notNull();
        collection.string('spaceId', { length: 64 }).notNull();
        collection.string('slot', { length: 32 }).notNull();
        collection.string('type', { length: 32 }).notNull();
        collection.string('remoteId', { length: 128 }).nullable();
        collection.text('purposes').notNull();
        collection.text('managedFields').notNull();
        collection.text('lastApplied').nullable();
        collection.string('observedHash', { length: 128 }).nullable();
        collection.text('sealed').nullable();
        collection.integer('keyVersion').nullable();
        collection.text('scope').nullable();
        collection.string('state', { length: 32 }).notNull();
        collection.datetime('verifiedAt').nullable();
        collection.string('leaseOwner', { length: 64 }).nullable();
        collection.datetime('leaseUntil').nullable();
        collection.integer('fence').notNull();
        collection.integer('rev').notNull();
        collection.datetime('createdAt').notNull();
        collection.datetime('updatedAt').notNull();
        collection.primary('id', {
          name: 'pk_enterprise_portal_weknora_resource_bindings',
        });
        collection.unique(['spaceId', 'slot'], {
          name: 'uq_enterprise_portal_weknora_resource_slot',
        });
      },
    );

    await builder.createCollection(
      'enterprisePortalMemberInitRuns',
      (collection) => {
        collection.string('id', { length: 64 }).notNull();
        collection.string('kind', { length: 32 }).notNull();
        collection.string('actorId', { length: 64 }).notNull();
        collection.string('appCode', { length: 128 }).notNull();
        collection.string('memberId', { length: 64 }).nullable();
        collection.string('parentRunId', { length: 64 }).nullable();
        collection.string('planId', { length: 64 }).nullable();
        collection.text('plan').nullable();
        collection.string('planHash', { length: 128 }).nullable();
        collection.datetime('expiresAt').nullable();
        collection.string('idemKey', { length: 64 }).nullable();
        collection.string('requestHash', { length: 128 }).nullable();
        collection.string('configRevision', { length: 128 }).notNull();
        collection.string('operationId', { length: 64 }).nullable();
        collection.string('status', { length: 32 }).notNull();
        collection.string('errorCode', { length: 64 }).nullable();
        collection.datetime('leaseUntil').nullable();
        collection.integer('fence').notNull();
        collection.datetime('createdAt').notNull();
        collection.datetime('updatedAt').notNull();
        collection.primary('id', {
          name: 'pk_enterprise_portal_member_init_runs',
        });
        collection.unique(['actorId', 'appCode', 'idemKey'], {
          name: 'uq_enterprise_portal_member_init_idem',
        });
      },
    );

    await builder.createCollection(
      'enterprisePortalMemberInitSteps',
      (collection) => {
        collection.string('id', { length: 64 }).notNull();
        collection.string('runId', { length: 64 }).notNull();
        collection.string('stepKey', { length: 64 }).notNull();
        collection.string('resourceKey', { length: 128 }).notNull();
        collection.integer('attempt').notNull();
        collection.string('state', { length: 32 }).notNull();
        collection.string('beforeHash', { length: 128 }).nullable();
        collection.string('afterHash', { length: 128 }).nullable();
        collection.string('remoteId', { length: 128 }).nullable();
        collection.datetime('submittedAt').nullable();
        collection.datetime('verifiedAt').nullable();
        collection.string('errorCode', { length: 64 }).nullable();
        collection.text('result').nullable();
        collection.boolean('retryable', {
          nullable: false,
          defaultValue: false,
        });
        collection.datetime('createdAt').notNull();
        collection.datetime('updatedAt').notNull();
        collection.primary('id', {
          name: 'pk_enterprise_portal_member_init_steps',
        });
        collection.unique(['runId', 'stepKey', 'resourceKey', 'attempt'], {
          name: 'uq_enterprise_portal_member_init_step_attempt',
        });
      },
    );
  },

  async down({ builder }) {
    await builder.dropCollection('enterprisePortalMemberInitSteps');
    await builder.dropCollection('enterprisePortalMemberInitRuns');
    await builder.dropCollection('enterprisePortalWeKnoraResourceBindings');
    await builder.dropCollection('enterprisePortalWeKnoraSpaceBindings');
    await builder.dropCollection('enterprisePortalWeKnoraUserBindings');
    await builder.dropCollection('enterprisePortalMemberModelKeys');
    await builder.dropCollection('enterprisePortalMemberGrants');
    await builder.dropCollection('enterprisePortalMembers');
  },
});

export default migration;
