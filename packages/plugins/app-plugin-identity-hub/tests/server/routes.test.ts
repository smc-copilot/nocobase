import type { Auth } from '@nocobase/app-plugin-authentication';
import { authenticationToken } from '@nocobase/app-plugin-authentication';
import type { Authorization } from '@nocobase/app-plugin-authorization';
import { authorizationToken } from '@nocobase/app-plugin-authorization';
import type { AppPluginApplication } from '@nocobase/app-server/plugins';
import {
  findApiDocumentSchemaProblems,
  findUndeclaredApiRoutes,
  generateApiDocument,
} from '@nocobase/app-server/router';
import { ServiceContainer } from '@nocobase/service-provider';
import { Hono } from 'hono';
import { describe, expect, it, vi } from 'vitest';

import {
  SETTINGS_APPS,
  SETTINGS_AUDIT,
  SETTINGS_CONFLICTS,
  SETTINGS_IDENTITIES,
  SETTINGS_MEMBERSHIPS,
  SETTINGS_ORGANIZATIONS,
  SETTINGS_PERSONS,
  SETTINGS_PROVIDERS,
} from '../../server/authorization.js';
import { hashDeploymentKey } from '../../server/deployment-key.js';
import { apiRoutes } from '../../server/routes/index.js';
import type {
  AppRegistryService,
  DeploymentService,
  MembershipService,
} from '../../server/services/apps.js';
import type { IdentityAuditLog } from '../../server/services/audit.js';
import type { BrokerProvisioningService } from '../../server/services/broker.js';
import type { ConflictQueue } from '../../server/services/conflicts.js';
import type { IdentityLinkService } from '../../server/services/identities.js';
import type { OrganizationService } from '../../server/services/organizations.js';
import type { PersonService } from '../../server/services/persons.js';
import type { DeploymentResolveService } from '../../server/services/resolve.js';
import type { OidcFlowService } from '../../server/services/oidc-flow.js';
import type { ProviderRegistry } from '../../server/services/providers.js';
import {
  appRegistryServiceToken,
  brokerProvisioningServiceToken,
  conflictQueueToken,
  deploymentResolveServiceToken,
  deploymentServiceToken,
  identityAuditLogToken,
  identityLinkServiceToken,
  membershipServiceToken,
  oidcFlowServiceToken,
  organizationServiceToken,
  personServiceToken,
  providerRegistryToken,
} from '../../server/tokens.js';

const settingsIds = [
  SETTINGS_PERSONS,
  SETTINGS_PROVIDERS,
  SETTINGS_IDENTITIES,
  SETTINGS_APPS,
  SETTINGS_MEMBERSHIPS,
  SETTINGS_ORGANIZATIONS,
  SETTINGS_AUDIT,
  SETTINGS_CONFLICTS,
];

describe('@nocobase/app-plugin-identity-hub routes', () => {
  it('denies anonymous requests', async () => {
    const { router } = await createRouter({
      authenticated: false,
      allowed: true,
    });
    expect((await router.request('/identityHub/persons')).status).toBe(401);
  });

  it('denies a signed-in caller who lacks the settings grant', async () => {
    const { router, can, createPerson } = await createRouter({
      authenticated: true,
      allowed: false,
    });
    const response = await router.request('/identityHub/persons', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ displayName: 'Ada' }),
    });
    expect(response.status).toBe(403);
    expect(await errorOf(response)).toMatchObject({
      status: 'PERMISSION_DENIED',
      reason: 'IDENTITY_HUB_MANAGE_REQUIRED',
      domain: 'identityHub',
    });
    expect(can).toHaveBeenCalledWith({
      resource: { type: 'settings', id: SETTINGS_PERSONS },
      action: 'manage',
    });
    expect(createPerson).not.toHaveBeenCalled();
  });

  it('lets a reader list persons and refuses a write', async () => {
    const { router, createPerson } = await createRouter({
      authenticated: true,
      allowed: { [SETTINGS_PERSONS]: ['read'] },
    });
    expect((await router.request('/identityHub/persons')).status).toBe(200);
    const denied = await router.request('/identityHub/persons', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ displayName: 'Ada' }),
    });
    expect(denied.status).toBe(403);
    expect(createPerson).not.toHaveBeenCalled();
  });

  it('refuses an OIDC test start without provider manage', async () => {
    const { router, startOidc } = await createRouter({
      authenticated: true,
      allowed: false,
    });
    const response = await router.request('/identityHub/oidcTestSessions', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ providerId: 'casdoor' }),
    });
    expect(response.status).toBe(403);
    expect(startOidc).not.toHaveBeenCalled();
  });

  it('starts an OIDC test session for a provider manager and hides tokens', async () => {
    const { router, startOidc } = await createRouter({
      authenticated: true,
      allowed: { [SETTINGS_PROVIDERS]: ['manage'] },
    });
    const started = await router.request('/identityHub/oidcTestSessions', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({}),
    });
    expect(started.status).toBe(200);
    const body = (await started.json()) as {
      data: { authorizationUrl: string; transactionId: string };
    };
    expect(body.data.transactionId).toBe('tx-1');
    expect(body.data.authorizationUrl).not.toContain('client_secret');
    expect(JSON.stringify(body)).not.toContain('access_token');
    expect(startOidc).toHaveBeenCalledWith('casdoor', {
      actorId: 'user-1',
    });
    const session = await router.request('/identityHub/oidcTestSessions/tx-1');
    expect(session.status).toBe(200);
    expect(await session.json()).toEqual({
      data: {
        status: 'pending',
        transactionId: 'tx-1',
        providerId: 'casdoor',
      },
    });
  });

  it('resolves a deployment key without a session', async () => {
    const { router, resolveIdentity } = await createRouter({
      authenticated: false,
      allowed: false,
    });
    const missing = await router.request('/identityHub/resolve', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        issuer: 'https://idp.example',
        subject: 'ada',
      }),
    });
    expect(missing.status).toBe(401);
    expect(await errorOf(missing)).toMatchObject({
      reason: 'IDENTITY_HUB_DEPLOYMENT_KEY_REQUIRED',
    });
    const invalid = await router.request('/identityHub/resolve', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-identity-hub-deployment-key': 'wrong-key',
      },
      body: JSON.stringify({
        issuer: 'https://idp.example',
        subject: 'ada',
      }),
    });
    expect(invalid.status).toBe(401);
    expect(await errorOf(invalid)).toMatchObject({
      reason: 'IDENTITY_HUB_DEPLOYMENT_KEY_INVALID',
    });
    expect(resolveIdentity).not.toHaveBeenCalled();
  });

  it('resolves an identity when the deployment key matches', async () => {
    const { router, resolveIdentity } = await createRouter({
      authenticated: false,
      allowed: false,
      deploymentKey: 'good-key',
    });
    const response = await router.request('/identityHub/resolve', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-identity-hub-deployment-key': 'good-key',
      },
      body: JSON.stringify({
        issuer: 'https://idp.example',
        subject: 'ada',
      }),
    });
    expect(response.status).toBe(200);
    expect(resolveIdentity).toHaveBeenCalledWith({
      deploymentId: 'portal-production',
      issuer: 'https://idp.example',
      subject: 'ada',
    });
    expect(JSON.stringify(await response.json())).not.toContain('apiKeyHash');
  });

  it('reads membership status with a deployment key and without a session', async () => {
    const { router, membershipStatus } = await createRouter({
      authenticated: false,
      allowed: false,
      deploymentKey: 'good-key',
    });
    const missing = await router.request('/identityHub/membership-status', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ personIds: ['person-1'] }),
    });
    expect(missing.status).toBe(401);
    expect(membershipStatus).not.toHaveBeenCalled();
    const response = await router.request('/identityHub/membership-status', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-identity-hub-deployment-key': 'good-key',
      },
      body: JSON.stringify({ personIds: ['person-1'] }),
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      data: [
        {
          personId: 'person-1',
          personStatus: 'active',
          membershipStatus: 'active',
          personVersion: 2,
          membershipRevision: 3,
        },
      ],
    });
    expect(membershipStatus).toHaveBeenCalledWith('portal-production', [
      'person-1',
    ]);
  });

  it('requires organization read to list organizations', async () => {
    const { router } = await createRouter({
      authenticated: true,
      allowed: { [SETTINGS_ORGANIZATIONS]: ['read'] },
    });
    expect((await router.request('/identityHub/organizations')).status).toBe(
      200,
    );
    const denied = await router.request('/identityHub/organizations', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ displayName: 'Acme' }),
    });
    expect(denied.status).toBe(403);
  });

  it('rejects an OIDC callback without a code on /identityHub/callback/:providerId', async () => {
    const { router, completeOidc } = await createRouter({
      authenticated: true,
      allowed: { [SETTINGS_PROVIDERS]: ['manage'] },
    });
    const response = await router.request(
      '/identityHub/callback/casdoor?state=s1',
    );
    expect(response.status).toBe(400);
    expect(completeOidc).not.toHaveBeenCalled();
  });

  it('requires manage before creating a broker account', async () => {
    const { router, inviteBroker } = await createRouter({
      authenticated: true,
      allowed: { [SETTINGS_PERSONS]: ['read'] },
    });
    const response = await router.request(
      '/identityHub/persons/person-1/broker-accounts',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ brokerId: 'casdoor' }),
      },
    );
    expect(response.status).toBe(403);
    expect(inviteBroker).not.toHaveBeenCalled();
  });

  it('declares every route and a document without schema problems', async () => {
    const { router } = await createRouter({
      authenticated: true,
      allowed: true,
    });
    expect(findUndeclaredApiRoutes(router)).toEqual([]);
    const document = await generateApiDocument(router, {
      info: { title: 'Identity Hub', version: '0.0.1' },
    });
    expect(findApiDocumentSchemaProblems(document)).toEqual([]);
    const operationIds = Object.values(document.paths ?? {}).flatMap((item) =>
      Object.values(item ?? {}).map(
        (operation) => (operation as { operationId?: string }).operationId,
      ),
    );
    expect(operationIds).toEqual(
      expect.arrayContaining([
        'identityHubListPersons',
        'identityHubCreatePerson',
        'identityHubGetPerson',
        'identityHubGetPersonDetail',
        'identityHubUpdatePerson',
        'identityHubDisablePerson',
        'identityHubEnablePerson',
        'identityHubArchivePerson',
        'identityHubListProviders',
        'identityHubGetProvider',
        'identityHubCreateProvider',
        'identityHubUpdateProvider',
        'identityHubTestProvider',
        'identityHubPreviewProviderSync',
        'identityHubStartProviderSync',
        'identityHubListProviderSyncRuns',
        'identityHubPreviewIdentityLink',
        'identityHubLinkIdentity',
        'identityHubUnlinkIdentity',
        'identityHubListApps',
        'identityHubCreateApp',
        'identityHubUpdateApp',
        'identityHubListDeployments',
        'identityHubCreateDeployment',
        'identityHubGetDeployment',
        'identityHubUpdateDeployment',
        'identityHubRotateDeploymentApiKey',
        'identityHubListMemberships',
        'identityHubGrantMembership',
        'identityHubGrantMembershipBatch',
        'identityHubPauseMembership',
        'identityHubRevokeMembership',
        'identityHubListOrganizations',
        'identityHubCreateOrganization',
        'identityHubGetOrganization',
        'identityHubUpdateOrganization',
        'identityHubListDepartments',
        'identityHubCreateDepartment',
        'identityHubGetDepartment',
        'identityHubUpdateDepartment',
        'identityHubListAuditEvents',
        'identityHubListConflicts',
        'identityHubGetConflict',
        'identityHubResolveConflict',
        'identityHubCreateBrokerAccount',
        'identityHubDisableBrokerAccount',
        'identityHubEnableBrokerAccount',
        'identityHubRegisterDeploymentClient',
        'identityHubResolve',
        'identityHubMembershipStatus',
        'identityHubStartOidcTest',
        'identityHubGetOidcTestSession',
      ]),
    );
    for (const id of settingsIds) {
      expect(id.startsWith('identityHub.')).toBe(true);
    }
  });
});

async function errorOf(response: Response): Promise<Record<string, unknown>> {
  return ((await response.json()) as { error: Record<string, unknown> }).error;
}

async function createRouter(options: {
  authenticated: boolean;
  allowed: boolean | Readonly<Record<string, readonly ('read' | 'manage')[]>>;
  deploymentKey?: string;
}) {
  const container = new ServiceContainer();
  const can = vi.fn(
    async (requirement: {
      resource: { type: string; id: string };
      action: string;
    }) => {
      if (options.allowed === true) return true;
      if (options.allowed === false) return false;
      return (
        options.allowed[requirement.resource.id]?.includes(
          requirement.action as 'read' | 'manage',
        ) ?? false
      );
    },
  );
  container.instance(authenticationToken, {
    required: () => async (context, next) => {
      if (!options.authenticated) {
        return context.json({ error: 'Authentication required.' }, 401);
      }
      context.set('auth', { user: { id: 'user-1' }, session: {} });
      await next();
    },
  } as unknown as Auth);
  container.instance(authorizationToken, {
    middleware: () => async (context, next) => {
      context.set('authz', { can });
      await next();
    },
  } as unknown as Authorization);
  const createPerson = vi.fn(async () => ({ personId: 'person-1' }));
  const page = async () => ({ items: [], total: 0, page: 1, pageSize: 20 });
  container.instance(personServiceToken, {
    list: page,
    create: createPerson,
    get: async () => ({ personId: 'person-1' }),
    update: async () => ({ personId: 'person-1' }),
    disable: async () => ({ personId: 'person-1' }),
    enable: async () => ({ personId: 'person-1' }),
    archive: async () => ({ personId: 'person-1' }),
  } as unknown as PersonService);
  container.instance(providerRegistryToken, {
    list: page,
    create: async () => ({ providerId: 'manual' }),
    update: async () => ({ providerId: 'manual' }),
    get: async () => ({ providerId: 'manual' }),
  } as unknown as ProviderRegistry);
  container.instance(identityLinkServiceToken, {
    linkPreview: async () => ({
      identityKey: 'sub:ada',
      existingIdentity: null,
      suggestedPersonId: null,
      emailMatchIgnored: false,
    }),
    link: async () => ({ identityId: 'identity-1' }),
    unlink: async () => ({ identityId: 'identity-1' }),
    listForPerson: async () => [],
  } as unknown as IdentityLinkService);
  container.instance(appRegistryServiceToken, {
    list: page,
    register: async () => ({ appId: 'portal' }),
    update: async () => ({ appId: 'portal' }),
    get: async () => ({ appId: 'portal' }),
  } as unknown as AppRegistryService);
  const acceptedKeyHash = options.deploymentKey
    ? hashDeploymentKey(options.deploymentKey)
    : undefined;
  container.instance(deploymentServiceToken, {
    list: page,
    create: async () => ({ deploymentId: 'portal-production' }),
    update: async () => ({ deploymentId: 'portal-production' }),
    get: async () => ({ deploymentId: 'portal-production' }),
    findByApiKeyHash: async (hash: string) =>
      acceptedKeyHash && hash === acceptedKeyHash
        ? {
            deploymentId: 'portal-production',
            appId: 'portal',
            status: 'active',
          }
        : undefined,
    rotateApiKey: async () => ({
      deploymentId: 'portal-production',
      apiKey: 'plaintext-once',
    }),
  } as unknown as DeploymentService);
  container.instance(membershipServiceToken, {
    list: page,
    grant: async () => ({ membershipId: 'membership-1' }),
    revoke: async () => ({ membershipId: 'membership-1' }),
    pause: async () => ({ membershipId: 'membership-1', status: 'suspended' }),
    grantMany: async () => [],
    listForPerson: async () => [],
  } as unknown as MembershipService);
  container.instance(organizationServiceToken, {
    listOrganizations: page,
    createOrganization: async () => ({ organizationId: 'org-1' }),
    updateOrganization: async () => ({ organizationId: 'org-1' }),
    getOrganization: async () => ({ organizationId: 'org-1' }),
    listDepartments: page,
    createDepartment: async () => ({ departmentId: 'dept-1' }),
    updateDepartment: async () => ({ departmentId: 'dept-1' }),
    getDepartment: async () => ({ departmentId: 'dept-1' }),
  } as unknown as OrganizationService);
  container.instance(identityAuditLogToken, {
    list: page,
  } as unknown as IdentityAuditLog);
  container.instance(conflictQueueToken, {
    list: page,
    get: async () => ({ conflictId: 'conflict-1' }),
    resolve: async () => ({ conflictId: 'conflict-1' }),
  } as unknown as ConflictQueue);
  const membershipStatus = vi.fn(async () => [
    {
      personId: 'person-1',
      personStatus: 'active',
      membershipStatus: 'active',
      personVersion: 2,
      membershipRevision: 3,
    },
  ]);
  const resolveIdentity = vi.fn(async () => ({
    personId: 'person-1',
    personRevision: 1,
    version: 1,
    membershipRevision: 1,
    deploymentId: 'portal-production',
    appId: 'portal',
    displayName: 'Ada',
    email: null,
    username: null,
    employeeNo: null,
    mobile: null,
    organizationId: null,
    departmentId: null,
    status: 'active' as const,
  }));
  container.instance(deploymentResolveServiceToken, {
    resolve: resolveIdentity,
    membershipStatus,
  } as unknown as DeploymentResolveService);
  const startOidc = vi.fn(async () => ({
    authorizationUrl: 'https://idp.example/auth?state=s&nonce=n',
    transactionId: 'tx-1',
  }));
  const completeOidc = vi.fn(async () => ({
    providerId: 'casdoor',
    personId: 'person-1',
    firstLogin: true,
    issuerFingerprint: 'a'.repeat(64),
    subjectFingerprint: 'b'.repeat(64),
  }));
  const inviteBroker = vi.fn(async () => ({
    mappingId: 'map-1',
    brokerId: 'casdoor',
    brokerIssuer: 'https://idp.example',
    brokerSubject: 'subject-1',
    personId: 'person-1',
    status: 'active',
    revision: 1,
    outcome: 'created' as const,
    createdAt: '2026-11-29T00:00:00.000Z',
    updatedAt: '2026-11-29T00:00:00.000Z',
  }));
  container.instance(brokerProvisioningServiceToken, {
    createOrInviteAccount: inviteBroker,
    disableAccount: async () => ({ mappingId: 'map-1', status: 'disabled' }),
    enableAccount: async () => ({ mappingId: 'map-1', status: 'active' }),
    registerClient: async () => ({
      deploymentId: 'portal-production',
      brokerId: 'casdoor',
      clientId: 'client-1',
      clientSecret: 'once',
      clientSecretRef: 'env:IDENTITY_HUB_OIDC_CLIENT_SECRET_PORTAL',
    }),
  } as unknown as BrokerProvisioningService);
  container.instance(oidcFlowServiceToken, {
    start: startOidc,
    callback: completeOidc,
    session: async () => ({
      status: 'pending',
      transactionId: 'tx-1',
      providerId: 'casdoor',
    }),
  } as unknown as OidcFlowService);
  const router = await apiRoutes.createRouter({
    appName: 'test',
    publicBasePath: '',
    paths: {} as never,
    config: { app: { name: 'test', publicBasePath: '' } },
    router: new Hono(),
    container,
  } as AppPluginApplication);
  return {
    router,
    can,
    createPerson,
    startOidc,
    completeOidc,
    resolveIdentity,
    membershipStatus,
    inviteBroker,
  };
}
