import { fileURLToPath } from 'node:url';

import { describeMigration } from '@nocobase/app-testing/server';

import { clearDatabaseEnv } from '../helpers/clear-db-env.js';

clearDatabaseEnv();

describeMigration('enterprise_identity_client_202611290001_app_user_bindings', {
  sources: [
    {
      packageName: '@nocobase/app-plugin-enterprise-identity-client',
      directory: fileURLToPath(
        new URL('../../database/migrations', import.meta.url),
      ),
    },
  ],
  up: async ({ expectCollection }) => {
    const bindings = expectCollection('appUserBindings');
    await bindings.toHaveField('personId', {
      type: 'string',
      nullable: false,
      length: 64,
    });
    await bindings.toHaveField('localUserId', {
      type: 'string',
      nullable: false,
      length: 64,
    });
    await bindings.toHaveField('issuer', {
      type: 'string',
      nullable: false,
      length: 512,
    });
    await bindings.toHaveField('subject', {
      type: 'string',
      nullable: false,
      length: 255,
    });
    await bindings.toHaveField('personRevision', {
      type: 'integer',
      nullable: false,
    });
    await bindings.toHaveField('sourceRevision', {
      type: 'integer',
      nullable: true,
    });
    await bindings.toHaveIndex(['personId'], { unique: true });
    await bindings.toHaveIndex(['localUserId'], { unique: true });
    const transactions = expectCollection('enterpriseIdentityOidcTransactions');
    await transactions.toHaveField('stateHash', {
      type: 'string',
      nullable: false,
      length: 128,
    });
    await transactions.toHaveField('codeVerifierCiphertext', {
      type: 'text',
      nullable: false,
    });
    await transactions.toHaveIndex(['stateHash'], { unique: true });
  },
  down: async ({ expectCollection }) => {
    await expectCollection('enterpriseIdentityOidcTransactions').not.toExist();
    await expectCollection('appUserBindings').not.toExist();
  },
});

describeMigration('enterprise_identity_client_202611290002_link_mode', {
  sources: [
    {
      packageName: '@nocobase/app-plugin-enterprise-identity-client',
      directory: fileURLToPath(
        new URL('../../database/migrations', import.meta.url),
      ),
    },
  ],
  up: async ({ expectCollection }) => {
    await expectCollection('enterpriseIdentityOidcTransactions').toHaveField(
      'linkLocalUserId',
      {
        type: 'string',
        nullable: true,
        length: 64,
      },
    );
  },
  down: async ({ expectCollection }) => {
    await expectCollection(
      'enterpriseIdentityOidcTransactions',
    ).not.toHaveField('linkLocalUserId');
  },
});

describeMigration('enterprise_identity_client_202612020001_policy_inbox', {
  sources: [
    {
      packageName: '@nocobase/app-plugin-enterprise-identity-client',
      directory: fileURLToPath(
        new URL('../../database/migrations', import.meta.url),
      ),
    },
  ],
  up: async ({ expectCollection }) => {
    await expectCollection('enterpriseIdentityInbox').toExist();
    await expectCollection('enterpriseIdentityPolicyProjections').toHaveField(
      'policyDigest',
      { type: 'string', nullable: false, length: 128 },
    );
    await expectCollection('enterpriseIdentityRoleGrants').toExist();
  },
  down: async ({ expectCollection }) => {
    await expectCollection('enterpriseIdentityInbox').not.toExist();
    await expectCollection('enterpriseIdentityPolicyProjections').not.toExist();
    await expectCollection('enterpriseIdentityRoleGrants').not.toExist();
  },
});
