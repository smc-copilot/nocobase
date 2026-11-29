import { fileURLToPath } from 'node:url';

import { describeMigration } from '@nocobase/app-testing/server';
import { expect } from 'vitest';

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

describeMigration('identity_hub_202611290002_app_deployments', {
  sources: migrations,
  before: async ({ connection }) => {
    const now = new Date('2026-11-29T00:00:00.000Z');
    await connection.query
      .insertInto('identityHubApps')
      .values({
        appId: 'meeting',
        displayName: 'Meeting',
        environment: 'staging',
        oidcClientId: 'client-1',
        issuer: 'https://idp.example',
        redirectUris: ['https://meeting.example/cb'],
        postLogoutRedirectUris: ['https://meeting.example/'],
        status: 'active',
        owner: null,
        metadata: { tier: 'gold' },
        createdAt: now,
        updatedAt: now,
      })
      .execute();
    await connection.query
      .insertInto('identityHubApps')
      .values({
        appId: 'legacy',
        displayName: 'Legacy',
        environment: '',
        oidcClientId: null,
        issuer: null,
        redirectUris: null,
        postLogoutRedirectUris: null,
        status: 'active',
        owner: null,
        metadata: null,
        createdAt: now,
        updatedAt: now,
      })
      .execute();
    await connection.query
      .insertInto('identityHubAppMemberships')
      .values({
        membershipId: 'm-1',
        personId: 'p-1',
        appId: 'meeting',
        status: 'active',
        source: 'manual',
        validFrom: null,
        validTo: null,
        revision: 1,
        reason: null,
        createdBy: null,
        updatedBy: null,
        createdAt: now,
        updatedAt: now,
      })
      .execute();
  },
  up: async ({ expectCollection, connection }) => {
    const deployments = expectCollection('identityHubAppDeployments');
    await deployments.toExist();
    await deployments.toHaveField('deploymentId', {
      type: 'string',
      nullable: false,
      length: 128,
    });
    await deployments.toHaveField('appId', {
      type: 'string',
      nullable: false,
      length: 128,
    });
    await deployments.toHaveField('environment', {
      type: 'string',
      nullable: false,
      length: 64,
    });
    await deployments.toHaveField('publicOrigin', {
      type: 'string',
      nullable: true,
      length: 512,
    });
    await deployments.toHaveField('oidcClientId', {
      type: 'string',
      nullable: true,
      length: 255,
    });
    await deployments.toHaveField('apiKeyHash', {
      type: 'string',
      nullable: true,
      length: 255,
    });
    await deployments.toHaveField('redirectUris', {
      type: 'json',
      nullable: true,
    });
    await deployments.toHaveIndex(['appId', 'environment'], { unique: true });
    await deployments.toHaveIndex(['appId'], { unique: false });
    await deployments.toHaveForeignKey(['appId'], 'identityHubApps');

    const apps = expectCollection('identityHubApps');
    await apps.toHaveField('packageName', {
      type: 'string',
      nullable: true,
      length: 255,
    });
    await apps.not.toHaveField('environment');
    await apps.not.toHaveField('oidcClientId');
    await apps.not.toHaveField('issuer');
    await apps.not.toHaveField('redirectUris');
    await apps.not.toHaveField('postLogoutRedirectUris');

    const memberships = expectCollection('identityHubAppMemberships');
    await memberships.toHaveField('deploymentId', {
      type: 'string',
      nullable: false,
      length: 128,
    });
    await memberships.not.toHaveField('appId');
    await memberships.toHaveIndex(['personId', 'deploymentId'], {
      unique: true,
    });
    await memberships.toHaveIndex(['deploymentId'], { unique: false });

    const copied = await connection.query
      .selectFrom('identityHubAppDeployments')
      .select(['deploymentId', 'appId', 'environment', 'oidcClientId'])
      .where('deploymentId', '=', 'meeting-staging')
      .executeTakeFirst();
    expect(copied).toMatchObject({
      deploymentId: 'meeting-staging',
      appId: 'meeting',
      environment: 'staging',
      oidcClientId: 'client-1',
    });
    const legacy = await connection.query
      .selectFrom('identityHubAppDeployments')
      .select(['deploymentId', 'environment'])
      .where('appId', '=', 'legacy')
      .executeTakeFirst();
    expect(legacy).toMatchObject({
      deploymentId: 'legacy-production',
      environment: 'production',
    });
    const membership = await connection.query
      .selectFrom('identityHubAppMemberships')
      .select(['deploymentId'])
      .where('membershipId', '=', 'm-1')
      .executeTakeFirst();
    expect(membership).toMatchObject({ deploymentId: 'meeting-staging' });
  },
  down: async ({ expectCollection, connection }) => {
    await expectCollection('identityHubAppDeployments').not.toExist();
    const apps = expectCollection('identityHubApps');
    await apps.toHaveField('environment', {
      type: 'string',
      nullable: false,
      length: 64,
    });
    await apps.toHaveField('oidcClientId', {
      type: 'string',
      nullable: true,
      length: 255,
    });
    await apps.not.toHaveField('packageName');
    const memberships = expectCollection('identityHubAppMemberships');
    await memberships.toHaveField('appId', {
      type: 'string',
      nullable: false,
      length: 128,
    });
    await memberships.not.toHaveField('deploymentId');
    await memberships.toHaveIndex(['personId', 'appId'], { unique: true });
    await memberships.toHaveIndex(['appId'], { unique: false });

    const meeting = await connection.query
      .selectFrom('identityHubApps')
      .select(['environment', 'oidcClientId'])
      .where('appId', '=', 'meeting')
      .executeTakeFirst();
    expect(meeting).toMatchObject({
      environment: 'staging',
      oidcClientId: 'client-1',
    });
    const legacy = await connection.query
      .selectFrom('identityHubApps')
      .select(['environment'])
      .where('appId', '=', 'legacy')
      .executeTakeFirst();
    expect(legacy).toMatchObject({ environment: 'production' });
    const membership = await connection.query
      .selectFrom('identityHubAppMemberships')
      .select(['appId'])
      .where('membershipId', '=', 'm-1')
      .executeTakeFirst();
    expect(membership).toMatchObject({ appId: 'meeting' });
  },
});

describeMigration('identity_hub_202611290003_broker_subjects', {
  sources: migrations,
  up: async ({ expectCollection, connection }) => {
    const subjects = expectCollection('identityHubBrokerSubjects');
    await subjects.toExist();
    await subjects.toHaveField('mappingId', {
      type: 'string',
      nullable: false,
      length: 64,
    });
    await subjects.toHaveField('brokerId', {
      type: 'string',
      nullable: false,
      length: 128,
    });
    await subjects.toHaveField('brokerIssuer', {
      type: 'string',
      nullable: false,
      length: 512,
    });
    await subjects.toHaveField('brokerSubject', {
      type: 'string',
      nullable: false,
      length: 255,
    });
    await subjects.toHaveField('personId', {
      type: 'string',
      nullable: false,
      length: 64,
    });
    await subjects.toHaveField('status', {
      type: 'string',
      nullable: false,
      length: 32,
    });
    await subjects.toHaveField('revision', {
      type: 'integer',
      nullable: false,
    });
    await subjects.toHaveField('createdAt', {
      type: 'datetime',
      nullable: false,
    });
    await subjects.toHaveField('updatedAt', {
      type: 'datetime',
      nullable: false,
    });
    await subjects.toHaveIndex(['brokerId', 'brokerIssuer', 'brokerSubject'], {
      unique: true,
    });
    await subjects.toHaveIndex(['personId'], { unique: false });

    const now = new Date('2026-11-29T00:00:00.000Z');
    await connection.query
      .insertInto('identityHubBrokerSubjects')
      .values({
        mappingId: 'map-1',
        brokerId: 'casdoor',
        brokerIssuer: 'https://idp.example',
        brokerSubject: 'subject-1',
        personId: 'person-1',
        status: 'active',
        revision: 1,
        createdAt: now,
        updatedAt: now,
      })
      .execute();
    const row = await connection.query
      .selectFrom('identityHubBrokerSubjects')
      .select(['mappingId', 'brokerSubject', 'revision'])
      .where('mappingId', '=', 'map-1')
      .executeTakeFirst();
    expect(row).toMatchObject({
      mappingId: 'map-1',
      brokerSubject: 'subject-1',
    });
    expect(Number(row?.revision)).toBe(1);
  },
  down: async ({ expectCollection }) => {
    await expectCollection('identityHubBrokerSubjects').not.toExist();
  },
});

describeMigration('identity_hub_202611290004_app_source_identity', {
  sources: migrations,
  before: async ({ connection }) => {
    const now = new Date('2026-11-29T00:00:00.000Z');
    await connection.query
      .insertInto('identityHubApps')
      .values({
        appId: 'meeting',
        displayName: 'Meeting',
        packageName: '@nocobase/app-meeting',
        status: 'active',
        owner: null,
        metadata: null,
        createdAt: now,
        updatedAt: now,
      })
      .execute();
    await connection.query
      .insertInto('identityHubApps')
      .values({
        appId: 'manual-a',
        displayName: 'Manual A',
        packageName: null,
        status: 'active',
        owner: null,
        metadata: null,
        createdAt: now,
        updatedAt: now,
      })
      .execute();
    await connection.query
      .insertInto('identityHubApps')
      .values({
        appId: 'manual-b',
        displayName: 'Manual B',
        packageName: null,
        status: 'disabled',
        owner: null,
        metadata: null,
        createdAt: now,
        updatedAt: now,
      })
      .execute();
  },
  up: async ({ expectCollection, connection }) => {
    const apps = expectCollection('identityHubApps');
    await apps.toHaveField('sourcePath', {
      type: 'string',
      nullable: true,
      length: 255,
    });
    await apps.toHaveField('sourceVersion', {
      type: 'string',
      nullable: true,
      length: 128,
    });
    await apps.toHaveField('sourceCommit', {
      type: 'string',
      nullable: true,
      length: 64,
    });
    await apps.toHaveIndex(['packageName'], { unique: true });
    const meeting = await connection.query
      .selectFrom('identityHubApps')
      .select(['packageName', 'sourcePath', 'sourceCommit'])
      .where('appId', '=', 'meeting')
      .executeTakeFirst();
    expect(meeting).toMatchObject({
      packageName: '@nocobase/app-meeting',
      sourcePath: null,
      sourceCommit: null,
    });
    const manuals = await connection.query
      .selectFrom('identityHubApps')
      .select(['appId'])
      .where('packageName', 'is', null)
      .execute();
    expect(manuals).toHaveLength(2);
  },
  down: async ({ expectCollection }) => {
    const apps = expectCollection('identityHubApps');
    await apps.toHaveField('packageName', {
      type: 'string',
      nullable: true,
      length: 255,
    });
    await apps.not.toHaveField('sourcePath');
    await apps.not.toHaveField('sourceVersion');
    await apps.not.toHaveField('sourceCommit');
    await apps.not.toHaveIndex(['packageName']);
  },
});
