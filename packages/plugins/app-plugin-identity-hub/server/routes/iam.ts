import type { AppPluginApplication } from '@nocobase/app-server/plugins';
import {
  apiErrorResponse,
  apiErrorResponses,
  apiValidator,
  dataResponse,
  describeRoute,
  listResponse,
} from '@nocobase/app-server/router';
import type { Hono } from 'hono';
import { createMiddleware } from 'hono/factory';

import {
  SETTINGS_APPS,
  SETTINGS_ASSIGNMENTS,
  SETTINGS_MEMBERSHIPS,
  SETTINGS_POLICIES,
  SETTINGS_ROLES,
} from '../authorization.js';
import { hubError } from '../errors.js';
import type { ActorContext } from '../model.js';
import {
  PORTAL_ADMISSION_KEY_HEADER,
  requirePortalAdmissionKey,
} from '../portal-admission.js';
import type { PermissionManifestInput } from '../services/iam.js';
import {
  DEPLOYMENT_KEY_HEADER,
  requireDeploymentKey,
} from '../services/resolve.js';
import {
  appIdAliasServiceToken,
  deploymentServiceToken,
  identityIamServiceToken,
} from '../tokens.js';
import type { HubEnv } from './hub-env.js';
import {
  AppIdAliasSchema,
  AppIdMigrateBodySchema,
  AppIdMigratePreviewSchema,
  AppIdMigrateResultSchema,
  AppParamsSchema,
  AssignmentBodySchema,
  AssignmentListQuerySchema,
  AssignmentParamsSchema,
  AssignmentSchema,
  AuthorizedAppSchema,
  DeploymentParamsSchema,
  ManifestBodySchema,
  ManifestSchema,
  PageMetaSchema,
  PageQuerySchema,
  PersonParamsSchema,
  PolicyAckBodySchema,
  PolicyDeliverySchema,
  PolicyListQuerySchema,
  PolicyPublishBodySchema,
  PolicyPublishResultSchema,
  PolicySchema,
  PolicySyncSchema,
  PortalAuthorizedAppsBodySchema,
  RoleBodySchema,
  RoleParamsSchema,
  RolePatchSchema,
  RoleSchema,
} from './schemas.js';

const tags = ['IdentityHub'];
const denied = {
  read: 'IDENTITY_HUB_ACCESS_REQUIRED',
  manage: 'IDENTITY_HUB_MANAGE_REQUIRED',
} as const;

type HubContainer = AppPluginApplication['container'];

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

/**
 * Deployment-key IAM routes. Registered before session middleware so a Hub
 * administrator session cannot stand in for a business-app deployment key.
 */
export function registerIamDeploymentKeyRoutes(
  router: Hono<HubEnv>,
  container: HubContainer,
): void {
  const iam = () => container.resolve(identityIamServiceToken);
  const deployments = () => container.resolve(deploymentServiceToken);

  const requireKey = createMiddleware<HubEnv>(async (context, next) => {
    const deployment = await requireDeploymentKey(
      deployments(),
      context.req.header(DEPLOYMENT_KEY_HEADER),
    );
    context.set('hubDeployment', deployment);
    await next();
  });

  router.get(
    '/identityHub/deployments/:deploymentId/sync',
    requireKey,
    describeRoute({
      tags,
      summary: 'Read the latest policy projection for a deployment',
      operationId: 'identityHubSyncPolicy',
      description:
        'No session is created. Authenticate with the x-identity-hub-deployment-key header. The key must belong to the requested deployment. This is a pull API; Identity Hub does not push policy.',
      security: [],
      responses: {
        200: dataResponse(PolicySyncSchema),
        401: apiErrorResponse(401),
        404: apiErrorResponse(404),
        500: apiErrorResponse(500),
      },
    }),
    apiValidator('param', DeploymentParamsSchema),
    async (context) => {
      const deployment = context.get('hubDeployment');
      const deploymentId = readParam<{ deploymentId: string }>(
        context,
      ).deploymentId;
      if (!deployment || deployment.deploymentId !== deploymentId) {
        throw hubError(
          'PERMISSION_DENIED',
          'IDENTITY_HUB_DEPLOYMENT_MISMATCH',
          'The deployment key does not match the requested deployment.',
        );
      }
      return context.json({ data: await iam().syncStatus(deploymentId) });
    },
  );

  router.post(
    '/identityHub/projections/ack',
    requireKey,
    describeRoute({
      tags,
      summary: 'Acknowledge a policy projection',
      operationId: 'identityHubAckPolicy',
      description:
        'No session is created. Authenticate with the x-identity-hub-deployment-key header. The key must belong to the acknowledged deployment. A digest mismatch refuses the acknowledgement.',
      security: [],
      responses: {
        200: dataResponse(PolicyDeliverySchema),
        400: apiErrorResponse(400),
        401: apiErrorResponse(401),
        404: apiErrorResponse(404),
      },
    }),
    apiValidator('json', PolicyAckBodySchema),
    async (context) => {
      const deployment = context.get('hubDeployment');
      const body = readJson<{
        deploymentId: string;
        policyRevision: number;
        policyDigest: string;
        status: 'acknowledged' | 'failed';
        error?: string | null;
      }>(context);
      if (!deployment || deployment.deploymentId !== body.deploymentId) {
        throw hubError(
          'PERMISSION_DENIED',
          'IDENTITY_HUB_DEPLOYMENT_MISMATCH',
          'The deployment key does not match the acknowledged deployment.',
        );
      }
      return context.json({ data: await iam().acknowledge(body) });
    },
  );

  router.post(
    '/identityHub/portal/authorizedApps',
    describeRoute({
      tags,
      summary: 'List Hub Memberships for Portal admission',
      operationId: 'identityHubPortalAuthorizedApps',
      description:
        'No session is created. Authenticate with the x-identity-hub-portal-admission-key header. Returns active Memberships only. Membership is not a role assignment and does not grant business write permission.',
      security: [],
      responses: {
        200: dataResponse(AuthorizedAppSchema.array()),
        401: apiErrorResponse(401),
        404: apiErrorResponse(404),
        503: apiErrorResponse(503),
      },
    }),
    apiValidator('json', PortalAuthorizedAppsBodySchema),
    async (context) => {
      requirePortalAdmissionKey(
        context.req.header(PORTAL_ADMISSION_KEY_HEADER),
      );
      const body = readJson<{ personId: string }>(context);
      return context.json({ data: await iam().authorizedApps(body.personId) });
    },
  );
}

/** Session IAM administration routes. */
export function registerIamSessionRoutes(
  router: Hono<HubEnv>,
  container: HubContainer,
): void {
  const iam = () => container.resolve(identityIamServiceToken);
  const aliases = () => container.resolve(appIdAliasServiceToken);
  const rolesRead = requireSettings(SETTINGS_ROLES, 'read');
  const rolesManage = requireSettings(SETTINGS_ROLES, 'manage');
  const assignmentsRead = requireSettings(SETTINGS_ASSIGNMENTS, 'read');
  const assignmentsManage = requireSettings(SETTINGS_ASSIGNMENTS, 'manage');
  const policiesRead = requireSettings(SETTINGS_POLICIES, 'read');
  const policiesManage = requireSettings(SETTINGS_POLICIES, 'manage');
  const appsRead = requireSettings(SETTINGS_APPS, 'read');
  const appsManage = requireSettings(SETTINGS_APPS, 'manage');
  const membershipsRead = requireSettings(SETTINGS_MEMBERSHIPS, 'read');

  router.get(
    '/identityHub/apps/:appId/manifest',
    rolesRead,
    describeRoute({
      tags,
      summary: 'Read the active permission manifest',
      operationId: 'identityHubGetManifest',
      description:
        'Requires read on identityHub.roles. Historical App IDs resolve as read aliases.',
      responses: {
        200: dataResponse(ManifestSchema),
        ...apiErrorResponses,
        404: apiErrorResponse(404),
      },
    }),
    apiValidator('param', AppParamsSchema),
    async (context) =>
      context.json({
        data: await iam().getManifest(
          readParam<{ appId: string }>(context).appId,
        ),
      }),
  );

  router.post(
    '/identityHub/apps/:appId/manifest',
    rolesManage,
    describeRoute({
      tags,
      summary: 'Register or supersede a permission manifest',
      operationId: 'identityHubRegisterManifest',
      description:
        'Requires manage on identityHub.roles. Write requests must use the canonical App ID. The same version and digest is idempotent.',
      responses: {
        200: dataResponse(ManifestSchema),
        ...apiErrorResponses,
        400: apiErrorResponse(400),
        409: apiErrorResponse(409),
      },
    }),
    apiValidator('param', AppParamsSchema),
    apiValidator('json', ManifestBodySchema),
    async (context) => {
      const appId = readParam<{ appId: string }>(context).appId;
      const body = readJson<Omit<PermissionManifestInput, 'appId'>>(context);
      return context.json({
        data: await iam().registerManifest(
          { ...body, appId },
          actorOf(context),
        ),
      });
    },
  );

  router.get(
    '/identityHub/apps/:appId/roles',
    rolesRead,
    describeRoute({
      tags,
      summary: 'List application roles',
      operationId: 'identityHubListRoles',
      description: 'Requires read on identityHub.roles.',
      responses: {
        200: listResponse(RoleSchema, PageMetaSchema),
        ...apiErrorResponses,
      },
    }),
    apiValidator('param', AppParamsSchema),
    apiValidator('query', PageQuerySchema),
    async (context) => {
      const appId = readParam<{ appId: string }>(context).appId;
      const query = readQuery<{ page?: number; pageSize?: number }>(context);
      const page = await iam().listRoles(appId, query);
      return context.json({
        data: page.items,
        meta: {
          page: page.page,
          pageSize: page.pageSize,
          total: page.total,
        },
      });
    },
  );

  router.post(
    '/identityHub/apps/:appId/roles',
    rolesManage,
    describeRoute({
      tags,
      summary: 'Create an application role',
      operationId: 'identityHubCreateRole',
      description:
        'Requires manage on identityHub.roles. Role keys root and unrestricted are refused. A role needs at least one permission from the active manifest.',
      responses: {
        200: dataResponse(RoleSchema),
        ...apiErrorResponses,
        400: apiErrorResponse(400),
        409: apiErrorResponse(409),
      },
    }),
    apiValidator('param', AppParamsSchema),
    apiValidator('json', RoleBodySchema),
    async (context) =>
      context.json({
        data: await iam().createRole(
          readParam<{ appId: string }>(context).appId,
          readJson(context),
          actorOf(context),
        ),
      }),
  );

  router.patch(
    '/identityHub/apps/:appId/roles/:roleKey',
    rolesManage,
    describeRoute({
      tags,
      summary: 'Update an application role',
      operationId: 'identityHubUpdateRole',
      description: 'Requires manage on identityHub.roles.',
      responses: {
        200: dataResponse(RoleSchema),
        ...apiErrorResponses,
        400: apiErrorResponse(400),
        404: apiErrorResponse(404),
      },
    }),
    apiValidator('param', RoleParamsSchema),
    apiValidator('json', RolePatchSchema),
    async (context) => {
      const params = readParam<{ appId: string; roleKey: string }>(context);
      return context.json({
        data: await iam().updateRole(
          params.appId,
          params.roleKey,
          readJson(context),
          actorOf(context),
        ),
      });
    },
  );

  router.get(
    '/identityHub/apps/:appId/assignments',
    assignmentsRead,
    describeRoute({
      tags,
      summary: 'List role assignments',
      operationId: 'identityHubListAssignments',
      description:
        'Requires read on identityHub.assignments. Memberships are a different resource and are not listed here.',
      responses: {
        200: listResponse(AssignmentSchema, PageMetaSchema),
        ...apiErrorResponses,
      },
    }),
    apiValidator('param', AppParamsSchema),
    apiValidator('query', AssignmentListQuerySchema),
    async (context) => {
      const appId = readParam<{ appId: string }>(context).appId;
      const page = await iam().listAssignments(appId, readQuery(context));
      return context.json({
        data: page.items,
        meta: {
          page: page.page,
          pageSize: page.pageSize,
          total: page.total,
        },
      });
    },
  );

  router.post(
    '/identityHub/apps/:appId/assignments',
    assignmentsManage,
    describeRoute({
      tags,
      summary: 'Assign a role to a person or department',
      operationId: 'identityHubAssignRole',
      description:
        'Requires manage on identityHub.assignments. An assignment is not a Membership. Repeating an active assignment is idempotent.',
      responses: {
        200: dataResponse(AssignmentSchema),
        ...apiErrorResponses,
        400: apiErrorResponse(400),
        404: apiErrorResponse(404),
      },
    }),
    apiValidator('param', AppParamsSchema),
    apiValidator('json', AssignmentBodySchema),
    async (context) =>
      context.json({
        data: await iam().assign(
          readParam<{ appId: string }>(context).appId,
          readJson(context),
          actorOf(context),
        ),
      }),
  );

  router.delete(
    '/identityHub/apps/:appId/assignments/:assignmentId',
    assignmentsManage,
    describeRoute({
      tags,
      summary: 'Revoke a role assignment',
      operationId: 'identityHubRevokeAssignment',
      description:
        'Requires manage on identityHub.assignments. The row is kept as revoked. This does not revoke a Membership.',
      responses: {
        200: dataResponse(AssignmentSchema),
        ...apiErrorResponses,
        404: apiErrorResponse(404),
      },
    }),
    apiValidator('param', AssignmentParamsSchema),
    async (context) => {
      const params = readParam<{ appId: string; assignmentId: string }>(
        context,
      );
      return context.json({
        data: await iam().revokeAssignment(
          params.appId,
          params.assignmentId,
          actorOf(context),
        ),
      });
    },
  );

  router.post(
    '/identityHub/apps/:appId/policies/publish',
    policiesManage,
    describeRoute({
      tags,
      summary: 'Publish a policy revision',
      operationId: 'identityHubPublishPolicy',
      description:
        'Requires manage on identityHub.policies. Creates a pending delivery per deployment. Delivery is at least once; already-issued tokens are not revoked.',
      responses: {
        200: dataResponse(PolicyPublishResultSchema),
        ...apiErrorResponses,
        400: apiErrorResponse(400),
      },
    }),
    apiValidator('param', AppParamsSchema),
    apiValidator('json', PolicyPublishBodySchema),
    async (context) =>
      context.json({
        data: await iam().publishPolicy(
          readParam<{ appId: string }>(context).appId,
          readJson(context),
          actorOf(context),
        ),
      }),
  );

  router.get(
    '/identityHub/apps/:appId/policies',
    policiesRead,
    describeRoute({
      tags,
      summary: 'List published policy revisions',
      operationId: 'identityHubListPolicies',
      description: 'Requires read on identityHub.policies.',
      responses: {
        200: listResponse(PolicySchema, PageMetaSchema),
        ...apiErrorResponses,
      },
    }),
    apiValidator('param', AppParamsSchema),
    apiValidator('query', PolicyListQuerySchema),
    async (context) => {
      const appId = readParam<{ appId: string }>(context).appId;
      const page = await iam().listPolicies(appId, readQuery(context));
      return context.json({
        data: page.items,
        meta: {
          page: page.page,
          pageSize: page.pageSize,
          total: page.total,
        },
      });
    },
  );

  router.post(
    '/identityHub/deployments/:deploymentId/reconcile',
    policiesManage,
    describeRoute({
      tags,
      summary: 'Re-publish the current policy for one deployment',
      operationId: 'identityHubReconcilePolicy',
      description:
        'Requires manage on identityHub.policies. Creates a new policy revision for the named deployment so a lagging app can pull again.',
      responses: {
        200: dataResponse(PolicyPublishResultSchema),
        ...apiErrorResponses,
        400: apiErrorResponse(400),
        404: apiErrorResponse(404),
      },
    }),
    apiValidator('param', DeploymentParamsSchema),
    async (context) => {
      const deploymentId = readParam<{ deploymentId: string }>(
        context,
      ).deploymentId;
      const latest = await iam().latestPolicy(deploymentId);
      if (!latest) {
        throw hubError(
          'NOT_FOUND',
          'IDENTITY_HUB_POLICY_NOT_FOUND',
          'No policy has been published for this deployment.',
        );
      }
      return context.json({
        data: await iam().publishPolicy(
          latest.appId,
          { deploymentId, reason: 'reconcile' },
          actorOf(context),
        ),
      });
    },
  );

  router.get(
    '/identityHub/persons/:personId/authorizedApps',
    membershipsRead,
    describeRoute({
      tags,
      summary: 'List apps a person may enter',
      operationId: 'identityHubAuthorizedApps',
      description:
        'Requires read on identityHub.memberships. Returns active Memberships only. Role assignments are not included.',
      responses: {
        200: dataResponse(AuthorizedAppSchema.array()),
        ...apiErrorResponses,
        404: apiErrorResponse(404),
      },
    }),
    apiValidator('param', PersonParamsSchema),
    async (context) =>
      context.json({
        data: await iam().authorizedApps(
          readParam<{ personId: string }>(context).personId,
        ),
      }),
  );

  router.get(
    '/identityHub/appIdAliases',
    appsRead,
    describeRoute({
      tags,
      summary: 'List historical App ID aliases',
      operationId: 'identityHubListAppIdAliases',
      description:
        'Requires read on identityHub.apps. Aliases are read-only history. Writes must use the canonical App ID.',
      responses: {
        200: dataResponse(AppIdAliasSchema.array()),
        ...apiErrorResponses,
      },
    }),
    async (context) => context.json({ data: await aliases().list() }),
  );

  router.get(
    '/identityHub/appIdAliases/preview',
    appsRead,
    describeRoute({
      tags,
      summary: 'Preview the Identity Hub App ID rename',
      operationId: 'identityHubPreviewAppIdMigrate',
      description:
        'Requires read on identityHub.apps. Reports whether the legacy id can be renamed, is already canonical, or conflicts with a second App.',
      responses: {
        200: dataResponse(AppIdMigratePreviewSchema),
        ...apiErrorResponses,
      },
    }),
    async (context) => context.json({ data: await aliases().preview() }),
  );

  router.post(
    '/identityHub/appIdAliases/migrate',
    appsManage,
    describeRoute({
      tags,
      summary: 'Rename the legacy Identity Hub App ID',
      operationId: 'identityHubMigrateAppId',
      description:
        'Requires manage on identityHub.apps. Idempotent when the canonical id already exists alone. Refuses when both ids exist. dryRun does not write.',
      responses: {
        200: dataResponse(AppIdMigrateResultSchema),
        ...apiErrorResponses,
        400: apiErrorResponse(400),
        409: apiErrorResponse(409),
      },
    }),
    apiValidator('json', AppIdMigrateBodySchema),
    async (context) => {
      const body = readJson<{ dryRun?: boolean }>(context);
      return context.json({
        data: await aliases().migrate(actorOf(context), {
          dryRun: body.dryRun === true,
        }),
      });
    },
  );
}
