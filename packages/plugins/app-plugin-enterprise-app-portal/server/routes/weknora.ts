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
  WeKnoraApplicationSchema,
  WeKnoraCapabilitiesSchema,
  WeKnoraCapabilityReportSchema,
  WeKnoraInstanceConfigInput,
  WeKnoraInstanceConfigSchema,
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
      description: `Requires \`${SETTINGS_WEKNORA}\` view. Adopts existing \`appType=weknora\` catalog records and does not copy a second catalog. Secrets are never returned.`,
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
      description: `Requires \`${SETTINGS_WEKNORA}\` connectionConfig. Stores approved credential reference names, never secret values. Duplicate normalized URLs or deployment keys are rejected. Catalog appType, Casdoor mapping, or deployment identity drift freezes writes.`,
      responses: {
        200: dataResponse(WeKnoraInstanceConfigSchema),
        ...apiErrorResponses,
        400: apiErrorResponse(
          400,
          'The application is not WeKnora, the URL is not allowlisted, or a credential reference is not approved (`APP_TYPE_NOT_SUPPORTED`, `WEKNORA_API_URL_NOT_ALLOWED`, `WEKNORA_CREDENTIAL_REF_NOT_ALLOWED`).',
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
      summary: 'Run side-effect-free WeKnora capability checks',
      operationId: 'enterpriseAppPortalTestWeKnoraConnection',
      ...cliRoute(false),
      description: `Requires \`${SETTINGS_WEKNORA}\` connectionConfig. Returns per-category checks and never a single overall healthy flag. Does not create users, spaces, models, or shares. Credentials stay on the server.`,
      responses: {
        200: dataResponse(WeKnoraCapabilityReportSchema),
        ...apiErrorResponses,
        400: apiErrorResponse(
          400,
          'The management URL is forbidden (`WEKNORA_API_URL_NOT_ALLOWED`).',
        ),
        503: apiErrorResponse(
          503,
          'WeKnora did not answer (`WEKNORA_INSTANCE_UNAVAILABLE`, `WEKNORA_API_TIMEOUT`, `WEKNORA_CREDENTIAL_UNAVAILABLE`).',
        ),
      },
    }),
    apiValidator('param', AppCodeParam),
    async (context) => {
      return context.json({
        data: await services().weknora.testConnection(
          context.req.valid('param').appCode,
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
      description: `Requires \`${SETTINGS_WEKNORA}\` view. Unknown RBAC is not treated as isolation already in effect. No overall healthy flag is returned.`,
      responses: {
        200: dataResponse(WeKnoraCapabilitiesSchema),
        ...apiErrorResponses,
      },
    }),
    apiValidator('param', AppCodeParam),
    async (context) => {
      return context.json({
        data: await services().weknora.getCapabilities(
          context.req.valid('param').appCode,
        ),
      });
    },
  );
}
