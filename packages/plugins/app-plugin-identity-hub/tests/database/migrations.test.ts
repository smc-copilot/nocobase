import { fileURLToPath } from 'node:url';

import { describeMigration } from '@nocobase/app-testing/server';

import { clearDatabaseEnv } from '../helpers/clear-db-env.js';

clearDatabaseEnv();

const migrations = [
  {
    packageName: '@nocobase/app-plugin-identity-hub',
    directory: fileURLToPath(
      new URL('../../database/migrations', import.meta.url),
    ),
  },
];

const collections = [
  'identityHubPersons',
  'identityHubPersonIdentities',
  'identityHubProviders',
  'identityHubOrganizations',
  'identityHubDepartments',
  'identityHubApps',
  'identityHubAppMemberships',
  'identityHubAuditEvents',
  'identityHubSyncRuns',
  'identityHubConflicts',
];

describeMigration('identity_hub_202611280001_create_core', {
  sources: migrations,
  up: async ({ expectCollection }) => {
    await expectCollection('identityHubPersons').toHaveField('employeeNo', {
      type: 'string',
      nullable: true,
      length: 64,
    });
    await expectCollection('identityHubPersons').toHaveField('version', {
      type: 'integer',
      nullable: false,
    });
    await expectCollection('identityHubPersonIdentities').toHaveField(
      'identityKey',
      { type: 'string', nullable: false, length: 255 },
    );
    await expectCollection('identityHubProviders').toHaveField('secretRef', {
      type: 'string',
      nullable: true,
      length: 255,
    });
    await expectCollection('identityHubProviders').toHaveField('enabled', {
      type: 'boolean',
      nullable: false,
    });
    await expectCollection('identityHubAuditEvents').toHaveField('details', {
      type: 'json',
      nullable: false,
    });
    await expectCollection('identityHubSyncRuns').toHaveField('stats', {
      type: 'json',
      nullable: true,
    });
    await expectCollection('identityHubConflicts').toHaveField('payload', {
      type: 'json',
      nullable: false,
    });
    await expectCollection('identityHubAppMemberships').toHaveField(
      'revision',
      { type: 'integer', nullable: false },
    );
    for (const name of collections) {
      await expectCollection(name).toExist();
    }
  },
  down: async ({ expectCollection }) => {
    for (const name of collections) {
      await expectCollection(name).not.toExist();
    }
  },
});

describeMigration('identity_hub_202611290001_oidc_transactions', {
  sources: migrations,
  up: async ({ expectCollection }) => {
    const table = expectCollection('identityHubOidcTransactions');
    await table.toExist();
    await table.toHaveField('transactionId', {
      type: 'string',
      nullable: false,
      length: 64,
    });
    await table.toHaveField('providerId', {
      type: 'string',
      nullable: false,
      length: 128,
    });
    await table.toHaveField('stateHash', {
      type: 'string',
      nullable: false,
      length: 128,
    });
    await table.toHaveField('nonce', {
      type: 'string',
      nullable: false,
      length: 255,
    });
    await table.toHaveField('codeVerifierCiphertext', {
      type: 'text',
      nullable: false,
    });
    await table.toHaveField('redirectUri', {
      type: 'string',
      nullable: false,
      length: 2048,
    });
    await table.toHaveField('createdBy', {
      type: 'string',
      nullable: true,
      length: 64,
    });
    await table.toHaveField('expiresAt', { type: 'datetime', nullable: false });
    await table.toHaveField('consumedAt', { type: 'datetime', nullable: true });
    await table.toHaveField('createdAt', { type: 'datetime', nullable: false });
    await table.toHaveIndex(['providerId']);
    await table.toHaveIndex(['expiresAt']);
  },
  down: async ({ expectCollection }) => {
    await expectCollection('identityHubOidcTransactions').not.toExist();
    await expectCollection('identityHubPersons').toExist();
  },
});

describeMigration('identity_hub_202611290001_oidc_transactions', {
  sources: migrations,
  up: async ({ expectCollection }) => {
    await expectCollection('identityHubOidcTransactions').toExist();
    await expectCollection('identityHubOidcTransactions').toHaveField(
      'transactionId',
      { type: 'string', nullable: false, length: 64 },
    );
    await expectCollection('identityHubOidcTransactions').toHaveField(
      'stateHash',
      { type: 'string', nullable: false, length: 128 },
    );
    await expectCollection('identityHubOidcTransactions').toHaveField('nonce', {
      type: 'string',
      nullable: false,
      length: 255,
    });
    await expectCollection('identityHubOidcTransactions').toHaveField(
      'codeVerifierCiphertext',
      { type: 'text', nullable: false },
    );
    await expectCollection('identityHubOidcTransactions').toHaveField(
      'redirectUri',
      { type: 'string', nullable: false, length: 2048 },
    );
    await expectCollection('identityHubOidcTransactions').toHaveField(
      'consumedAt',
      { type: 'datetime', nullable: true },
    );
  },
  down: async ({ expectCollection }) => {
    await expectCollection('identityHubOidcTransactions').not.toExist();
  },
});
