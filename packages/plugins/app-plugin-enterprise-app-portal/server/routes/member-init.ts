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
import { locatorOf } from '../services/member-initialization/identity.js';
import { MEMBER_RESOURCE_ROUTES } from '../services/member-initialization/resource-view.js';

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

const UserParam = z.strictObject({
  owner: z
    .string()
    .min(1)
    .max(64)
    .regex(/^[^/]+$/u),
  name: z
    .string()
    .min(1)
    .max(64)
    .regex(/^[^/]+$/u),
});

const DisplayModels = z.array(
  z.object({
    id: z.string(),
    name: z.string(),
    isDefault: z.boolean().optional(),
  }),
);

const StatusBody = z.strictObject({
  active: z.boolean(),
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

  router.get(
    MEMBER_RESOURCE_ROUTES[0],
    preview,
    describeRoute({
      tags,
      summary: 'List WeKnora and NEW-API registration by employee',
      operationId: 'enterpriseAppPortalListUserResources',
      ...cliRoute(false),
      description:
        'Requires memberResources.preview. Reads local member bindings. Does not call WeKnora or NEW-API and does not take an Octop application code.',
      responses: {
        200: dataResponse(z.object({}).passthrough()),
        ...apiErrorResponses,
      },
    }),
    async (context) => {
      const data = await options.services().memberInit.listUserResourceFlags();
      const gateway = options.services().weknoraGateway;
      const summaries = await gateway.listSummaries();
      const merged: Record<string, unknown> = { ...data };
      for (const [locator, summary] of Object.entries(summaries)) {
        const current =
          merged[locator] && typeof merged[locator] === 'object'
            ? (merged[locator] as Record<string, unknown>)
            : { weknora: 'unregistered', newApi: 'unregistered' };
        merged[locator] = { ...current, weknoraGateway: summary };
      }
      return context.json({
        data: merged,
        meta: { gatewayConfigured: gateway.configured() },
      });
    },
  );

  router.get(
    MEMBER_RESOURCE_ROUTES[1],
    preview,
    describeRoute({
      tags,
      summary: 'Read one employee WeKnora space',
      operationId: 'enterpriseAppPortalGetUserWeKnora',
      ...cliRoute(false),
      description:
        'Requires memberResources.preview. Reads the personal space and its models. Does not create users or write models.',
      responses: {
        200: dataResponse(
          z.object({
            spaceId: z.string().nullable(),
            email: z.string().nullable(),
            active: z.boolean().nullable(),
            models: z.object({
              chat: DisplayModels,
              vision: DisplayModels,
              embedding: DisplayModels,
              rerank: DisplayModels,
            }),
            errorCode: z.string().optional(),
          }),
        ),
        ...apiErrorResponses,
      },
    }),
    apiValidator('param', UserParam),
    async (context) => {
      const { owner, name } = context.req.valid('param');
      const data = await options
        .services()
        .memberInit.weknoraResource(locatorOf(owner, name));
      return context.json({ data });
    },
  );

  router.post(
    MEMBER_RESOURCE_ROUTES[2],
    execute,
    describeRoute({
      tags,
      summary: 'Enable or disable one employee WeKnora account',
      operationId: 'enterpriseAppPortalSetUserWeKnoraStatus',
      ...cliRoute(false),
      description:
        'Requires memberResources.execute. Changes is_active for the bound WeKnora user. Does not write models.',
      responses: {
        200: dataResponse(z.object({ active: z.boolean() })),
        ...apiErrorResponses,
      },
    }),
    apiValidator('param', UserParam),
    apiValidator('json', StatusBody),
    async (context) => {
      const { owner, name } = context.req.valid('param');
      const data = await options
        .services()
        .memberInit.setWeKnoraActive(
          locatorOf(owner, name),
          context.req.valid('json').active,
        );
      return context.json({ data });
    },
  );

  router.get(
    MEMBER_RESOURCE_ROUTES[3],
    preview,
    describeRoute({
      tags,
      summary: 'Read one employee NEW-API token',
      operationId: 'enterpriseAppPortalGetUserNewApi',
      ...cliRoute(false),
      description:
        'Requires memberResources.preview. Returns a masked key and the token model limits. Does not create a token.',
      responses: {
        200: dataResponse(
          z.object({
            tokenName: z.string().nullable(),
            maskedKey: z.string().nullable(),
            group: z.string().nullable(),
            models: z.array(z.string()),
            errorCode: z.string().optional(),
          }),
        ),
        ...apiErrorResponses,
      },
    }),
    apiValidator('param', UserParam),
    async (context) => {
      const { owner, name } = context.req.valid('param');
      const data = await options
        .services()
        .memberInit.newApiResource(locatorOf(owner, name));
      return context.json({ data });
    },
  );

  router.post(
    MEMBER_RESOURCE_ROUTES[4],
    execute,
    describeRoute({
      tags,
      summary: 'Issue one employee NEW-API token',
      operationId: 'enterpriseAppPortalIssueUserNewApi',
      ...cliRoute(false),
      description:
        'Requires memberResources.execute and a UUID Idempotency-Key. Issues or reuses one NEW-API token for the path user. Does not write Octop, WeKnora, or initialization runs.',
      responses: {
        200: dataResponse(
          z.object({
            state: z.literal('VERIFIED'),
            action: z.enum(['CREATE', 'REUSE']),
            gatewayId: z.string(),
          }),
        ),
        ...apiErrorResponses,
      },
    }),
    apiValidator('param', UserParam),
    apiValidator(
      'header',
      z.object({
        'idempotency-key': z.string().uuid(),
      }),
    ),
    apiValidator('json', z.strictObject({})),
    async (context) => {
      const { owner, name } = context.req.valid('param');
      const outcome = await options.services().newApiKeys.issue({
        actorId: options.identityOf(context).userId,
        locator: locatorOf(owner, name),
        idemKey: context.req.valid('header')['idempotency-key'],
      });
      if (outcome.replayed) {
        context.header('Idempotency-Replayed', 'true');
      }
      return context.json({ data: outcome.result });
    },
  );

  router.post(
    MEMBER_RESOURCE_ROUTES[5],
    execute,
    describeRoute({
      tags,
      summary: 'Ensure one employee WeKnora gateway user',
      operationId: 'enterpriseAppPortalEnsureUserWeKnoraGateway',
      ...cliRoute(false),
      description:
        'Requires memberResources.execute and a UUID Idempotency-Key. Creates or reuses the gateway user and stores the business key. Does not configure models.',
      responses: {
        200: dataResponse(z.object({}).passthrough()),
        ...apiErrorResponses,
      },
    }),
    apiValidator('param', UserParam),
    apiValidator(
      'header',
      z.object({
        'idempotency-key': z.string().uuid(),
      }),
    ),
    apiValidator('json', z.strictObject({})),
    async (context) => {
      const { owner, name } = context.req.valid('param');
      const outcome = await options.services().weknoraGateway.ensure({
        actorId: options.identityOf(context).userId,
        locator: locatorOf(owner, name),
        idemKey: context.req.valid('header')['idempotency-key'],
      });
      if (outcome.replayed) {
        context.header('Idempotency-Replayed', 'true');
      }
      context.header('Cache-Control', 'no-store');
      return context.json({ data: outcome.result });
    },
  );

  router.post(
    MEMBER_RESOURCE_ROUTES[6],
    execute,
    describeRoute({
      tags,
      summary: 'Configure one employee WeKnora gateway models',
      operationId: 'enterpriseAppPortalConfigureUserWeKnoraGatewayModels',
      ...cliRoute(false),
      description:
        'Requires memberResources.execute and a UUID Idempotency-Key. Sends the employee NEW-API token to the gateway. Does not issue a token.',
      responses: {
        200: dataResponse(z.object({}).passthrough()),
        ...apiErrorResponses,
      },
    }),
    apiValidator('param', UserParam),
    apiValidator(
      'header',
      z.object({
        'idempotency-key': z.string().uuid(),
      }),
    ),
    apiValidator('json', z.strictObject({})),
    async (context) => {
      const { owner, name } = context.req.valid('param');
      const outcome = await options.services().weknoraGateway.models({
        actorId: options.identityOf(context).userId,
        locator: locatorOf(owner, name),
        idemKey: context.req.valid('header')['idempotency-key'],
      });
      if (outcome.replayed) {
        context.header('Idempotency-Replayed', 'true');
      }
      context.header('Cache-Control', 'no-store');
      return context.json({ data: outcome.result });
    },
  );

  const KnowledgeBase = z.object({
    id: z.string(),
    name: z.string(),
    type: z.string(),
    source: z.literal('own'),
    writable: z.boolean(),
  });
  const KnowledgeBasesQuery = z.strictObject({
    verify: z.literal('1').optional(),
  });

  router.get(
    MEMBER_RESOURCE_ROUTES[7],
    preview,
    describeRoute({
      tags,
      summary: 'List one employee own WeKnora knowledge bases',
      operationId: 'enterpriseAppPortalListUserWeKnoraKnowledgeBases',
      ...cliRoute(false),
      description:
        'Requires memberResources.preview. Reads own knowledge bases through the employee business key. verify=1 also discovers MCP tools. Does not create users, write models, or return secrets.',
      responses: {
        200: dataResponse(
          z.object({
            requestId: z.string(),
            code: z.string(),
            complete: z.boolean(),
            scope: z.literal('own').optional(),
            bases: z.array(KnowledgeBase).optional(),
            verification: z
              .object({
                status: z.enum(['PASSED', 'FAILED', 'PARTIAL']),
                stage: z.enum([
                  'PRECHECK',
                  'INITIALIZE',
                  'INITIALIZED',
                  'TOOLS_LIST',
                  'LIST_BASES',
                ]),
                protocolVersion: z.string().optional(),
                checkedAt: z.string(),
                durationMs: z.number(),
              })
              .optional(),
          }),
        ),
        ...apiErrorResponses,
      },
    }),
    apiValidator('param', UserParam),
    apiValidator('query', KnowledgeBasesQuery),
    async (context) => {
      const verifyValues = context.req.queries('verify') ?? [];
      if (verifyValues.length > 1) {
        throw portalError(
          'INVALID_ARGUMENT',
          'INVALID_INPUT',
          'verify may appear only once.',
          undefined,
          400,
        );
      }
      const { owner, name } = context.req.valid('param');
      const data = await options
        .services()
        .weknoraGateway.listOwnKnowledgeBases({
          actorId: options.identityOf(context).userId,
          locator: locatorOf(owner, name),
          verify: context.req.valid('query').verify === '1',
        });
      context.header('Cache-Control', 'no-store');
      return context.json({ data });
    },
  );
}
