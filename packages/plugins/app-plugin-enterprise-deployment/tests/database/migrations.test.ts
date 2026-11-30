import { fileURLToPath } from 'node:url';

import { describeMigration } from '@nocobase/app-testing/server';

import '../helpers/clear-db-env.js';

const sources = [
  {
    packageName: '@nocobase/app-plugin-enterprise-deployment',
    directory: fileURLToPath(
      new URL('../../database/migrations', import.meta.url),
    ),
  },
];

describeMigration('enterprise_deployment_202611290001_create_tables', {
  sources,
  up: async ({ expectCollection }) => {
    const bindings = expectCollection('enterpriseDeploymentBindings');
    await bindings.toExist();
    await bindings.toHaveField('bindingId', {
      type: 'string',
      nullable: false,
    });
    await bindings.toHaveField('releaseAppId', {
      type: 'string',
      nullable: true,
    });
    await bindings.toHaveField('hostScopeId', {
      type: 'string',
      nullable: false,
    });
    await bindings.toHaveField('hubDeploymentId', {
      type: 'string',
      nullable: true,
    });
    await bindings.toHaveIndex(['logicalAppId', 'environmentId'], {
      unique: true,
    });
    await bindings.toHaveIndex(['releaseAppId'], { unique: true });
    await bindings.toHaveIndex(['hubDeploymentId'], { unique: true });

    const operations = expectCollection('enterpriseDeploymentOperations');
    await operations.toExist();
    await operations.toHaveField('idempotencyKey', {
      type: 'string',
      nullable: false,
    });
    await operations.toHaveField('payloadHash', {
      type: 'string',
      nullable: false,
    });
    await operations.toHaveField('externalRefs', { type: 'json' });
    await operations.toHaveIndex(['bindingId', 'type', 'idempotencyKey'], {
      unique: true,
    });
    await operations.toHaveForeignKey(
      ['bindingId'],
      'enterpriseDeploymentBindings',
    );
  },
  down: async ({ expectCollection }) => {
    await expectCollection('enterpriseDeploymentOperations').not.toExist();
    await expectCollection('enterpriseDeploymentBindings').not.toExist();
  },
});

describeMigration('enterprise_deployment_202611300002_binding_publishers', {
  sources,
  up: async ({ expectCollection }) => {
    const publishers = expectCollection(
      'enterpriseDeploymentBindingPublishers',
    );
    await publishers.toExist();
    await publishers.toHaveField('assignmentId', {
      type: 'string',
      nullable: false,
    });
    await publishers.toHaveField('bindingId', {
      type: 'string',
      nullable: false,
    });
    await publishers.toHaveField('userId', {
      type: 'string',
      nullable: false,
    });
    await publishers.toHaveField('role', { type: 'string', nullable: false });
    await publishers.toHaveField('grantedBy', {
      type: 'string',
      nullable: true,
    });
    await publishers.toHaveField('grantedAt', {
      type: 'datetime',
      nullable: false,
    });
    await publishers.toHaveField('revokedAt', {
      type: 'datetime',
      nullable: true,
    });
    await publishers.toHaveField('revision', {
      type: 'integer',
      nullable: false,
    });
    await publishers.toHaveIndex(['bindingId', 'userId'], { unique: true });
    await publishers.toHaveIndex(['userId'], { unique: false });
    await publishers.toHaveForeignKey(
      ['bindingId'],
      'enterpriseDeploymentBindings',
    );
  },
  down: async ({ expectCollection }) => {
    await expectCollection(
      'enterpriseDeploymentBindingPublishers',
    ).not.toExist();
    await expectCollection('enterpriseDeploymentBindings').toExist();
  },
});

describeMigration('enterprise_deployment_202611300003_operation_lease', {
  sources,
  up: async ({ expectCollection }) => {
    const operations = expectCollection('enterpriseDeploymentOperations');
    await operations.toHaveField('leasedBy', {
      type: 'string',
      nullable: true,
    });
    await operations.toHaveField('leaseExpiresAt', {
      type: 'datetime',
      nullable: true,
    });
    await operations.toHaveIndex(['state', 'nextAttemptAt'], { unique: false });
  },
  down: async ({ expectCollection }) => {
    const operations = expectCollection('enterpriseDeploymentOperations');
    await operations.not.toHaveField('leasedBy');
    await operations.not.toHaveField('leaseExpiresAt');
    await operations.toExist();
  },
});

describeMigration('enterprise_deployment_202611300004_hub_sync_outbox', {
  sources,
  up: async ({ expectCollection }) => {
    const outbox = expectCollection('enterpriseDeploymentHubSyncOutbox');
    await outbox.toExist();
    await outbox.toHaveField('outboxId', { type: 'string', nullable: false });
    await outbox.toHaveField('operationId', {
      type: 'string',
      nullable: false,
    });
    await outbox.toHaveField('bindingId', { type: 'string', nullable: false });
    await outbox.toHaveField('hubDeploymentId', {
      type: 'string',
      nullable: false,
    });
    await outbox.toHaveField('eventType', { type: 'string', nullable: false });
    await outbox.toHaveField('eventSequence', {
      type: 'integer',
      nullable: false,
    });
    await outbox.toHaveField('payload', { type: 'json', nullable: false });
    await outbox.toHaveField('payloadHash', {
      type: 'string',
      nullable: false,
    });
    await outbox.toHaveField('status', { type: 'string', nullable: false });
    await outbox.toHaveField('attempt', { type: 'integer', nullable: false });
    await outbox.toHaveField('nextAttemptAt', {
      type: 'datetime',
      nullable: true,
    });
    await outbox.toHaveField('lastError', { type: 'string', nullable: true });
    await outbox.toHaveField('createdAt', {
      type: 'datetime',
      nullable: false,
    });
    await outbox.toHaveField('deliveredAt', {
      type: 'datetime',
      nullable: true,
    });
    await outbox.toHaveIndex(['payloadHash'], { unique: true });
    await outbox.toHaveIndex(['operationId', 'eventSequence'], {
      unique: true,
    });
    await outbox.toHaveIndex(['status', 'nextAttemptAt'], { unique: false });
    await outbox.toHaveForeignKey(
      ['operationId'],
      'enterpriseDeploymentOperations',
    );
    await outbox.toHaveForeignKey(
      ['bindingId'],
      'enterpriseDeploymentBindings',
    );
  },
  down: async ({ expectCollection }) => {
    await expectCollection('enterpriseDeploymentHubSyncOutbox').not.toExist();
    await expectCollection('enterpriseDeploymentOperations').toExist();
    await expectCollection('enterpriseDeploymentBindings').toExist();
  },
});

describeMigration(
  'enterprise_deployment_202611300005_binding_success_pointers',
  {
    sources,
    up: async ({ expectCollection }) => {
      const bindings = expectCollection('enterpriseDeploymentBindings');
      await bindings.toExist();
      await bindings.toHaveField('currentDeploymentId', {
        type: 'string',
        nullable: true,
        length: 128,
      });
      await bindings.toHaveField('currentReleaseId', {
        type: 'string',
        nullable: true,
        length: 128,
      });
    },
    down: async ({ expectCollection }) => {
      const bindings = expectCollection('enterpriseDeploymentBindings');
      await bindings.toExist();
      await bindings.not.toHaveField('currentDeploymentId');
      await bindings.not.toHaveField('currentReleaseId');
    },
  },
);

describeMigration('enterprise_deployment_202611300006_lease_generation', {
  sources,
  up: async ({ expectCollection }) => {
    const operations = expectCollection('enterpriseDeploymentOperations');
    await operations.toExist();
    await operations.toHaveField('leaseGeneration', {
      type: 'integer',
      nullable: false,
    });
  },
  down: async ({ expectCollection }) => {
    const operations = expectCollection('enterpriseDeploymentOperations');
    await operations.toExist();
    await operations.not.toHaveField('leaseGeneration');
    await operations.toHaveField('leasedBy', {
      type: 'string',
      nullable: true,
    });
  },
});

describeMigration('enterprise_deployment_202611300001_binding_hub_snapshot', {
  sources,
  up: async ({ expectCollection }) => {
    const bindings = expectCollection('enterpriseDeploymentBindings');
    await bindings.toExist();
    await bindings.toHaveField('hubEnvironment', {
      type: 'string',
      nullable: true,
      length: 64,
    });
    await bindings.toHaveField('hubPolicySnapshot', {
      type: 'json',
      nullable: true,
    });
    await bindings.toHaveIndex(['hubEnvironment'], { unique: false });
  },
  down: async ({ expectCollection }) => {
    const bindings = expectCollection('enterpriseDeploymentBindings');
    await bindings.toExist();
    await bindings.not.toHaveField('hubEnvironment');
    await bindings.not.toHaveField('hubPolicySnapshot');
  },
});
