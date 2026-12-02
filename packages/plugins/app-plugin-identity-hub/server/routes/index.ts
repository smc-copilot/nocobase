import { authenticationToken } from '@nocobase/app-plugin-authentication';
import { authorizationToken } from '@nocobase/app-plugin-authorization';
import type { AppPluginApplication } from '@nocobase/app-server/plugins';
import {
  apiErrorHandler,
  apiErrorResponse,
  apiErrorResponses,
  apiValidator,
  dataResponse,
  defineApiRoutes,
  describeRoute,
  listResponse,
  type AppApiRouteContribution,
} from '@nocobase/app-server/router';
import { Hono } from 'hono';
import { createMiddleware } from 'hono/factory';

import {
  SETTINGS_ADMISSION,
  SETTINGS_APPS,
  SETTINGS_AUDIT,
  SETTINGS_CONFLICTS,
  SETTINGS_IDENTITIES,
  SETTINGS_MEMBERSHIPS,
  SETTINGS_ORGANIZATIONS,
  SETTINGS_PERSONS,
  SETTINGS_PROVIDERS,
} from '../authorization.js';
import { hubError } from '../errors.js';
import type { ActorContext } from '../model.js';
import type {
  DeploymentInput,
  GrantMembershipInput,
} from '../services/apps.js';
import type { CatalogSnapshot } from '../services/app-catalog-sync.js';
import { loadPersonDetail } from '../services/person-detail.js';
import {
  DEPLOYMENT_KEY_HEADER,
  requireDeploymentKey,
} from '../services/resolve.js';
import { registerControlBridgeRoutes } from './control-bridge.js';
import {
  registerIamDeploymentKeyRoutes,
  registerIamSessionRoutes,
} from './iam.js';
import type { HubEnv } from './hub-env.js';
import {
  registerReleaseAdmissionEvaluate,
  registerReleaseAdmissionReads,
} from './release-admission.js';
import {
  appCatalogSyncServiceToken,
  appRegistryServiceToken,
  brokerProvisioningServiceToken,
  conflictQueueToken,
  deploymentResolveServiceToken,
  deploymentServiceToken,
  identityAuditLogToken,
  identityLinkServiceToken,
  identitySyncServiceToken,
  membershipServiceToken,
  oidcFlowServiceToken,
  organizationServiceToken,
  personServiceToken,
  providerRegistryToken,
} from '../tokens.js';
import {
  AppBodySchema,
  AppCatalogSyncBodySchema,
  AppCatalogSyncResultSchema,
  AppPatchSchema,
  AppParamsSchema,
  AppSchema,
  BatchMembershipSchema,
  BrokerAccountBodySchema,
  BrokerAccountSchema,
  BrokerMappingParamsSchema,
  BrokerSubjectSchema,
  DepartmentBodySchema,
  DepartmentListQuerySchema,
  DepartmentParamsSchema,
  DepartmentPatchSchema,
  DepartmentSchema,
  DeploymentApiKeySchema,
  DeploymentBodySchema,
  DeploymentParamsSchema,
  DeploymentPatchSchema,
  DeploymentSchema,
  AuditEventSchema,
  ConflictListQuerySchema,
  ConflictParamsSchema,
  ConflictSchema,
  CreatePersonSchema,
  GrantMembershipSchema,
  IdentitySchema,
  LinkPreviewResultSchema,
  LinkPreviewSchema,
  LinkSchema,
  MergePersonSchema,
  MembershipBatchResultSchema,
  MembershipParamsSchema,
  MembershipSchema,
  OrganizationBodySchema,
  OrganizationParamsSchema,
  OrganizationPatchSchema,
  OrganizationSchema,
  PageMetaSchema,
  PageQuerySchema,
  PauseMembershipSchema,
  PersonAliasSchema,
  PersonDetailSchema,
  PersonListQuerySchema,
  PersonParamsSchema,
  PersonSchema,
  ProviderBodySchema,
  ProviderHealthSchema,
  ProviderParamsSchema,
  ProviderPatchSchema,
  ProviderSchema,
  RegisterClientBodySchema,
  RegisteredClientSchema,
  ResolveConflictSchema,
  MembershipStatusBodySchema,
  MembershipStatusListSchema,
  ResolveIdentitySchema,
  ResolveResultSchema,
  StartOidcTestSchema,
  SyncPreviewSchema,
  SyncRunSchema,
  UnlinkSchema,
  UpdatePersonSchema,
  OidcCallbackParamsSchema,
  OidcCallbackQuerySchema,
  OidcCallbackResultSchema,
  OidcStartResultSchema,
  OidcTestSessionParamsSchema,
  OidcTestSessionSchema,
} from './schemas.js';

const tags = ['IdentityHub'];
const denied = {
  read: 'IDENTITY_HUB_ACCESS_REQUIRED',
  manage: 'IDENTITY_HUB_MANAGE_REQUIRED',
} as const;

function requireSettings(id: string, action: 'read' | 'manage') {
  return createMiddleware<HubEnv>(async (context, next) => {
    const allowed = await context.get('authz').can({
      resource: { type: 'settings', id },
      action,
    });
    if (!allowed) {
      throw hubError(
        'PERMISSION_DENIED',
        denied[action],
        action === 'read'
          ? 'Identity Hub read access is required.'
          : 'Identity Hub manage access is required.',
      );
    }
    await next();
  });
}

function actorOf(context: {
  get(key: 'auth'): HubEnv['Variables']['auth'];
}): ActorContext {
  const auth = context.get('auth');
  return { actorId: auth?.user?.id ?? null };
}

function readJson<T>(context: { req: { valid(target: 'json'): unknown } }): T {
  return context.req.valid('json') as T;
}

function readQuery<T>(context: {
  req: { valid(target: 'query'): unknown };
}): T {
  return context.req.valid('query') as T;
}

function readParam<T>(context: {
  req: { valid(target: 'param'): unknown };
}): T {
  return context.req.valid('param') as T;
}

export const apiRoutes: AppApiRouteContribution<AppPluginApplication> =
  defineApiRoutes(({ container }) => {
    const root = new Hono();
    const router = new Hono<HubEnv>();
    const authentication = container.resolve(authenticationToken);
    const authorization = container.resolve(authorizationToken);
    router.onError((error, context) => apiErrorHandler(error, context));

    const personsRead = requireSettings(SETTINGS_PERSONS, 'read');
    const personsManage = requireSettings(SETTINGS_PERSONS, 'manage');
    const providersRead = requireSettings(SETTINGS_PROVIDERS, 'read');
    const providersManage = requireSettings(SETTINGS_PROVIDERS, 'manage');
    const identitiesManage = requireSettings(SETTINGS_IDENTITIES, 'manage');
    const appsRead = requireSettings(SETTINGS_APPS, 'read');
    const appsManage = requireSettings(SETTINGS_APPS, 'manage');
    const membershipsRead = requireSettings(SETTINGS_MEMBERSHIPS, 'read');
    const membershipsManage = requireSettings(SETTINGS_MEMBERSHIPS, 'manage');
    const auditRead = requireSettings(SETTINGS_AUDIT, 'read');
    const conflictsRead = requireSettings(SETTINGS_CONFLICTS, 'read');
    const conflictsManage = requireSettings(SETTINGS_CONFLICTS, 'manage');
    const admissionRead = requireSettings(SETTINGS_ADMISSION, 'read');
    const organizationsRead = requireSettings(SETTINGS_ORGANIZATIONS, 'read');
    const organizationsManage = requireSettings(
      SETTINGS_ORGANIZATIONS,
      'manage',
    );

    const persons = () => container.resolve(personServiceToken);
    const providers = () => container.resolve(providerRegistryToken);
    const sync = () => container.resolve(identitySyncServiceToken);
    const identities = () => container.resolve(identityLinkServiceToken);
    const apps = () => container.resolve(appRegistryServiceToken);
    const catalogSync = () => container.resolve(appCatalogSyncServiceToken);
    const deployments = () => container.resolve(deploymentServiceToken);
    const memberships = () => container.resolve(membershipServiceToken);
    const audit = () => container.resolve(identityAuditLogToken);
    const conflicts = () => container.resolve(conflictQueueToken);
    const oidcFlow = () => container.resolve(oidcFlowServiceToken);
    const organizations = () => container.resolve(organizationServiceToken);
    const resolveAccess = () =>
      container.resolve(deploymentResolveServiceToken);
    const broker = () => container.resolve(brokerProvisioningServiceToken);

    router.post(
      '/identityHub/resolve',
      createMiddleware<HubEnv>(async (context, next) => {
        const deployment = await requireDeploymentKey(
          deployments(),
          context.req.header(DEPLOYMENT_KEY_HEADER),
        );
        context.set('hubDeployment', deployment);
        await next();
      }),
      describeRoute({
        tags,
        summary: 'Resolve a verified identity for a deployment',
        operationId: 'identityHubResolve',
        description:
          'No session is created. Authenticate with the x-identity-hub-deployment-key header. The hub checks that the person, deployment, and membership are active and that the membership validity window contains the current time.',
        security: [],
        responses: {
          200: dataResponse(ResolveResultSchema),
          400: apiErrorResponse(
            400,
            'The person is not active (`IDENTITY_HUB_PERSON_NOT_ACTIVE`), the deployment is not active (`IDENTITY_HUB_DEPLOYMENT_NOT_ACTIVE`), the identity is inactive (`IDENTITY_HUB_IDENTITY_NOT_ACTIVE`), or the membership is revoked, inactive, not yet valid, or expired.',
          ),
          401: apiErrorResponse(401),
          404: apiErrorResponse(404),
          500: apiErrorResponse(500),
        },
      }),
      apiValidator('json', ResolveIdentitySchema),
      async (context) => {
        const deployment = context.get('hubDeployment');
        if (!deployment) {
          throw hubError(
            'UNAUTHENTICATED',
            'IDENTITY_HUB_DEPLOYMENT_KEY_REQUIRED',
            'The x-identity-hub-deployment-key header is required.',
          );
        }
        const body = readJson<{ issuer: string; subject: string }>(context);
        return context.json({
          data: await resolveAccess().resolve({
            deploymentId: deployment.deploymentId,
            issuer: body.issuer,
            subject: body.subject,
          }),
        });
      },
    );

    router.post(
      '/identityHub/membership-status',
      createMiddleware<HubEnv>(async (context, next) => {
        const deployment = await requireDeploymentKey(
          deployments(),
          context.req.header(DEPLOYMENT_KEY_HEADER),
        );
        context.set('hubDeployment', deployment);
        await next();
      }),
      describeRoute({
        tags,
        summary: 'Read person and membership status for reconciliation',
        operationId: 'identityHubMembershipStatus',
        description:
          'No session is created. Authenticate with the x-identity-hub-deployment-key header. Returns each person even when the person is disabled or the membership is revoked, expired, or missing, so a business app can revoke local sessions. This is the poll API; the hub does not push revocation.',
        security: [],
        responses: {
          200: dataResponse(MembershipStatusListSchema),
          401: apiErrorResponse(401),
          404: apiErrorResponse(404),
          500: apiErrorResponse(500),
        },
      }),
      apiValidator('json', MembershipStatusBodySchema),
      async (context) => {
        const deployment = context.get('hubDeployment');
        if (!deployment) {
          throw hubError(
            'UNAUTHENTICATED',
            'IDENTITY_HUB_DEPLOYMENT_KEY_REQUIRED',
            'The x-identity-hub-deployment-key header is required.',
          );
        }
        const body = readJson<{ personIds: string[] }>(context);
        return context.json({
          data: await resolveAccess().membershipStatus(
            deployment.deploymentId,
            body.personIds,
          ),
        });
      },
    );

    registerIamDeploymentKeyRoutes(router, container);
    registerControlBridgeRoutes(router as never, container);
    registerReleaseAdmissionEvaluate(router, container, {
      requireSession: authentication.required(),
      bindAuthz: authorization.middleware(),
    });

    router.use('*', authentication.required(), authorization.middleware());
    registerIamSessionRoutes(router, container);
    registerReleaseAdmissionReads(router, container, admissionRead);

    router.get(
      '/identityHub/persons',
      personsRead,
      describeRoute({
        tags,
        summary: 'List persons',
        operationId: 'identityHubListPersons',
        description: 'Requires read on identityHub.persons.',
        responses: {
          200: listResponse(PersonSchema, PageMetaSchema),
          ...apiErrorResponses,
        },
      }),
      apiValidator('query', PersonListQuerySchema),
      async (context) => {
        const page = await persons().list(readQuery(context));
        return context.json({
          data: page.items,
          meta: { total: page.total, page: page.page, pageSize: page.pageSize },
        });
      },
    );

    router.post(
      '/identityHub/persons',
      personsManage,
      describeRoute({
        tags,
        summary: 'Create a person',
        operationId: 'identityHubCreatePerson',
        description:
          'Requires manage on identityHub.persons. A duplicate employee number is queued as a conflict and answers 409. An optional manual identity is written in the same transaction.',
        responses: {
          200: dataResponse(PersonSchema),
          ...apiErrorResponses,
          409: apiErrorResponse(409),
        },
      }),
      apiValidator('json', CreatePersonSchema),
      async (context) =>
        context.json({
          data: await persons().create(readJson(context), actorOf(context)),
        }),
    );

    router.get(
      '/identityHub/persons/:personId',
      personsRead,
      describeRoute({
        tags,
        summary: 'Get a person',
        operationId: 'identityHubGetPerson',
        description: 'Requires read on identityHub.persons.',
        responses: {
          200: dataResponse(PersonSchema),
          ...apiErrorResponses,
          404: apiErrorResponse(404),
        },
      }),
      apiValidator('param', PersonParamsSchema),
      async (context) =>
        context.json({
          data: await persons().get(
            readParam<{ personId: string }>(context).personId,
          ),
        }),
    );

    router.get(
      '/identityHub/persons/:personId/detail',
      personsRead,
      describeRoute({
        tags,
        summary: 'Get a person detail aggregate',
        operationId: 'identityHubGetPersonDetail',
        description:
          'Requires read on identityHub.persons. Returns the person, linked identities, deployment memberships, and the 50 most recent audit events for the person.',
        responses: {
          200: dataResponse(PersonDetailSchema),
          ...apiErrorResponses,
          404: apiErrorResponse(404),
        },
      }),
      apiValidator('param', PersonParamsSchema),
      async (context) =>
        context.json({
          data: await loadPersonDetail(
            {
              persons: persons(),
              identities: identities(),
              memberships: memberships(),
              audit: audit(),
            },
            readParam<{ personId: string }>(context).personId,
          ),
        }),
    );

    router.patch(
      '/identityHub/persons/:personId',
      personsManage,
      describeRoute({
        tags,
        summary: 'Update a person',
        operationId: 'identityHubUpdatePerson',
        description: 'Requires manage on identityHub.persons. Bumps version.',
        responses: {
          200: dataResponse(PersonSchema),
          ...apiErrorResponses,
          404: apiErrorResponse(404),
          409: apiErrorResponse(409),
        },
      }),
      apiValidator('param', PersonParamsSchema),
      apiValidator('json', UpdatePersonSchema),
      async (context) =>
        context.json({
          data: await persons().update(
            readParam<{ personId: string }>(context).personId,
            readJson(context),
            actorOf(context),
          ),
        }),
    );

    for (const [verb, method, summary, operationId] of [
      ['disable', 'disable', 'Disable a person', 'identityHubDisablePerson'],
      ['enable', 'enable', 'Enable a person', 'identityHubEnablePerson'],
      ['archive', 'archive', 'Archive a person', 'identityHubArchivePerson'],
    ] as const) {
      router.post(
        `/identityHub/persons/:personId/${verb}`,
        personsManage,
        describeRoute({
          tags,
          summary,
          operationId,
          description: 'Requires manage on identityHub.persons. Bumps version.',
          responses: {
            200: dataResponse(PersonSchema),
            ...apiErrorResponses,
            400: apiErrorResponse(400),
            404: apiErrorResponse(404),
          },
        }),
        apiValidator('param', PersonParamsSchema),
        async (context) =>
          context.json({
            data: await persons()[method](
              readParam<{ personId: string }>(context).personId,
              actorOf(context),
            ),
          }),
      );
    }

    router.post(
      '/identityHub/persons/:personId/merge',
      personsManage,
      describeRoute({
        tags,
        summary: 'Merge a person into a survivor',
        operationId: 'identityHubMergePerson',
        description:
          'Requires manage on identityHub.persons. The path person is recorded as an alias of survivorPersonId, or of survivor when that field is sent instead. Email is never used to choose the survivor. The alias row is written to identityHubPersonAliases, the alias person is archived when it is not already archived, and the action is audited.',
        responses: {
          200: dataResponse(PersonAliasSchema),
          ...apiErrorResponses,
          400: apiErrorResponse(400),
          404: apiErrorResponse(404),
          409: apiErrorResponse(409),
        },
      }),
      apiValidator('param', PersonParamsSchema),
      apiValidator('json', MergePersonSchema),
      async (context) =>
        context.json({
          data: await persons().merge(
            readParam<{ personId: string }>(context).personId,
            readJson(context),
            actorOf(context),
          ),
        }),
    );

    router.post(
      '/identityHub/persons/:personId/broker-accounts',
      personsManage,
      describeRoute({
        tags,
        summary: 'Create or invite a broker account for a person',
        operationId: 'identityHubCreateBrokerAccount',
        description:
          'Requires manage on identityHub.persons. The broker is not the person authority. A failed broker call does not save a mapping. The audit record has no secret.',
        responses: {
          200: dataResponse(BrokerAccountSchema),
          ...apiErrorResponses,
          400: apiErrorResponse(400),
          404: apiErrorResponse(404),
          409: apiErrorResponse(409),
        },
      }),
      apiValidator('param', PersonParamsSchema),
      apiValidator('json', BrokerAccountBodySchema),
      async (context) => {
        const body = readJson<{
          brokerId: string;
          email?: string | null;
          username?: string | null;
        }>(context);
        return context.json({
          data: await broker().createOrInviteAccount(
            {
              personId: readParam<{ personId: string }>(context).personId,
              brokerId: body.brokerId,
              email: body.email,
              username: body.username,
            },
            actorOf(context),
          ),
        });
      },
    );

    router.get(
      '/identityHub/providers',
      providersRead,
      describeRoute({
        tags,
        summary: 'List identity providers',
        operationId: 'identityHubListProviders',
        description: 'Requires read on identityHub.providers.',
        responses: {
          200: listResponse(ProviderSchema, PageMetaSchema),
          ...apiErrorResponses,
        },
      }),
      apiValidator('query', PageQuerySchema),
      async (context) => {
        const page = await providers().list(readQuery(context));
        return context.json({
          data: page.items,
          meta: { total: page.total, page: page.page, pageSize: page.pageSize },
        });
      },
    );

    router.get(
      '/identityHub/providers/:providerId',
      providersRead,
      describeRoute({
        tags,
        summary: 'Get an identity provider',
        operationId: 'identityHubGetProvider',
        description:
          'Requires read on identityHub.providers. The response reports whether a secret is configured and never returns the secret.',
        responses: {
          200: dataResponse(ProviderSchema),
          ...apiErrorResponses,
          404: apiErrorResponse(404),
        },
      }),
      apiValidator('param', ProviderParamsSchema),
      async (context) =>
        context.json({
          data: await providers().get(
            readParam<{ providerId: string }>(context).providerId,
          ),
        }),
    );

    router.post(
      '/identityHub/providers',
      providersManage,
      describeRoute({
        tags,
        summary: 'Register an identity provider',
        operationId: 'identityHubCreateProvider',
        description:
          'Requires manage on identityHub.providers. Stores secretRef only, never a secret value.',
        responses: {
          200: dataResponse(ProviderSchema),
          ...apiErrorResponses,
          409: apiErrorResponse(409),
        },
      }),
      apiValidator('json', ProviderBodySchema),
      async (context) =>
        context.json({
          data: await providers().create(readJson(context), actorOf(context)),
        }),
    );

    router.patch(
      '/identityHub/providers/:providerId',
      providersManage,
      describeRoute({
        tags,
        summary: 'Update an identity provider',
        operationId: 'identityHubUpdateProvider',
        description: 'Requires manage on identityHub.providers.',
        responses: {
          200: dataResponse(ProviderSchema),
          ...apiErrorResponses,
          404: apiErrorResponse(404),
        },
      }),
      apiValidator('param', ProviderParamsSchema),
      apiValidator('json', ProviderPatchSchema),
      async (context) =>
        context.json({
          data: await providers().update(
            readParam<{ providerId: string }>(context).providerId,
            readJson(context),
            actorOf(context),
          ),
        }),
    );

    router.post(
      '/identityHub/providers/:providerId/test',
      providersManage,
      describeRoute({
        tags,
        summary: 'Test an identity provider connection',
        operationId: 'identityHubTestProvider',
        description:
          'Requires manage on identityHub.providers. Calls the provider adapter health check and records lastHealthCheckAt.',
        responses: {
          200: dataResponse(ProviderHealthSchema),
          ...apiErrorResponses,
          400: apiErrorResponse(400),
          404: apiErrorResponse(404),
        },
      }),
      apiValidator('param', ProviderParamsSchema),
      async (context) =>
        context.json({
          data: await sync().testConnection(
            readParam<{ providerId: string }>(context).providerId,
            actorOf(context),
          ),
        }),
    );

    router.post(
      '/identityHub/providers/:providerId/sync-preview',
      providersManage,
      describeRoute({
        tags,
        summary: 'Preview a provider directory sync',
        operationId: 'identityHubPreviewProviderSync',
        description:
          'Requires manage on identityHub.providers. Reads the first directory page and writes no person or identity rows.',
        responses: {
          200: dataResponse(SyncPreviewSchema),
          ...apiErrorResponses,
          400: apiErrorResponse(400),
          404: apiErrorResponse(404),
        },
      }),
      apiValidator('param', ProviderParamsSchema),
      async (context) =>
        context.json({
          data: await sync().syncPreview(
            readParam<{ providerId: string }>(context).providerId,
            actorOf(context),
          ),
        }),
    );

    router.post(
      '/identityHub/providers/:providerId/sync-runs',
      providersManage,
      describeRoute({
        tags,
        summary: 'Run a provider directory sync',
        operationId: 'identityHubStartProviderSync',
        description:
          'Requires manage on identityHub.providers. Creates or links hub persons from the directory. A per-user failure is recorded on the run and does not disable other identities.',
        responses: {
          200: dataResponse(SyncRunSchema),
          ...apiErrorResponses,
          400: apiErrorResponse(400),
          404: apiErrorResponse(404),
        },
      }),
      apiValidator('param', ProviderParamsSchema),
      async (context) =>
        context.json({
          data: await sync().syncRun(
            readParam<{ providerId: string }>(context).providerId,
            actorOf(context),
          ),
        }),
    );

    router.get(
      '/identityHub/providers/:providerId/sync-runs',
      providersRead,
      describeRoute({
        tags,
        summary: 'List provider sync runs',
        operationId: 'identityHubListProviderSyncRuns',
        description: 'Requires read on identityHub.providers.',
        responses: {
          200: listResponse(SyncRunSchema, PageMetaSchema),
          ...apiErrorResponses,
          404: apiErrorResponse(404),
        },
      }),
      apiValidator('param', ProviderParamsSchema),
      apiValidator('query', PageQuerySchema),
      async (context) => {
        const page = await sync().listSyncRuns(
          readParam<{ providerId: string }>(context).providerId,
          readQuery(context),
        );
        return context.json({
          data: page.items,
          meta: { total: page.total, page: page.page, pageSize: page.pageSize },
        });
      },
    );

    router.post(
      '/identityHub/identities/link-preview',
      identitiesManage,
      describeRoute({
        tags,
        summary: 'Preview an identity link',
        operationId: 'identityHubPreviewIdentityLink',
        description:
          'Requires manage on identityHub.identities. Email is never used to choose a person.',
        responses: {
          200: dataResponse(LinkPreviewResultSchema),
          ...apiErrorResponses,
        },
      }),
      apiValidator('json', LinkPreviewSchema),
      async (context) =>
        context.json({
          data: await identities().linkPreview(readJson(context)),
        }),
    );

    router.post(
      '/identityHub/identities/link',
      identitiesManage,
      describeRoute({
        tags,
        summary: 'Link an identity to a person',
        operationId: 'identityHubLinkIdentity',
        description:
          'Requires manage on identityHub.identities. A unique constraint race answers 409.',
        responses: {
          200: dataResponse(IdentitySchema),
          ...apiErrorResponses,
          404: apiErrorResponse(404),
          409: apiErrorResponse(409),
        },
      }),
      apiValidator('json', LinkSchema),
      async (context) =>
        context.json({
          data: await identities().link(readJson(context), actorOf(context)),
        }),
    );

    router.post(
      '/identityHub/identities/unlink',
      identitiesManage,
      describeRoute({
        tags,
        summary: 'Unlink an identity',
        operationId: 'identityHubUnlinkIdentity',
        description:
          'Requires manage on identityHub.identities. The row is kept with status unlinked, liveIdentityKey cleared, and unlinkedAt set. A later link creates a new identity id.',
        responses: {
          200: dataResponse(IdentitySchema),
          ...apiErrorResponses,
          404: apiErrorResponse(404),
        },
      }),
      apiValidator('json', UnlinkSchema),
      async (context) =>
        context.json({
          data: await identities().unlink(readJson(context), actorOf(context)),
        }),
    );

    router.post(
      '/identityHub/appCatalog/sync',
      appsManage,
      describeRoute({
        tags,
        summary: 'Sync applications from a catalog snapshot',
        operationId: 'identityHubSyncAppCatalog',
        description:
          'Requires manage on identityHub.apps. Creates missing applications as suspended and updates source fields when the package name matches. appKind, releaseEligible, and deploymentProfile are stored together on application metadata and, for appKind and releaseEligible, on the application columns. A package-name conflict answers 409 and writes nothing. Sync does not grant memberships and does not change a deployment release.',
        responses: {
          200: dataResponse(AppCatalogSyncResultSchema),
          ...apiErrorResponses,
          400: apiErrorResponse(400),
          409: apiErrorResponse(
            409,
            'The snapshot conflicts with an existing application or package name (`IDENTITY_HUB_APP_CATALOG_CONFLICT`). No applications were created or updated.',
          ),
        },
      }),
      apiValidator('json', AppCatalogSyncBodySchema),
      async (context) => {
        const summary = await catalogSync().sync(
          readJson<CatalogSnapshot>(context),
          actorOf(context),
        );
        if (summary.conflicts.length > 0) {
          throw hubError(
            'ALREADY_EXISTS',
            'IDENTITY_HUB_APP_CATALOG_CONFLICT',
            'The catalog snapshot conflicts with the application registry. No applications were created or updated.',
            { summary },
          );
        }
        return context.json({ data: summary });
      },
    );

    router.get(
      '/identityHub/apps',
      appsRead,
      describeRoute({
        tags,
        summary: 'List applications',
        operationId: 'identityHubListApps',
        description: 'Requires read on identityHub.apps.',
        responses: {
          200: listResponse(AppSchema, PageMetaSchema),
          ...apiErrorResponses,
        },
      }),
      apiValidator('query', PageQuerySchema),
      async (context) => {
        const page = await apps().list(readQuery(context));
        return context.json({
          data: page.items,
          meta: { total: page.total, page: page.page, pageSize: page.pageSize },
        });
      },
    );

    router.post(
      '/identityHub/apps',
      appsManage,
      describeRoute({
        tags,
        summary: 'Register an application',
        operationId: 'identityHubCreateApp',
        description: 'Requires manage on identityHub.apps.',
        responses: {
          200: dataResponse(AppSchema),
          ...apiErrorResponses,
          409: apiErrorResponse(409),
        },
      }),
      apiValidator('json', AppBodySchema),
      async (context) =>
        context.json({
          data: await apps().register(readJson(context), actorOf(context)),
        }),
    );

    router.get(
      '/identityHub/apps/:appId',
      appsRead,
      describeRoute({
        tags,
        summary: 'Get an application',
        operationId: 'identityHubGetApp',
        description:
          'Requires read on identityHub.apps. Returns the same application view as list, including source identity when a catalog sync stored it.',
        responses: {
          200: dataResponse(AppSchema),
          ...apiErrorResponses,
          404: apiErrorResponse(404),
        },
      }),
      apiValidator('param', AppParamsSchema),
      async (context) =>
        context.json({
          data: await apps().get(readParam<{ appId: string }>(context).appId),
        }),
    );

    router.patch(
      '/identityHub/apps/:appId',
      appsManage,
      describeRoute({
        tags,
        summary: 'Update an application',
        operationId: 'identityHubUpdateApp',
        description:
          'Requires manage on identityHub.apps. A status change must follow the registry state machine. An illegal change answers 400 IDENTITY_HUB_INVALID_TRANSITION. The legacy status disabled is accepted as suspended.',
        responses: {
          200: dataResponse(AppSchema),
          ...apiErrorResponses,
          400: apiErrorResponse(400),
          404: apiErrorResponse(404),
        },
      }),
      apiValidator('param', AppParamsSchema),
      apiValidator('json', AppPatchSchema),
      async (context) =>
        context.json({
          data: await apps().update(
            readParam<{ appId: string }>(context).appId,
            readJson(context),
            actorOf(context),
          ),
        }),
    );

    for (const [verb, method, summary, operationId, description] of [
      [
        'suspend',
        'suspend',
        'Suspend an application',
        'identityHubSuspendApp',
        'Requires manage on identityHub.apps. Moves an active application to suspended. An illegal change answers 400 IDENTITY_HUB_INVALID_TRANSITION.',
      ],
      [
        'retire',
        'retire',
        'Retire an application',
        'identityHubRetireApp',
        'Requires manage on identityHub.apps. Moves an active or suspended application to retiring, and a retiring application to retired. An illegal change answers 400 IDENTITY_HUB_INVALID_TRANSITION.',
      ],
    ] as const) {
      router.post(
        `/identityHub/apps/:appId/${verb}`,
        appsManage,
        describeRoute({
          tags,
          summary,
          operationId,
          description,
          responses: {
            200: dataResponse(AppSchema),
            ...apiErrorResponses,
            400: apiErrorResponse(400),
            404: apiErrorResponse(404),
          },
        }),
        apiValidator('param', AppParamsSchema),
        async (context) =>
          context.json({
            data: await apps()[method](
              readParam<{ appId: string }>(context).appId,
              actorOf(context),
            ),
          }),
      );
    }

    router.get(
      '/identityHub/apps/:appId/deployments',
      appsRead,
      describeRoute({
        tags,
        summary: 'List application deployments',
        operationId: 'identityHubListDeployments',
        description: 'Requires read on identityHub.apps.',
        responses: {
          200: listResponse(DeploymentSchema, PageMetaSchema),
          ...apiErrorResponses,
        },
      }),
      apiValidator('param', AppParamsSchema),
      apiValidator('query', PageQuerySchema),
      async (context) => {
        const page = await deployments().list(
          readParam<{ appId: string }>(context).appId,
          readQuery(context),
        );
        return context.json({
          data: page.items,
          meta: { total: page.total, page: page.page, pageSize: page.pageSize },
        });
      },
    );

    router.post(
      '/identityHub/apps/:appId/deployments',
      appsManage,
      describeRoute({
        tags,
        summary: 'Create an application deployment',
        operationId: 'identityHubCreateDeployment',
        description:
          'Requires manage on identityHub.apps. One deployment is allowed for each environment of an application. environment is dev, test, staging, or prod. The deployment id defaults to `{appId}-{environment}`.',
        responses: {
          200: dataResponse(DeploymentSchema),
          ...apiErrorResponses,
          404: apiErrorResponse(404),
          409: apiErrorResponse(409),
        },
      }),
      apiValidator('param', AppParamsSchema),
      apiValidator('json', DeploymentBodySchema),
      async (context) => {
        const body = readJson<Omit<DeploymentInput, 'appId'>>(context);
        return context.json({
          data: await deployments().create(
            { ...body, appId: readParam<{ appId: string }>(context).appId },
            actorOf(context),
          ),
        });
      },
    );

    router.get(
      '/identityHub/deployments/:deploymentId',
      appsRead,
      describeRoute({
        tags,
        summary: 'Get an application deployment',
        operationId: 'identityHubGetDeployment',
        description: 'Requires read on identityHub.apps.',
        responses: {
          200: dataResponse(DeploymentSchema),
          ...apiErrorResponses,
          404: apiErrorResponse(404),
        },
      }),
      apiValidator('param', DeploymentParamsSchema),
      async (context) =>
        context.json({
          data: await deployments().get(
            readParam<{ deploymentId: string }>(context).deploymentId,
          ),
        }),
    );

    router.patch(
      '/identityHub/deployments/:deploymentId',
      appsManage,
      describeRoute({
        tags,
        summary: 'Update an application deployment',
        operationId: 'identityHubUpdateDeployment',
        description:
          'Requires manage on identityHub.apps. environment is dev, test, staging, or prod. A status change must follow the registry state machine. An illegal change answers 400 IDENTITY_HUB_INVALID_TRANSITION.',
        responses: {
          200: dataResponse(DeploymentSchema),
          ...apiErrorResponses,
          400: apiErrorResponse(400),
          404: apiErrorResponse(404),
          409: apiErrorResponse(409),
        },
      }),
      apiValidator('param', DeploymentParamsSchema),
      apiValidator('json', DeploymentPatchSchema),
      async (context) =>
        context.json({
          data: await deployments().update(
            readParam<{ deploymentId: string }>(context).deploymentId,
            readJson(context),
            actorOf(context),
          ),
        }),
    );

    for (const [verb, method, summary, operationId, description] of [
      [
        'suspend',
        'suspend',
        'Suspend a deployment',
        'identityHubSuspendDeployment',
        'Requires manage on identityHub.apps. Moves an active deployment to suspended. An illegal change answers 400 IDENTITY_HUB_INVALID_TRANSITION.',
      ],
      [
        'retire',
        'retire',
        'Retire a deployment',
        'identityHubRetireDeployment',
        'Requires manage on identityHub.apps. Moves an active or suspended deployment to retiring, and a retiring deployment to retired. An illegal change answers 400 IDENTITY_HUB_INVALID_TRANSITION. The deployment row is kept.',
      ],
    ] as const) {
      router.post(
        `/identityHub/deployments/:deploymentId/${verb}`,
        appsManage,
        describeRoute({
          tags,
          summary,
          operationId,
          description,
          responses: {
            200: dataResponse(DeploymentSchema),
            ...apiErrorResponses,
            400: apiErrorResponse(400),
            404: apiErrorResponse(404),
          },
        }),
        apiValidator('param', DeploymentParamsSchema),
        async (context) =>
          context.json({
            data: await deployments()[method](
              readParam<{ deploymentId: string }>(context).deploymentId,
              actorOf(context),
            ),
          }),
      );
    }

    router.post(
      '/identityHub/broker-accounts/:mappingId/disable',
      personsManage,
      describeRoute({
        tags,
        summary: 'Disable a broker account',
        operationId: 'identityHubDisableBrokerAccount',
        description:
          'Requires manage on identityHub.persons. Updates the mapping only after the broker disables the account. Does not change the person.',
        responses: {
          200: dataResponse(BrokerSubjectSchema),
          ...apiErrorResponses,
          400: apiErrorResponse(400),
          404: apiErrorResponse(404),
        },
      }),
      apiValidator('param', BrokerMappingParamsSchema),
      async (context) =>
        context.json({
          data: await broker().disableAccount(
            readParam<{ mappingId: string }>(context).mappingId,
            actorOf(context),
          ),
        }),
    );

    router.post(
      '/identityHub/broker-accounts/:mappingId/enable',
      personsManage,
      describeRoute({
        tags,
        summary: 'Enable a broker account',
        operationId: 'identityHubEnableBrokerAccount',
        description:
          'Requires manage on identityHub.persons. Updates the mapping only after the broker enables the account. Does not change the person.',
        responses: {
          200: dataResponse(BrokerSubjectSchema),
          ...apiErrorResponses,
          400: apiErrorResponse(400),
          404: apiErrorResponse(404),
        },
      }),
      apiValidator('param', BrokerMappingParamsSchema),
      async (context) =>
        context.json({
          data: await broker().enableAccount(
            readParam<{ mappingId: string }>(context).mappingId,
            actorOf(context),
          ),
        }),
    );

    router.post(
      '/identityHub/deployments/:deploymentId/register-client',
      appsManage,
      describeRoute({
        tags,
        summary: 'Register an OIDC client for a deployment',
        operationId: 'identityHubRegisterDeploymentClient',
        description:
          'Requires manage on identityHub.apps. Returns the client secret once. The deployment stores clientSecretRef in metadata and never the secret. The audit record has no secret.',
        responses: {
          200: dataResponse(RegisteredClientSchema),
          ...apiErrorResponses,
          400: apiErrorResponse(400),
          404: apiErrorResponse(404),
        },
      }),
      apiValidator('param', DeploymentParamsSchema),
      apiValidator('json', RegisterClientBodySchema),
      async (context) => {
        const body = readJson<{
          brokerId: string;
          redirectUris: readonly string[];
          postLogoutRedirectUris?: readonly string[];
        }>(context);
        return context.json({
          data: await broker().registerClient(
            {
              deploymentId: readParam<{ deploymentId: string }>(context)
                .deploymentId,
              brokerId: body.brokerId,
              redirectUris: body.redirectUris,
              postLogoutRedirectUris: body.postLogoutRedirectUris,
            },
            actorOf(context),
          ),
        });
      },
    );

    router.post(
      '/identityHub/deployments/:deploymentId/api-keys',
      appsManage,
      describeRoute({
        tags,
        summary: 'Rotate a deployment API key',
        operationId: 'identityHubRotateDeploymentApiKey',
        description:
          'Requires manage on identityHub.apps. Returns the plaintext key once. Only the SHA-256 hash is stored, and the plaintext is not written to the audit log.',
        responses: {
          200: dataResponse(DeploymentApiKeySchema),
          ...apiErrorResponses,
          404: apiErrorResponse(404),
        },
      }),
      apiValidator('param', DeploymentParamsSchema),
      async (context) =>
        context.json({
          data: await deployments().rotateApiKey(
            readParam<{ deploymentId: string }>(context).deploymentId,
            actorOf(context),
          ),
        }),
    );

    router.get(
      '/identityHub/deployments/:deploymentId/memberships',
      membershipsRead,
      describeRoute({
        tags,
        summary: 'List deployment memberships',
        operationId: 'identityHubListMemberships',
        description: 'Requires read on identityHub.memberships.',
        responses: {
          200: listResponse(MembershipSchema, PageMetaSchema),
          ...apiErrorResponses,
        },
      }),
      apiValidator('param', DeploymentParamsSchema),
      apiValidator('query', PageQuerySchema),
      async (context) => {
        const page = await memberships().list(
          readParam<{ deploymentId: string }>(context).deploymentId,
          readQuery(context),
        );
        return context.json({
          data: page.items,
          meta: { total: page.total, page: page.page, pageSize: page.pageSize },
        });
      },
    );

    router.post(
      '/identityHub/deployments/:deploymentId/memberships',
      membershipsManage,
      describeRoute({
        tags,
        summary: 'Grant a deployment membership',
        operationId: 'identityHubGrantMembership',
        description:
          'Requires manage on identityHub.memberships. A disabled person or an inactive deployment is rejected before a membership is written. Revoke of another deployment is unaffected.',
        responses: {
          200: dataResponse(MembershipSchema),
          ...apiErrorResponses,
          400: apiErrorResponse(
            400,
            'The person is disabled or archived (`IDENTITY_HUB_PERSON_NOT_ACTIVE`), or the deployment is not active (`IDENTITY_HUB_DEPLOYMENT_NOT_ACTIVE`).',
          ),
          404: apiErrorResponse(404),
        },
      }),
      apiValidator('param', DeploymentParamsSchema),
      apiValidator('json', GrantMembershipSchema),
      async (context) => {
        const body =
          readJson<Omit<GrantMembershipInput, 'deploymentId'>>(context);
        return context.json({
          data: await memberships().grant(
            {
              ...body,
              deploymentId: readParam<{ deploymentId: string }>(context)
                .deploymentId,
            },
            actorOf(context),
          ),
        });
      },
    );

    router.post(
      '/identityHub/deployments/:deploymentId/memberships/batch',
      membershipsManage,
      describeRoute({
        tags,
        summary: 'Grant deployment memberships in a batch',
        operationId: 'identityHubGrantMembershipBatch',
        description:
          'Requires manage on identityHub.memberships. Each person is granted independently. A failed person is reported in the results and does not roll back the others.',
        responses: {
          200: dataResponse(MembershipBatchResultSchema),
          ...apiErrorResponses,
          400: apiErrorResponse(400),
          404: apiErrorResponse(404),
        },
      }),
      apiValidator('param', DeploymentParamsSchema),
      apiValidator('json', BatchMembershipSchema),
      async (context) => {
        const body = readJson<{
          personIds: readonly string[];
          status?: 'invited' | 'active';
          source?: string;
          validFrom?: string | null;
          validTo?: string | null;
          reason?: string | null;
        }>(context);
        return context.json({
          data: {
            results: await memberships().grantMany(
              {
                ...body,
                deploymentId: readParam<{ deploymentId: string }>(context)
                  .deploymentId,
              },
              actorOf(context),
            ),
          },
        });
      },
    );

    router.post(
      '/identityHub/deployments/:deploymentId/memberships/:personId/pause',
      membershipsManage,
      describeRoute({
        tags,
        summary: 'Pause a deployment membership',
        operationId: 'identityHubPauseMembership',
        description:
          'Requires manage on identityHub.memberships. Sets the membership status to suspended.',
        responses: {
          200: dataResponse(MembershipSchema),
          ...apiErrorResponses,
          400: apiErrorResponse(400),
          404: apiErrorResponse(404),
        },
      }),
      apiValidator('param', MembershipParamsSchema),
      apiValidator('json', PauseMembershipSchema),
      async (context) => {
        const params = readParam<{
          deploymentId: string;
          personId: string;
        }>(context);
        const body = readJson<{ reason?: string | null }>(context);
        return context.json({
          data: await memberships().pause(
            { ...params, reason: body.reason },
            actorOf(context),
          ),
        });
      },
    );

    router.delete(
      '/identityHub/deployments/:deploymentId/memberships/:personId',
      membershipsManage,
      describeRoute({
        tags,
        summary: 'Revoke a deployment membership',
        operationId: 'identityHubRevokeMembership',
        description:
          'Requires manage on identityHub.memberships. Only the membership for this deployment is revoked.',
        responses: {
          200: dataResponse(MembershipSchema),
          ...apiErrorResponses,
          404: apiErrorResponse(404),
        },
      }),
      apiValidator('param', MembershipParamsSchema),
      async (context) => {
        return context.json({
          data: await memberships().revoke(
            readParam<{ deploymentId: string; personId: string }>(context),
            actorOf(context),
          ),
        });
      },
    );

    router.get(
      '/identityHub/organizations',
      organizationsRead,
      describeRoute({
        tags,
        summary: 'List organizations',
        operationId: 'identityHubListOrganizations',
        description: 'Requires read on identityHub.organizations.',
        responses: {
          200: listResponse(OrganizationSchema, PageMetaSchema),
          ...apiErrorResponses,
        },
      }),
      apiValidator('query', PageQuerySchema),
      async (context) => {
        const page = await organizations().listOrganizations(
          readQuery(context),
        );
        return context.json({
          data: page.items,
          meta: { total: page.total, page: page.page, pageSize: page.pageSize },
        });
      },
    );

    router.post(
      '/identityHub/organizations',
      organizationsManage,
      describeRoute({
        tags,
        summary: 'Create an organization',
        operationId: 'identityHubCreateOrganization',
        description:
          'Requires manage on identityHub.organizations. A parent that creates a cycle is rejected.',
        responses: {
          200: dataResponse(OrganizationSchema),
          ...apiErrorResponses,
          400: apiErrorResponse(400),
          404: apiErrorResponse(404),
        },
      }),
      apiValidator('json', OrganizationBodySchema),
      async (context) =>
        context.json({
          data: await organizations().createOrganization(
            readJson(context),
            actorOf(context),
          ),
        }),
    );

    router.get(
      '/identityHub/organizations/:organizationId',
      organizationsRead,
      describeRoute({
        tags,
        summary: 'Get an organization',
        operationId: 'identityHubGetOrganization',
        description: 'Requires read on identityHub.organizations.',
        responses: {
          200: dataResponse(OrganizationSchema),
          ...apiErrorResponses,
          404: apiErrorResponse(404),
        },
      }),
      apiValidator('param', OrganizationParamsSchema),
      async (context) =>
        context.json({
          data: await organizations().getOrganization(
            readParam<{ organizationId: string }>(context).organizationId,
          ),
        }),
    );

    router.patch(
      '/identityHub/organizations/:organizationId',
      organizationsManage,
      describeRoute({
        tags,
        summary: 'Update an organization',
        operationId: 'identityHubUpdateOrganization',
        description:
          'Requires manage on identityHub.organizations. Setting status to disabled leaves existing person organizationId values unchanged and rejects new assignments. A parent cycle is rejected.',
        responses: {
          200: dataResponse(OrganizationSchema),
          ...apiErrorResponses,
          400: apiErrorResponse(400),
          404: apiErrorResponse(404),
        },
      }),
      apiValidator('param', OrganizationParamsSchema),
      apiValidator('json', OrganizationPatchSchema),
      async (context) =>
        context.json({
          data: await organizations().updateOrganization(
            readParam<{ organizationId: string }>(context).organizationId,
            readJson(context),
            actorOf(context),
          ),
        }),
    );

    router.post(
      '/identityHub/organizations/:organizationId/archive',
      organizationsManage,
      describeRoute({
        tags,
        summary: 'Archive an organization',
        operationId: 'identityHubArchiveOrganization',
        description:
          'Requires manage on identityHub.organizations. Sets status to archived and does not delete the row. An archived organization cannot change status. An illegal change answers 400 IDENTITY_HUB_INVALID_TRANSITION.',
        responses: {
          200: dataResponse(OrganizationSchema),
          ...apiErrorResponses,
          400: apiErrorResponse(400),
          404: apiErrorResponse(404),
        },
      }),
      apiValidator('param', OrganizationParamsSchema),
      async (context) =>
        context.json({
          data: await organizations().archiveOrganization(
            readParam<{ organizationId: string }>(context).organizationId,
            actorOf(context),
          ),
        }),
    );

    router.get(
      '/identityHub/departments',
      organizationsRead,
      describeRoute({
        tags,
        summary: 'List departments',
        operationId: 'identityHubListDepartments',
        description:
          'Requires read on identityHub.organizations. Filter with organizationId.',
        responses: {
          200: listResponse(DepartmentSchema, PageMetaSchema),
          ...apiErrorResponses,
        },
      }),
      apiValidator('query', DepartmentListQuerySchema),
      async (context) => {
        const page = await organizations().listDepartments(readQuery(context));
        return context.json({
          data: page.items,
          meta: { total: page.total, page: page.page, pageSize: page.pageSize },
        });
      },
    );

    router.post(
      '/identityHub/departments',
      organizationsManage,
      describeRoute({
        tags,
        summary: 'Create a department',
        operationId: 'identityHubCreateDepartment',
        description:
          'Requires manage on identityHub.organizations. The parent must belong to the same organization and must not form a cycle.',
        responses: {
          200: dataResponse(DepartmentSchema),
          ...apiErrorResponses,
          400: apiErrorResponse(400),
          404: apiErrorResponse(404),
        },
      }),
      apiValidator('json', DepartmentBodySchema),
      async (context) =>
        context.json({
          data: await organizations().createDepartment(
            readJson(context),
            actorOf(context),
          ),
        }),
    );

    router.get(
      '/identityHub/departments/:departmentId',
      organizationsRead,
      describeRoute({
        tags,
        summary: 'Get a department',
        operationId: 'identityHubGetDepartment',
        description: 'Requires read on identityHub.organizations.',
        responses: {
          200: dataResponse(DepartmentSchema),
          ...apiErrorResponses,
          404: apiErrorResponse(404),
        },
      }),
      apiValidator('param', DepartmentParamsSchema),
      async (context) =>
        context.json({
          data: await organizations().getDepartment(
            readParam<{ departmentId: string }>(context).departmentId,
          ),
        }),
    );

    router.patch(
      '/identityHub/departments/:departmentId',
      organizationsManage,
      describeRoute({
        tags,
        summary: 'Update a department',
        operationId: 'identityHubUpdateDepartment',
        description:
          'Requires manage on identityHub.organizations. Setting status to disabled leaves existing person departmentId values unchanged and rejects new assignments.',
        responses: {
          200: dataResponse(DepartmentSchema),
          ...apiErrorResponses,
          400: apiErrorResponse(400),
          404: apiErrorResponse(404),
        },
      }),
      apiValidator('param', DepartmentParamsSchema),
      apiValidator('json', DepartmentPatchSchema),
      async (context) =>
        context.json({
          data: await organizations().updateDepartment(
            readParam<{ departmentId: string }>(context).departmentId,
            readJson(context),
            actorOf(context),
          ),
        }),
    );

    router.post(
      '/identityHub/departments/:departmentId/archive',
      organizationsManage,
      describeRoute({
        tags,
        summary: 'Archive a department',
        operationId: 'identityHubArchiveDepartment',
        description:
          'Requires manage on identityHub.organizations. Sets status to archived and does not delete the row. An archived department cannot change status. An illegal change answers 400 IDENTITY_HUB_INVALID_TRANSITION.',
        responses: {
          200: dataResponse(DepartmentSchema),
          ...apiErrorResponses,
          400: apiErrorResponse(400),
          404: apiErrorResponse(404),
        },
      }),
      apiValidator('param', DepartmentParamsSchema),
      async (context) =>
        context.json({
          data: await organizations().archiveDepartment(
            readParam<{ departmentId: string }>(context).departmentId,
            actorOf(context),
          ),
        }),
    );

    router.get(
      '/identityHub/audit-events',
      auditRead,
      describeRoute({
        tags,
        summary: 'List audit events',
        operationId: 'identityHubListAuditEvents',
        description:
          'Requires read on identityHub.audit. Secret-like keys are redacted.',
        responses: {
          200: listResponse(AuditEventSchema, PageMetaSchema),
          ...apiErrorResponses,
        },
      }),
      apiValidator('query', PageQuerySchema),
      async (context) => {
        const page = await audit().list(readQuery(context));
        return context.json({
          data: page.items,
          meta: { total: page.total, page: page.page, pageSize: page.pageSize },
        });
      },
    );

    router.get(
      '/identityHub/conflicts',
      conflictsRead,
      describeRoute({
        tags,
        summary: 'List identity conflicts',
        operationId: 'identityHubListConflicts',
        description: 'Requires read on identityHub.conflicts.',
        responses: {
          200: listResponse(ConflictSchema, PageMetaSchema),
          ...apiErrorResponses,
        },
      }),
      apiValidator('query', ConflictListQuerySchema),
      async (context) => {
        const page = await conflicts().list(readQuery(context));
        return context.json({
          data: page.items,
          meta: { total: page.total, page: page.page, pageSize: page.pageSize },
        });
      },
    );

    router.get(
      '/identityHub/conflicts/:conflictId',
      conflictsRead,
      describeRoute({
        tags,
        summary: 'Get an identity conflict',
        operationId: 'identityHubGetConflict',
        description: 'Requires read on identityHub.conflicts.',
        responses: {
          200: dataResponse(ConflictSchema),
          ...apiErrorResponses,
          404: apiErrorResponse(404),
        },
      }),
      apiValidator('param', ConflictParamsSchema),
      async (context) =>
        context.json({
          data: await conflicts().get(
            readParam<{ conflictId: string }>(context).conflictId,
          ),
        }),
    );

    router.post(
      '/identityHub/conflicts/:conflictId/resolve',
      conflictsManage,
      describeRoute({
        tags,
        summary: 'Resolve an identity conflict',
        operationId: 'identityHubResolveConflict',
        description: 'Requires manage on identityHub.conflicts.',
        responses: {
          200: dataResponse(ConflictSchema),
          ...apiErrorResponses,
          400: apiErrorResponse(400),
          404: apiErrorResponse(404),
        },
      }),
      apiValidator('param', ConflictParamsSchema),
      apiValidator('json', ResolveConflictSchema),
      async (context) =>
        context.json({
          data: await conflicts().resolve(
            readParam<{ conflictId: string }>(context).conflictId,
            readJson<{ status: 'resolved' | 'rejected' }>(context).status,
            actorOf(context),
          ),
        }),
    );

    router.post(
      '/identityHub/oidcTestSessions',
      providersManage,
      describeRoute({
        tags,
        summary: 'Start an OIDC test sign-in',
        operationId: 'identityHubStartOidcTest',
        description:
          'Requires manage on identityHub.providers. Returns an authorization URL for a provider, default casdoor. The URL does not include a client secret or a code verifier.',
        responses: {
          200: dataResponse(OidcStartResultSchema),
          ...apiErrorResponses,
          400: apiErrorResponse(400),
          404: apiErrorResponse(404),
        },
      }),
      apiValidator('json', StartOidcTestSchema),
      async (context) => {
        const body = readJson<{ providerId?: string }>(context);
        return context.json({
          data: await oidcFlow().start(
            body.providerId ?? 'casdoor',
            actorOf(context),
          ),
        });
      },
    );

    // Hidden: browser OIDC redirect. The provider calls this URL with GET, which consumes the sign-in.
    router.get(
      '/identityHub/callback/:providerId',
      providersManage,
      describeRoute({
        hide: true,
        tags,
        summary: 'Complete an OIDC test callback',
        operationId: 'identityHubCompleteOidcTest',
        description:
          'Requires manage on identityHub.providers. Browser redirect target. The response has fingerprints and a person id, never a token or a client secret.',
        responses: {
          200: dataResponse(OidcCallbackResultSchema),
          ...apiErrorResponses,
          400: apiErrorResponse(400),
        },
      }),
      apiValidator('param', OidcCallbackParamsSchema),
      apiValidator('query', OidcCallbackQuerySchema),
      async (context) => {
        const providerId = readParam<{ providerId: string }>(
          context,
        ).providerId;
        const query = readQuery<{ code: string; state: string }>(context);
        const result = await oidcFlow().callback(
          providerId,
          { code: query.code, state: query.state },
          actorOf(context),
        );
        return context.json({
          data: { ...result, repeatLogin: !result.firstLogin },
        });
      },
    );

    router.get(
      '/identityHub/oidcTestSessions/:transactionId',
      providersManage,
      describeRoute({
        tags,
        summary: 'Read an OIDC test sign-in result',
        operationId: 'identityHubGetOidcTestSession',
        description:
          'Requires manage on identityHub.providers. Returns the person id and fingerprints after the callback. It never returns a token or a client secret.',
        responses: {
          200: dataResponse(OidcTestSessionSchema),
          ...apiErrorResponses,
          404: apiErrorResponse(404),
        },
      }),
      apiValidator('param', OidcTestSessionParamsSchema),
      async (context) =>
        context.json({
          data: await oidcFlow().session(
            readParam<{ transactionId: string }>(context).transactionId,
          ),
        }),
    );

    root.route('/', router);
    return root;
  });

const routes: readonly AppApiRouteContribution<AppPluginApplication>[] = [
  apiRoutes,
];

export default routes;
