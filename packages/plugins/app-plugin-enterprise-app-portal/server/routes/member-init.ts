import type { AuthEnv } from '@nocobase/app-plugin-authentication/server';
import { randomUUID } from 'node:crypto';
import {
  apiErrorResponses,
  apiValidator,
  cliRoute,
  dataResponse,
  describeRoute,
} from '@nocobase/app-server/router';
import type { Context, MiddlewareHandler } from 'hono';
import type { Hono } from 'hono';
import { z } from 'zod';

import { portalError } from '../errors.js';
import type { EnterprisePortalServices } from '../services/composition.js';

const tags = ['EnterpriseAppPortal'];
const MEMBER_RESOURCES = 'enterpriseAppPortal.memberResources';

type PortalEnv = { Variables: AuthEnv['Variables'] };

const Intent = z.discriminatedUnion('mode', [
  z.strictObject({
    mode: z.literal('resourcesOnly'),
    casdoorUserId: z
      .string()
      .regex(/^[^/]+\/[^/]+$/u)
      .max(128),
  }),
  z.strictObject({
    mode: z.literal('grantAndInitialize'),
    casdoorUserId: z
      .string()
      .regex(/^[^/]+\/[^/]+$/u)
      .max(128),
    grant: z.strictObject({
      expertTemplateIds: z.array(z.string().min(1).max(128)).min(1).max(50),
      defaultExpertTemplateId: z.string().min(1).max(128).nullable().optional(),
      password: z.string().min(8).max(128).nullable().optional(),
      role: z.string().min(1).max(64).optional(),
      directory: z.boolean().optional(),
    }),
  }),
]);

const AppParam = z.strictObject({
  appCode: z.string().min(1).max(128),
});

export function registerMemberInitRoutes(
  router: Hono<PortalEnv>,
  options: {
    readonly services: () => EnterprisePortalServices;
    readonly permit: (item: string, action: string) => MiddlewareHandler;
    readonly identityOf: (context: Context) => { userId: string };
  },
): void {
  const preview = options.permit(MEMBER_RESOURCES, 'preview');
  const execute = options.permit(MEMBER_RESOURCES, 'execute');
  const read = options.permit('enterpriseAppPortal.agentGrants', 'read');

  router.post(
    '/agentGrants/applications/:appCode/initializations/preview',
    preview,
    describeRoute({
      tags,
      summary: 'Preview employee resource initialization',
      operationId: 'enterpriseAppPortalPreviewMemberInitialization',
      ...cliRoute(false),
      description:
        'Saves no remote objects. Requires memberResources.preview. Does not accept passwords.',
      responses: {
        200: dataResponse(z.object({ runId: z.string() })),
        ...apiErrorResponses,
      },
    }),
    apiValidator('param', AppParam),
    apiValidator('json', Intent),
    async (context) => {
      const body = context.req.valid('json');
      const data = await options.services().memberInit.preview({
        actorId: options.identityOf(context).userId,
        appCode: context.req.valid('param').appCode,
        casdoorUserId: body.casdoorUserId,
        mode: body.mode,
      });
      return context.json({ data });
    },
  );

  router.post(
    '/agentGrants/applications/:appCode/initializations',
    execute,
    describeRoute({
      tags,
      summary: 'Apply employee resource initialization',
      operationId: 'enterpriseAppPortalApplyMemberInitialization',
      ...cliRoute(false),
      description:
        'Requires memberResources.execute and Idempotency-Key. resourcesOnly does not write Octop.',
      responses: {
        202: dataResponse(z.object({ runId: z.string() })),
        ...apiErrorResponses,
      },
    }),
    apiValidator('param', AppParam),
    apiValidator('json', Intent),
    async (context) => {
      const idemKey = context.req.header('idempotency-key');
      if (!idemKey || !z.string().uuid().safeParse(idemKey).success) {
        throw portalError(
          'INVALID_ARGUMENT',
          'INVALID_INPUT',
          'Idempotency-Key must be a UUID.',
          undefined,
          400,
        );
      }
      const body = context.req.valid('json');
      const data = await options.services().memberInit.apply({
        actorId: options.identityOf(context).userId,
        appCode: context.req.valid('param').appCode,
        casdoorUserId: body.casdoorUserId,
        mode: body.mode,
        idemKey,
        grant: body.mode === 'grantAndInitialize' ? body.grant : undefined,
      });
      return context.json({ data }, 202);
    },
  );

  router.get(
    '/agentGrants/applications/:appCode/memberResources',
    read,
    describeRoute({
      tags,
      summary: 'List WeKnora and NEW-API registration for authorized employees',
      operationId: 'enterpriseAppPortalListMemberResources',
      ...cliRoute(false),
      description:
        'Requires agentGrants.read. Reads local initialization runs only. Does not call WeKnora or NEW-API.',
      responses: {
        200: dataResponse(z.object({}).passthrough()),
        ...apiErrorResponses,
      },
    }),
    apiValidator('param', AppParam),
    async (context) => {
      const data = await options
        .services()
        .memberInit.registrationSummary(context.req.valid('param').appCode);
      return context.json({ data });
    },
  );

  router.get(
    '/agentGrants/initializations/:runId',
    read,
    describeRoute({
      tags,
      summary: 'Read an initialization run',
      operationId: 'enterpriseAppPortalGetMemberInitialization',
      ...cliRoute(false),
      description: 'Requires agentGrants.read. Hidden from other actors.',
      responses: {
        200: dataResponse(z.object({ runId: z.string() })),
        ...apiErrorResponses,
      },
    }),
    apiValidator('param', z.strictObject({ runId: z.string().uuid() })),
    async (context) => {
      const data = await options
        .services()
        .memberInit.getRun(
          context.req.valid('param').runId,
          options.identityOf(context).userId,
        );
      return context.json({ data });
    },
  );

  router.post(
    '/agentGrants/applications/:appCode/syncMembers',
    execute,
    describeRoute({
      tags,
      summary: 'Sync authorized employees into the local ledger',
      operationId: 'enterpriseAppPortalSyncMembers',
      ...cliRoute(false),
      description:
        'Projects the current application grant. Does not create remote resources and does not schedule a full reconcile.',
      responses: {
        202: dataResponse(z.object({ runId: z.string() })),
        ...apiErrorResponses,
      },
    }),
    apiValidator('param', AppParam),
    apiValidator('json', z.strictObject({})),
    async (context) => {
      const syncCounts = await options
        .services()
        .memberInit.sync(context.req.valid('param').appCode);
      return context.json(
        {
          data: {
            runId: randomUUID(),
            kind: 'sync',
            status: 'SUCCEEDED',
            syncCounts,
          },
        },
        202,
      );
    },
  );

  router.post(
    '/agentGrants/initializations/:runId/reconcile',
    execute,
    describeRoute({
      tags,
      summary: 'Reconcile an initialization run',
      operationId: 'enterpriseAppPortalReconcileMemberInitialization',
      ...cliRoute(false),
      description:
        'Requires memberResources.execute. Returns the stored run and does not issue another remote create.',
      responses: {
        202: dataResponse(z.object({ runId: z.string() })),
        ...apiErrorResponses,
      },
    }),
    apiValidator('param', z.strictObject({ runId: z.string().uuid() })),
    apiValidator('json', z.strictObject({})),
    async (context) => {
      const data = await options
        .services()
        .memberInit.reconcile(
          context.req.valid('param').runId,
          options.identityOf(context).userId,
        );
      return context.json({ data }, 202);
    },
  );

  router.post(
    '/agentGrants/initializations/:runId/retry',
    execute,
    describeRoute({
      tags,
      summary: 'Retry recoverable initialization gaps',
      operationId: 'enterpriseAppPortalRetryMemberInitialization',
      ...cliRoute(false),
      description:
        'Requires memberResources.execute. Refuses to replay a step whose remote result is unknown.',
      responses: {
        202: dataResponse(z.object({ runId: z.string() })),
        ...apiErrorResponses,
      },
    }),
    apiValidator('param', z.strictObject({ runId: z.string().uuid() })),
    apiValidator('json', z.strictObject({ planId: z.string().uuid() })),
    async (context) => {
      const idemKey = context.req.header('idempotency-key');
      if (!idemKey || !z.string().uuid().safeParse(idemKey).success) {
        throw portalError(
          'INVALID_ARGUMENT',
          'INVALID_INPUT',
          'Idempotency-Key must be a UUID.',
          undefined,
          400,
        );
      }
      const data = await options.services().memberInit.retry({
        runId: context.req.valid('param').runId,
        actorId: options.identityOf(context).userId,
        appCode: '',
        idemKey,
        planId: context.req.valid('json').planId,
      });
      return context.json({ data }, 202);
    },
  );
}
