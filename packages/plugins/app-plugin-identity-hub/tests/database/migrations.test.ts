import { fileURLToPath } from 'node:url';

import { describeMigration } from '@nocobase/app-testing/server';
import { isUniqueConstraintViolation, type QueryAdapter } from '@nocobase/db';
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

/**
 * Fresh install applies every earlier migration on an empty database, then
 * this one. `before` writes the rows an installation already had after
 * `identity_hub_202611290004_app_source_identity`, which is the upgrade path.
 * `describeMigration` rolls the schema back and applies this migration again.
 */
describeMigration('identity_hub_202611300001_registry_core', {
  sources: migrations,
  before: async ({ connection }) => {
    const now = new Date('2026-11-30T00:00:00.000Z');
    await connection.query
      .insertInto('identityHubPersons')
      .values({
        personId: 'p-scoped',
        employeeNo: 'E-100',
        username: null,
        displayName: 'Scoped',
        email: null,
        mobile: null,
        organizationId: 'org-1',
        departmentId: null,
        status: 'active',
        version: 1,
        sourceAuthority: null,
        disabledAt: null,
        createdAt: now,
        updatedAt: now,
      })
      .execute();
    await connection.query
      .insertInto('identityHubPersons')
      .values({
        personId: 'p-no-org',
        employeeNo: 'E-200',
        username: null,
        displayName: 'No org',
        email: null,
        mobile: null,
        organizationId: null,
        departmentId: null,
        status: 'active',
        version: 1,
        sourceAuthority: null,
        disabledAt: null,
        createdAt: now,
        updatedAt: now,
      })
      .execute();
    await connection.query
      .insertInto('identityHubPersonIdentities')
      .values({
        identityId: 'id-active',
        personId: 'p-scoped',
        providerId: 'provider-1',
        providerType: 'oidc',
        issuer: 'https://idp.example',
        subject: 'subject-active',
        externalId: null,
        externalUsername: null,
        identityKey: 'key-active',
        status: 'active',
        verifiedAt: null,
        lastAuthenticatedAt: null,
        lastSyncedAt: null,
        createdAt: now,
        updatedAt: now,
      })
      .execute();
    await connection.query
      .insertInto('identityHubPersonIdentities')
      .values({
        identityId: 'id-pending',
        personId: 'p-scoped',
        providerId: 'provider-1',
        providerType: 'oidc',
        issuer: null,
        subject: 'subject-pending',
        externalId: null,
        externalUsername: null,
        identityKey: 'key-pending',
        status: 'pending',
        verifiedAt: null,
        lastAuthenticatedAt: null,
        lastSyncedAt: null,
        createdAt: now,
        updatedAt: now,
      })
      .execute();
    await connection.query
      .insertInto('identityHubPersonIdentities')
      .values({
        identityId: 'id-unlinked',
        personId: 'p-scoped',
        providerId: 'provider-1',
        providerType: 'oidc',
        issuer: null,
        subject: 'subject-unlinked',
        externalId: null,
        externalUsername: null,
        identityKey: 'key-unlinked',
        status: 'unlinked',
        verifiedAt: null,
        lastAuthenticatedAt: null,
        lastSyncedAt: null,
        createdAt: now,
        updatedAt: now,
      })
      .execute();
    await connection.query
      .insertInto('identityHubApps')
      .values({
        appId: 'catalog-app',
        displayName: 'Catalog',
        packageName: '@example/catalog-app',
        status: 'active',
        owner: null,
        metadata: {
          appKind: 'system',
          releaseEligible: false,
          repository: 'git@example.com:org/catalog.git',
          deploymentProfile: 'default',
        },
        sourcePath: 'packages/apps/app-catalog',
        sourceVersion: '0.0.1',
        sourceCommit: 'abc123',
        createdAt: now,
        updatedAt: now,
      })
      .execute();
    await connection.query
      .insertInto('identityHubApps')
      .values({
        appId: 'manual-app',
        displayName: 'Manual',
        packageName: null,
        status: 'active',
        owner: null,
        metadata: null,
        sourcePath: null,
        sourceVersion: null,
        sourceCommit: null,
        createdAt: now,
        updatedAt: now,
      })
      .execute();
    await connection.query
      .insertInto('identityHubAppDeployments')
      .values({
        deploymentId: 'catalog-app-production',
        appId: 'catalog-app',
        environment: 'production',
        publicOrigin: null,
        oidcClientId: null,
        issuer: null,
        redirectUris: null,
        postLogoutRedirectUris: null,
        releaseId: 'rel-2026-1',
        status: 'disabled',
        metadata: null,
        apiKeyHash: null,
        createdAt: now,
        updatedAt: now,
      })
      .execute();
    await connection.query
      .insertInto('identityHubAppDeployments')
      .values({
        deploymentId: 'manual-app-staging',
        appId: 'manual-app',
        environment: 'staging',
        publicOrigin: null,
        oidcClientId: null,
        issuer: null,
        redirectUris: null,
        postLogoutRedirectUris: null,
        releaseId: null,
        status: 'active',
        metadata: null,
        apiKeyHash: null,
        createdAt: now,
        updatedAt: now,
      })
      .execute();
  },
  up: async ({ expectCollection, connection, capabilities, dialect }) => {
    const persons = expectCollection('identityHubPersons');
    await persons.toHaveField('legalName', {
      type: 'string',
      nullable: true,
      length: 255,
    });
    await persons.toHaveField('employeeNoScopeKey', {
      type: 'string',
      nullable: true,
      length: 160,
    });
    await persons.not.toHaveIndex(['employeeNo']);
    await persons.toHaveIndex(['employeeNoScopeKey'], { unique: true });

    const identities = expectCollection('identityHubPersonIdentities');
    await identities.toHaveField('linkedAt', {
      type: 'datetime',
      nullable: true,
    });
    await identities.toHaveField('unlinkedAt', {
      type: 'datetime',
      nullable: true,
    });
    await identities.toHaveField('liveIdentityKey', {
      type: 'string',
      nullable: true,
      length: 255,
    });
    await identities.not.toHaveIndex(['providerId', 'identityKey']);
    await identities.toHaveIndex(['providerId', 'liveIdentityKey'], {
      unique: true,
    });

    await expectCollection('identityHubOrganizations').toHaveField('code', {
      type: 'string',
      nullable: true,
      length: 64,
    });
    const departments = expectCollection('identityHubDepartments');
    await departments.toHaveField('code', {
      type: 'string',
      nullable: true,
      length: 64,
    });
    await departments.toHaveField('ownerPersonId', {
      type: 'string',
      nullable: true,
      length: 64,
    });

    const memberships = await expectCollection(
      'identityHubPersonDepartments',
    ).toExist();
    expect(memberships.primaryKey).toEqual(['id']);
    await expectCollection('identityHubPersonDepartments').toHaveField('kind', {
      type: 'string',
      nullable: false,
      length: 32,
    });
    await expectCollection('identityHubPersonDepartments').toHaveIndex(
      ['personId', 'departmentId'],
      { unique: true },
    );
    await expectCollection('identityHubPersonDepartments').toHaveIndex(
      ['personId'],
      { unique: false },
    );
    await expectCollection('identityHubPersonDepartments').toHaveIndex(
      ['departmentId'],
      { unique: false },
    );

    const apps = expectCollection('identityHubApps');
    await apps.toHaveField('appKind', {
      type: 'string',
      nullable: true,
      length: 32,
    });
    await apps.toHaveField('repository', {
      type: 'string',
      nullable: true,
      length: 512,
    });
    await apps.toHaveField('releaseEligible', {
      type: 'boolean',
      nullable: false,
    });

    const deployments = expectCollection('identityHubAppDeployments');
    await deployments.toHaveField('releaseEligible', {
      type: 'boolean',
      nullable: false,
    });
    await deployments.toHaveField('currentReleaseId', {
      type: 'string',
      nullable: true,
      length: 128,
    });
    await deployments.toHaveField('allowedHosts', {
      type: 'json',
      nullable: true,
    });
    await deployments.toHaveField('allowedArtifactSources', {
      type: 'json',
      nullable: true,
    });
    await deployments.toHaveField('identityMode', {
      type: 'string',
      nullable: true,
      length: 64,
    });
    await deployments.toHaveField('configProfile', {
      type: 'string',
      nullable: true,
      length: 128,
    });

    const aliases = await expectCollection(
      'identityHubPersonAliases',
    ).toExist();
    expect(aliases.primaryKey).toEqual(['aliasPersonId']);
    await expectCollection('identityHubPersonAliases').toHaveField(
      'survivorPersonId',
      { type: 'string', nullable: false, length: 64 },
    );
    await expectCollection('identityHubPersonAliases').toHaveField('mergedAt', {
      type: 'datetime',
      nullable: true,
    });
    await expectCollection('identityHubPersonAliases').toHaveIndex(
      ['survivorPersonId'],
      { unique: false },
    );
    await expectCollection('identityHubAdmissionDecisions').not.toExist();

    const scoped = await connection.query
      .selectFrom('identityHubPersons')
      .select(['employeeNoScopeKey', 'legalName'])
      .where('personId', '=', 'p-scoped')
      .executeTakeFirst();
    expect(scoped).toMatchObject({
      employeeNoScopeKey: 'org-1|E-100',
      legalName: null,
    });
    const noOrg = await connection.query
      .selectFrom('identityHubPersons')
      .select(['employeeNoScopeKey'])
      .where('personId', '=', 'p-no-org')
      .executeTakeFirst();
    expect(noOrg).toMatchObject({ employeeNoScopeKey: null });

    const active = await connection.query
      .selectFrom('identityHubPersonIdentities')
      .select(['liveIdentityKey', 'linkedAt', 'unlinkedAt', 'createdAt'])
      .where('identityId', '=', 'id-active')
      .executeTakeFirst();
    expect(active?.liveIdentityKey).toBe('key-active');
    expect(active?.unlinkedAt ?? null).toBeNull();
    expect(instant(active?.linkedAt)).toBe(instant(active?.createdAt));
    const pending = await connection.query
      .selectFrom('identityHubPersonIdentities')
      .select(['liveIdentityKey', 'linkedAt'])
      .where('identityId', '=', 'id-pending')
      .executeTakeFirst();
    expect(pending).toMatchObject({
      liveIdentityKey: 'key-pending',
      linkedAt: null,
    });
    const unlinked = await connection.query
      .selectFrom('identityHubPersonIdentities')
      .select(['liveIdentityKey', 'linkedAt', 'unlinkedAt'])
      .where('identityId', '=', 'id-unlinked')
      .executeTakeFirst();
    expect(unlinked).toMatchObject({
      liveIdentityKey: null,
      linkedAt: null,
      unlinkedAt: null,
    });

    const catalog = await connection.query
      .selectFrom('identityHubApps')
      .select(['appKind', 'repository', 'releaseEligible'])
      .where('appId', '=', 'catalog-app')
      .executeTakeFirst();
    expect(catalog).toMatchObject({
      appKind: 'system',
      repository: 'git@example.com:org/catalog.git',
      releaseEligible: false,
    });
    const manual = await connection.query
      .selectFrom('identityHubApps')
      .select(['appKind', 'repository', 'releaseEligible'])
      .where('appId', '=', 'manual-app')
      .executeTakeFirst();
    expect(manual).toMatchObject({
      appKind: null,
      repository: null,
      releaseEligible: true,
    });

    const production = await connection.query
      .selectFrom('identityHubAppDeployments')
      .select([
        'deploymentId',
        'environment',
        'status',
        'releaseId',
        'currentReleaseId',
        'releaseEligible',
      ])
      .where('deploymentId', '=', 'catalog-app-production')
      .executeTakeFirst();
    expect(production).toMatchObject({
      deploymentId: 'catalog-app-production',
      environment: 'prod',
      status: 'suspended',
      releaseId: 'rel-2026-1',
      currentReleaseId: 'rel-2026-1',
      releaseEligible: true,
    });
    const staging = await connection.query
      .selectFrom('identityHubAppDeployments')
      .select(['environment', 'status', 'currentReleaseId'])
      .where('deploymentId', '=', 'manual-app-staging')
      .executeTakeFirst();
    expect(staging).toMatchObject({
      environment: 'staging',
      status: 'active',
      currentReleaseId: null,
    });

    const now = new Date('2026-11-30T00:00:00.000Z');
    const nullsAreDistinct = capabilities.partialIndexes || dialect !== 'mssql';
    if (nullsAreDistinct) {
      await expectSameEmployeeNumberAllowed(connection.query);
      await expectNullLiveKeysAllowed(connection.query);
    }
    await expectUniqueViolation(() =>
      connection.query
        .insertInto('identityHubPersons')
        .values({
          personId: 'p-scope-dup',
          employeeNo: 'E-100-other',
          username: null,
          displayName: 'Scope duplicate',
          email: null,
          mobile: null,
          organizationId: 'org-1',
          departmentId: null,
          status: 'active',
          version: 1,
          sourceAuthority: null,
          disabledAt: null,
          employeeNoScopeKey: 'org-1|E-100',
          legalName: null,
          createdAt: now,
          updatedAt: now,
        })
        .execute(),
    );
    await expectUniqueViolation(() =>
      connection.query
        .insertInto('identityHubPersonIdentities')
        .values({
          identityId: 'id-live-dup',
          personId: 'p-scoped',
          providerId: 'provider-1',
          providerType: 'oidc',
          issuer: null,
          subject: 'subject-dup',
          externalId: null,
          externalUsername: null,
          identityKey: 'key-active-other',
          liveIdentityKey: 'key-active',
          status: 'active',
          verifiedAt: null,
          lastAuthenticatedAt: null,
          lastSyncedAt: null,
          linkedAt: now,
          unlinkedAt: null,
          createdAt: now,
          updatedAt: now,
        })
        .execute(),
    );
    await connection.query
      .insertInto('identityHubPersonDepartments')
      .values({
        id: 'assign-1',
        personId: 'p-scoped',
        departmentId: 'dept-1',
        kind: 'primary',
        createdAt: now,
        updatedAt: now,
      })
      .execute();
    try {
      await expectUniqueViolation(() =>
        connection.query
          .insertInto('identityHubPersonDepartments')
          .values({
            id: 'assign-2',
            personId: 'p-scoped',
            departmentId: 'dept-1',
            kind: 'concurrent',
            createdAt: now,
            updatedAt: now,
          })
          .execute(),
      );
    } finally {
      await connection.query
        .deleteFrom('identityHubPersonDepartments')
        .where('id', '=', 'assign-1')
        .execute();
    }
  },
  down: async ({ expectCollection }) => {
    await expectCollection('identityHubPersonAliases').not.toExist();
    await expectCollection('identityHubPersonDepartments').not.toExist();
    await expectCollection('identityHubAdmissionDecisions').not.toExist();

    const persons = expectCollection('identityHubPersons');
    await persons.not.toHaveField('legalName');
    await persons.not.toHaveField('employeeNoScopeKey');
    await persons.toHaveIndex(['employeeNo'], { unique: true });
    await persons.not.toHaveIndex(['employeeNoScopeKey']);

    const identities = expectCollection('identityHubPersonIdentities');
    await identities.not.toHaveField('linkedAt');
    await identities.not.toHaveField('unlinkedAt');
    await identities.not.toHaveField('liveIdentityKey');
    await identities.toHaveIndex(['providerId', 'identityKey'], {
      unique: true,
    });
    await identities.not.toHaveIndex(['providerId', 'liveIdentityKey']);

    await expectCollection('identityHubOrganizations').not.toHaveField('code');
    const departments = expectCollection('identityHubDepartments');
    await departments.not.toHaveField('code');
    await departments.not.toHaveField('ownerPersonId');

    const apps = expectCollection('identityHubApps');
    await apps.not.toHaveField('appKind');
    await apps.not.toHaveField('repository');
    await apps.not.toHaveField('releaseEligible');

    const deployments = expectCollection('identityHubAppDeployments');
    await deployments.not.toHaveField('releaseEligible');
    await deployments.not.toHaveField('currentReleaseId');
    await deployments.not.toHaveField('allowedHosts');
    await deployments.not.toHaveField('allowedArtifactSources');
    await deployments.not.toHaveField('identityMode');
    await deployments.not.toHaveField('configProfile');
  },
});

function instant(value: unknown): number {
  if (value instanceof Date) return value.getTime();
  if (typeof value === 'string' || typeof value === 'number') {
    return new Date(value).getTime();
  }
  return Number.NaN;
}

async function expectUniqueViolation(
  action: () => Promise<unknown>,
): Promise<void> {
  try {
    await action();
  } catch (error) {
    expect(isUniqueConstraintViolation(error)).toBe(true);
    return;
  }
  throw new Error('Expected a unique constraint violation.');
}

async function expectSameEmployeeNumberAllowed(
  query: QueryAdapter,
): Promise<void> {
  const now = new Date('2026-11-30T00:00:00.000Z');
  const ids = ['probe-emp-a', 'probe-emp-b'];
  try {
    for (const personId of ids) {
      await query
        .insertInto('identityHubPersons')
        .values({
          personId,
          employeeNo: 'E-SAME',
          username: null,
          displayName: personId,
          email: null,
          mobile: null,
          organizationId: null,
          departmentId: null,
          status: 'active',
          version: 1,
          sourceAuthority: null,
          disabledAt: null,
          employeeNoScopeKey: null,
          legalName: null,
          createdAt: now,
          updatedAt: now,
        })
        .execute();
    }
  } finally {
    for (const personId of ids) {
      await query
        .deleteFrom('identityHubPersons')
        .where('personId', '=', personId)
        .execute();
    }
  }
}

async function expectNullLiveKeysAllowed(query: QueryAdapter): Promise<void> {
  const now = new Date('2026-11-30T00:00:00.000Z');
  const ids = ['probe-live-a', 'probe-live-b'];
  try {
    for (const identityId of ids) {
      await query
        .insertInto('identityHubPersonIdentities')
        .values({
          identityId,
          personId: 'p-scoped',
          providerId: 'provider-1',
          providerType: 'oidc',
          issuer: null,
          subject: identityId,
          externalId: null,
          externalUsername: null,
          identityKey: identityId,
          liveIdentityKey: null,
          status: 'unlinked',
          verifiedAt: null,
          lastAuthenticatedAt: null,
          lastSyncedAt: null,
          linkedAt: null,
          unlinkedAt: null,
          createdAt: now,
          updatedAt: now,
        })
        .execute();
    }
  } finally {
    for (const identityId of ids) {
      await query
        .deleteFrom('identityHubPersonIdentities')
        .where('identityId', '=', identityId)
        .execute();
    }
  }
}

/**
 * Fresh install applies every earlier migration, including
 * `identity_hub_202611300001_registry_core`, then this one. `describeMigration`
 * also rolls this migration back and applies it again, which is the upgrade
 * from 300001.
 */
describeMigration('identity_hub_202611300002_admission_decisions', {
  sources: migrations,
  up: async ({ expectCollection }) => {
    const decisions = expectCollection('identityHubAdmissionDecisions');
    await decisions.toExist();
    await decisions.toHaveField('decisionId', {
      type: 'string',
      nullable: false,
      length: 64,
    });
    await decisions.toHaveField('deploymentId', {
      type: 'string',
      nullable: false,
      length: 128,
    });
    await decisions.toHaveIndex(['deploymentId'], { unique: false });
    await decisions.toHaveField('input', { type: 'json', nullable: false });
    await decisions.toHaveField('checks', { type: 'json', nullable: false });
    await decisions.toHaveField('outcome', {
      type: 'string',
      nullable: false,
      length: 32,
    });
    await decisions.toHaveField('reason', {
      type: 'string',
      nullable: true,
      length: 1024,
    });
    await decisions.toHaveField('actorId', {
      type: 'string',
      nullable: true,
      length: 64,
    });
    await decisions.toHaveField('createdAt', {
      type: 'datetime',
      nullable: false,
    });
    await expectCollection('identityHubApps').toExist();
    await expectCollection('identityHubPersonAliases').toExist();
  },
  down: async ({ expectCollection }) => {
    await expectCollection('identityHubAdmissionDecisions').not.toExist();
    await expectCollection('identityHubApps').toExist();
    await expectCollection('identityHubPersonAliases').toExist();
  },
});

describeMigration('identity_hub_202611300003_admission_decision_binding', {
  sources: migrations,
  up: async ({ expectCollection }) => {
    const decisions = expectCollection('identityHubAdmissionDecisions');
    await decisions.toExist();
    await decisions.toHaveField('operationId', {
      type: 'string',
      nullable: true,
      length: 64,
    });
    await decisions.toHaveField('bindingId', {
      type: 'string',
      nullable: true,
      length: 64,
    });
    await decisions.toHaveField('releaseId', {
      type: 'string',
      nullable: true,
      length: 128,
    });
    await decisions.toHaveField('artifactDigest', {
      type: 'string',
      nullable: true,
      length: 128,
    });
    await decisions.toHaveField('policyHash', {
      type: 'string',
      nullable: true,
      length: 128,
    });
    await decisions.toHaveField('expiresAt', {
      type: 'datetime',
      nullable: true,
    });
    await decisions.toHaveIndex(['operationId'], { unique: false });
    await decisions.toHaveIndex(['bindingId', 'releaseId'], { unique: false });
    await decisions.toHaveField('decisionId', {
      type: 'string',
      nullable: false,
    });
  },
  down: async ({ expectCollection }) => {
    const decisions = expectCollection('identityHubAdmissionDecisions');
    await decisions.toExist();
    await decisions.not.toHaveField('operationId');
    await decisions.not.toHaveField('bindingId');
    await decisions.not.toHaveField('releaseId');
    await decisions.not.toHaveField('artifactDigest');
    await decisions.not.toHaveField('policyHash');
    await decisions.not.toHaveField('expiresAt');
    await decisions.not.toHaveIndex(['operationId']);
    await decisions.not.toHaveIndex(['bindingId', 'releaseId']);
  },
});

describeMigration('identity_hub_202611300004_deployment_runtime', {
  sources: migrations,
  up: async ({ expectCollection }) => {
    const deployments = expectCollection('identityHubAppDeployments');
    await deployments.toExist();
    await deployments.toHaveField('runtimeStatus', {
      type: 'string',
      nullable: true,
      length: 32,
    });
    await deployments.toHaveField('runtimeDeploymentId', {
      type: 'string',
      nullable: true,
      length: 128,
    });
    await deployments.toHaveField('runtimeReleaseId', {
      type: 'string',
      nullable: true,
      length: 128,
    });
    await deployments.toHaveField('runtimeHostId', {
      type: 'string',
      nullable: true,
      length: 128,
    });
    await deployments.toHaveField('runtimeVersion', {
      type: 'string',
      nullable: true,
      length: 128,
    });
    await deployments.toHaveField('runtimeObservedAt', {
      type: 'datetime',
      nullable: true,
    });
    await deployments.toHaveField('runtimeOperationId', {
      type: 'string',
      nullable: true,
      length: 64,
    });
    await deployments.toHaveField('runtimeRevision', {
      type: 'integer',
      nullable: true,
    });
    await deployments.toHaveField('runtimeEventSequence', {
      type: 'integer',
      nullable: true,
    });
    await deployments.toHaveField('runtimeErrorCode', {
      type: 'string',
      nullable: true,
      length: 128,
    });
    await deployments.toHaveField('runtimeErrorMessage', {
      type: 'string',
      nullable: true,
      length: 1024,
    });
    await deployments.toHaveIndex(['runtimeStatus'], { unique: false });
    await deployments.toHaveField('currentReleaseId', {
      type: 'string',
      nullable: true,
    });
  },
  down: async ({ expectCollection }) => {
    const deployments = expectCollection('identityHubAppDeployments');
    await deployments.toExist();
    await deployments.not.toHaveField('runtimeStatus');
    await deployments.not.toHaveField('runtimeDeploymentId');
    await deployments.not.toHaveField('runtimeReleaseId');
    await deployments.not.toHaveField('runtimeHostId');
    await deployments.not.toHaveField('runtimeVersion');
    await deployments.not.toHaveField('runtimeObservedAt');
    await deployments.not.toHaveField('runtimeOperationId');
    await deployments.not.toHaveField('runtimeRevision');
    await deployments.not.toHaveField('runtimeEventSequence');
    await deployments.not.toHaveField('runtimeErrorCode');
    await deployments.not.toHaveField('runtimeErrorMessage');
    await deployments.not.toHaveIndex(['runtimeStatus']);
  },
});

describeMigration('identity_hub_202612020001_iam_registry', {
  sources: migrations,
  up: async ({ expectCollection }) => {
    await expectCollection('identityHubPermissionManifests').toExist();
    await expectCollection('identityHubRoles').toHaveField('roleKey', {
      type: 'string',
      nullable: false,
      length: 128,
    });
    await expectCollection('identityHubRoleAssignments').toExist();
    await expectCollection('identityHubPolicyRevisions').toExist();
    await expectCollection('identityHubPolicyDeliveries').toExist();
    await expectCollection('identityHubAppIdAliases').toExist();
  },
  down: async ({ expectCollection }) => {
    await expectCollection('identityHubPermissionManifests').not.toExist();
    await expectCollection('identityHubRoles').not.toExist();
    await expectCollection('identityHubAppIdAliases').not.toExist();
  },
});

describeMigration('identity_hub_202611300005_admission_lease_generation', {
  sources: migrations,
  up: async ({ expectCollection }) => {
    const decisions = expectCollection('identityHubAdmissionDecisions');
    await decisions.toExist();
    await decisions.toHaveField('leaseGeneration', {
      type: 'integer',
      nullable: true,
    });
    await decisions.toHaveField('operationId', {
      type: 'string',
      nullable: true,
    });
  },
  down: async ({ expectCollection }) => {
    const decisions = expectCollection('identityHubAdmissionDecisions');
    await decisions.toExist();
    await decisions.not.toHaveField('leaseGeneration');
    await decisions.toHaveField('operationId', {
      type: 'string',
      nullable: true,
    });
  },
});
