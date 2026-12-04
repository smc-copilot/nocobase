import type { AuthEnv } from '@nocobase/app-plugin-authentication/server';
import {
  apiErrorResponse,
  apiErrorResponses,
  apiValidator,
  cliRoute,
  dataResponse,
  describeRoute,
  listResponse,
} from '@nocobase/app-server/router';
import type { Context, MiddlewareHandler } from 'hono';
import type { Hono } from 'hono';

import { SETTINGS_WEKNORA } from '../config.js';
import type { EnterprisePortalServices } from '../services/composition.js';
import {
  AppCodeParam,
  InstanceIdParam,
  WeKnoraApplicationSchema,
  WeKnoraCapabilitiesQuery,
  WeKnoraCapabilitiesSchema,
  WeKnoraCapabilityReportSchema,
  WeKnoraConfirmIdentityInput,
  WeKnoraDisableManagementInput,
  WeKnoraDisableManagementSchema,
  WeKnoraInstanceConfigInput,
  WeKnoraInstanceConfigSchema,
  WeKnoraTestConnectionInput,
} from './schemas.js';

const tags = ['EnterpriseAppPortal'];

type PortalEnv = { Variables: AuthEnv['Variables'] };

export interface WeKnoraRouteOptions {
  readonly services: () => EnterprisePortalServices;
  readonly permit: (item: string, action: string) => MiddlewareHandler;
  readonly identityOf: (context: Context<PortalEnv>) => { userId: string };
}

export function registerWeKnoraRoutes(
  router: Hono<PortalEnv>,
  options: WeKnoraRouteOptions,
): void {
  const { services, permit } = options;
  const view = permit(SETTINGS_WEKNORA, 'view');
  const connectionConfig = permit(SETTINGS_WEKNORA, 'connectionConfig');

  router.get(
    '/weknora/applications',
    view,
    describeRoute({
      tags,
      summary: 'List catalog WeKnora applications and management state',
      operationId: 'enterpriseAppPortalListWeKnoraApplications',
      ...cliRoute(false),
      description: `Requires \`${SETTINGS_WEKNORA}\` view. Adopts existing \`appType=weknora\` catalog records and keeps drifted managed instances visible. Secrets are never returned.`,
      responses: {
        200: listResponse(WeKnoraApplicationSchema),
        ...apiErrorResponses,
      },
    }),
    async (context) => {
      const data = await services().weknora.listApplications();
      return context.json({ data, meta: { total: data.length } });
    },
  );

  router.get(
    '/weknora/applications/:appCode/instanceConfig',
    view,
    describeRoute({
      tags,
      summary: 'Read redacted WeKnora instance configuration',
      operationId: 'enterpriseAppPortalGetWeKnoraInstanceConfig',
      ...cliRoute(false),
      description: `Requires \`${SETTINGS_WEKNORA}\` view. Returns approved credential reference names, never secret values.`,
      responses: {
        200: dataResponse(WeKnoraInstanceConfigSchema),
        ...apiErrorResponses,
      },
    }),
    apiValidator('param', AppCodeParam),
    async (context) => {
      return context.json({
        data: await services().weknora.getInstanceConfig(
          context.req.valid('param').appCode,
        ),
      });
    },
  );

  router.put(
    '/weknora/applications/:appCode/instanceConfig',
    connectionConfig,
    describeRoute({
      tags,
      summary: 'Save WeKnora management connection references and switch',
      operationId: 'enterpriseAppPortalUpdateWeKnoraInstanceConfig',
      ...cliRoute(false),
      description: `Requires \`${SETTINGS_WEKNORA}\` connectionConfig. Omitted fields keep current values on update. Ordinary save cannot confirm identity drift. Duplicate normalized URLs or deployment keys are rejected.`,
      responses: {
        200: dataResponse(WeKnoraInstanceConfigSchema),
        ...apiErrorResponses,
        400: apiErrorResponse(
          400,
          'The application is not WeKnora, the URL is not allowlisted, a credential reference is not approved, or confirmSameDeployment was submitted (`APP_TYPE_NOT_SUPPORTED`, `WEKNORA_API_URL_NOT_ALLOWED`, `WEKNORA_CREDENTIAL_REF_NOT_ALLOWED`, `WEKNORA_CONFIRM_IDENTITY_REQUIRED`).',
        ),
        409: apiErrorResponse(
          409,
          'The same normalized URL or deployment key is already adopted, or the revision is stale (`WEKNORA_INSTANCE_ALREADY_ADOPTED`, `STALE_PREVIEW`).',
        ),
      },
    }),
    apiValidator('param', AppCodeParam),
    apiValidator('json', WeKnoraInstanceConfigInput),
    async (context) => {
      const record = await services().weknora.saveInstanceConfig(
        context.req.valid('param').appCode,
        context.req.valid('json'),
        options.identityOf(context).userId,
      );
      return context.json({ data: record });
    },
  );

  router.post(
    '/weknora/applications/:appCode/testConnection',
    connectionConfig,
    describeRoute({
      tags,
      summary:
        'Run WeKnora capability checks without creating business resources',
      operationId: 'enterpriseAppPortalTestWeKnoraConnection',
      ...cliRoute(false),
      description: `Requires \`${SETTINGS_WEKNORA}\` connectionConfig. Checks the saved configuration. Login creates a native auth session; the check does not create or modify business resources. Credentials stay on the server.`,
      responses: {
        200: dataResponse(WeKnoraCapabilityReportSchema),
        ...apiErrorResponses,
        400: apiErrorResponse(
          400,
          'The management URL is forbidden (`WEKNORA_API_URL_NOT_ALLOWED`).',
        ),
        409: apiErrorResponse(
          409,
          'The submitted revision does not match the saved configuration (`STALE_PREVIEW`).',
        ),
        503: apiErrorResponse(
          503,
          'WeKnora did not answer (`WEKNORA_INSTANCE_UNAVAILABLE`, `WEKNORA_API_TIMEOUT`).',
        ),
      },
    }),
    apiValidator('param', AppCodeParam),
    async (context) => {
      const raw: unknown = await context.req.json().catch(() => ({}));
      const input = WeKnoraTestConnectionInput.parse(raw ?? {});
      return context.json({
        data: await services().weknora.testConnection(
          context.req.valid('param').appCode,
          input.revision,
        ),
      });
    },
  );

  router.get(
    '/weknora/applications/:appCode/capabilities',
    view,
    describeRoute({
      tags,
      summary: 'Read the latest WeKnora capability snapshot',
      operationId: 'enterpriseAppPortalGetWeKnoraCapabilities',
      ...cliRoute(false),
      description: `Requires \`${SETTINGS_WEKNORA}\` view. Returns currentness and full redacted evidence. Unknown RBAC is not treated as isolation already in effect. No overall healthy flag is returned.`,
      responses: {
        200: dataResponse(WeKnoraCapabilitiesSchema),
        ...apiErrorResponses,
      },
    }),
    apiValidator('param', AppCodeParam),
    apiValidator('query', WeKnoraCapabilitiesQuery),
    async (context) => {
      return context.json({
        data: await services().weknora.getCapabilities(
          context.req.valid('param').appCode,
          context.req.valid('query').checkId,
        ),
      });
    },
  );

  router.post(
    '/weknora/instances/:instanceId/confirmIdentity',
    connectionConfig,
    describeRoute({
      tags,
      summary:
        'Confirm that a drifted WeKnora instance is the same logical deployment',
      operationId: 'enterpriseAppPortalConfirmWeKnoraIdentity',
      ...cliRoute(false),
      description: `Requires \`${SETTINGS_WEKNORA}\` connectionConfig. Local confirmation only. Does not enable management writes, write Casdoor data, or create remote business resources.`,
      responses: {
        200: dataResponse(WeKnoraInstanceConfigSchema),
        ...apiErrorResponses,
        400: apiErrorResponse(
          400,
          'The catalog is no longer WeKnora or the confirmation evidence is invalid.',
        ),
        409: apiErrorResponse(
          409,
          'The identity object or revision changed (`WEKNORA_IDENTITY_CHANGED`, `STALE_PREVIEW`).',
        ),
      },
    }),
    apiValidator('param', InstanceIdParam),
    apiValidator('json', WeKnoraConfirmIdentityInput),
    async (context) => {
      return context.json({
        data: await services().weknora.confirmIdentity(
          context.req.valid('param').instanceId,
          context.req.valid('json'),
          options.identityOf(context).userId,
        ),
      });
    },
  );

  router.post(
    '/weknora/instances/:instanceId/disableManagement',
    connectionConfig,
    describeRoute({
      tags,
      summary: 'Disable WeKnora management writes locally',
      operationId: 'enterpriseAppPortalDisableWeKnoraManagement',
      ...cliRoute(false),
      description: `Requires \`${SETTINGS_WEKNORA}\` connectionConfig. Sets managementEnabled=false without DNS, remote calls, or secret resolution. Does not roll back or delete remote resources.`,
      responses: {
        200: dataResponse(WeKnoraDisableManagementSchema),
        ...apiErrorResponses,
        409: apiErrorResponse(409, 'The revision is stale (`STALE_PREVIEW`).'),
      },
    }),
    apiValidator('param', InstanceIdParam),
    apiValidator('json', WeKnoraDisableManagementInput),
    async (context) => {
      return context.json({
        data: await services().weknora.disableManagement(
          context.req.valid('param').instanceId,
          context.req.valid('json'),
          options.identityOf(context).userId,
        ),
      });
    },
  );
}
