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
