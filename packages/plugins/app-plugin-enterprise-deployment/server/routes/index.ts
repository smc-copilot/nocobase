import type { AuthEnv } from '@nocobase/app-plugin-authentication';
import { authenticationToken } from '@nocobase/app-plugin-authentication';
import type { AuthorizationEnv } from '@nocobase/app-plugin-authorization';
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

import { deploymentError } from '../errors.js';
import type {
  AdoptInput,
  CreateOperationInput,
  EnterpriseDeploymentAction,
} from '../model.js';
import type { EnterpriseDeploymentService } from '../services/enterprise-deployment.js';
import {
  enterpriseDeploymentAccessToken,
  enterpriseDeploymentExecutorToken,
  enterpriseDeploymentServiceToken,
  type EnterpriseDeploymentAccess,
} from '../tokens.js';
import {
  AdoptBodySchema,
  AdoptDryRunSchema,
  BindingParamsSchema,
  BindingSchema,
  CreateBindingBodySchema,
  CreateOperationBodySchema,
  GrantPublisherBodySchema,
  IdempotencyHeaderSchema,
  ListMetaSchema,
  ListQuerySchema,
  OperationParamsSchema,
  OperationSchema,
  PublisherAssignmentSchema,
  PublisherParamsSchema,
  ReconcileBodySchema,
  RetryBodySchema,
} from './schemas.js';

const tags = ['EnterpriseDeployment'];

type DeploymentEnv = {
  Variables: AuthEnv['Variables'] & AuthorizationEnv['Variables'];
};

const denyAccess: EnterpriseDeploymentAccess = {
  async allows() {
    return false;
  },
  async visibleBindingIds() {
    return [];
  },
};

export const apiRoutes: AppApiRouteContribution<AppPluginApplication> =
  defineApiRoutes(({ container }) => {
    const root = new Hono();
    const router = new Hono<DeploymentEnv>();
    const authentication = container.resolve(authenticationToken);
    const authorization = container.resolve(authorizationToken);
    router.onError((error, context) => apiErrorHandler(error, context));

    const service = (): EnterpriseDeploymentService =>
      container.resolve(enterpriseDeploymentServiceToken);
    const access = (): EnterpriseDeploymentAccess =>
      container.has(enterpriseDeploymentAccessToken)
        ? container.resolve(enterpriseDeploymentAccessToken)
        : denyAccess;

    function requireAction(action: EnterpriseDeploymentAction) {
      return createMiddleware<DeploymentEnv>(async (context, next) => {
        const userId = context.get('auth')?.user?.id;
        if (!userId) {
          throw deploymentError(
            'UNAUTHENTICATED',
            'AUTHENTICATION_REQUIRED',
            'Sign in before calling enterprise deployment.',
          );
        }
        const target = await resolveTarget(context, service());
        const allowed = await access().allows({
          userId,
          action,
          ...target,
        });
        if (!allowed) {
          throw deploymentError(
            'PERMISSION_DENIED',
            'ENTERPRISE_DEPLOYMENT_ACCESS_REQUIRED',
            'Enterprise deployment access is required.',
            { action },
          );
        }
        await next();
      });
    }

    router.use('*', authentication.required(), authorization.middleware());

    const view = requireAction('view');
    const manage = requireAction('manage');
    const operate = requireAction('operate');

    router.get(
      '/enterpriseDeployment/bindings',
      view,
      describeRoute({
        tags,
        summary: 'List deployment bindings',
        operationId: 'enterpriseDeploymentListBindings',
        description:
          'Requires enterpriseDeployment view. The page contains only bindings the caller may see.',
        responses: {
          200: listResponse(BindingSchema, ListMetaSchema),
          ...apiErrorResponses,
        },
      }),
      apiValidator('query', ListQuerySchema),
      async (context) => {
        const query = context.req.valid('query') as {
          page: number;
          pageSize: number;
        };
        const userId = context.get('auth')?.user?.id;
        const reader = access();
        const page = await service().listBindings({
          ...query,
          visibleBindingIds:
            reader.visibleBindingIds && userId
              ? await reader.visibleBindingIds(userId)
              : 'all',
        });
        return context.json({
          data: page.items,
          meta: {
            total: page.total,
            page: page.page,
            pageSize: page.pageSize,
          },
        });
      },
    );

    router.post(
      '/enterpriseDeployment/bindings',
      manage,
      describeRoute({
        tags,
        summary: 'Create a deployment binding',
        operationId: 'enterpriseDeploymentCreateBinding',
        description:
          'Requires enterpriseDeployment manage. hostScopeId is the environment driver and is rejected if the client sends it. Enterprise mode requires hubDeploymentId and a configured Hub. Local mode records local-only validation only when the Hub is unset and hubRequired is false. Returns the create operation.',
        responses: {
          202: dataResponse(OperationSchema, 'Accepted.'),
          400: apiErrorResponse(
            400,
            'The environment is missing, the logical application or Hub deployment is not eligible, the environment mapping does not match, or the release application does not match the environment.',
          ),
          409: apiErrorResponse(
            409,
            'The binding already exists, or the Idempotency-Key was reused with a different payload.',
          ),
          ...apiErrorResponses,
        },
      }),
      apiValidator('header', IdempotencyHeaderSchema),
      apiValidator('json', CreateBindingBodySchema),
      async (context) => {
        const body = context.req.valid('json');
        const key = headerKey(context);
        const data = await service().createBinding(actorOf(context), body, key);
        return context.json({ data }, 202);
      },
    );

    router.get(
      '/enterpriseDeployment/bindings/:bindingId',
      view,
      describeRoute({
        tags,
        summary: 'Get a deployment binding',
        operationId: 'enterpriseDeploymentGetBinding',
        description: 'Requires enterpriseDeployment view.',
        responses: {
          200: dataResponse(BindingSchema),
          404: apiErrorResponse(404),
          ...apiErrorResponses,
        },
      }),
      apiValidator('param', BindingParamsSchema),
      async (context) => {
        const { bindingId } = context.req.valid('param') as {
          bindingId: string;
        };
        return context.json({ data: await service().getBinding(bindingId) });
      },
    );

    router.get(
      '/enterpriseDeployment/bindings/:bindingId/publishers',
      manage,
      describeRoute({
        tags,
        summary: 'List publishers assigned to a binding',
        operationId: 'enterpriseDeploymentListPublishers',
        description:
          'Requires enterpriseDeployment manage. Revoked assignments are omitted.',
        responses: {
          200: listResponse(PublisherAssignmentSchema, ListMetaSchema),
          404: apiErrorResponse(404),
          ...apiErrorResponses,
        },
      }),
      apiValidator('param', BindingParamsSchema),
      async (context) => {
        const { bindingId } = context.req.valid('param') as {
          bindingId: string;
        };
        const items = await service().listPublishers(bindingId);
        return context.json({
          data: items,
          meta: {
            total: items.length,
            page: 1,
            pageSize: items.length || 1,
          },
        });
      },
    );

    router.post(
      '/enterpriseDeployment/bindings/:bindingId/publishers',
      manage,
      describeRoute({
        tags,
        summary: 'Assign a publisher or observer to a binding',
        operationId: 'enterpriseDeploymentGrantPublisher',
        description:
          'Requires enterpriseDeployment manage. Granting the same user again updates the role and clears a revocation.',
        responses: {
          201: dataResponse(PublisherAssignmentSchema, 'Assigned.'),
          404: apiErrorResponse(404),
          ...apiErrorResponses,
        },
      }),
      apiValidator('param', BindingParamsSchema),
      apiValidator('json', GrantPublisherBodySchema),
      async (context) => {
        const { bindingId } = context.req.valid('param') as {
          bindingId: string;
        };
        const body = context.req.valid('json');
        const data = await service().grantPublisher(
          actorOf(context),
          bindingId,
          body,
        );
        return context.json({ data }, 201);
      },
    );

    router.delete(
      '/enterpriseDeployment/bindings/:bindingId/publishers/:userId',
      manage,
      describeRoute({
        tags,
        summary: 'Revoke a publisher assignment',
        operationId: 'enterpriseDeploymentRevokePublisher',
        description:
          'Requires enterpriseDeployment manage. Sets revokedAt and keeps the row. The next request from that user is denied.',
        responses: {
          200: dataResponse(PublisherAssignmentSchema, 'Revoked.'),
          404: apiErrorResponse(404),
          ...apiErrorResponses,
        },
      }),
      apiValidator('param', PublisherParamsSchema),
      async (context) => {
        const { bindingId, userId } = context.req.valid('param') as {
          bindingId: string;
          userId: string;
        };
        const data = await service().revokePublisher(bindingId, userId);
        return context.json({ data });
      },
    );

    router.post(
      '/enterpriseDeployment/bindings/:bindingId/adopt',
      operate,
      describeRoute({
        tags,
        summary: 'Adopt an existing release application',
        operationId: 'enterpriseDeploymentAdoptBinding',
        description:
          'Requires enterpriseDeployment operate. dryRun returns conflicts, the proposed change, and the target snapshot and writes nothing. A confirmed adopt in this slice records needsReview and does not mark the binding managed.',
        responses: {
          200: dataResponse(AdoptDryRunSchema, 'Dry run. Nothing was written.'),
          202: dataResponse(OperationSchema, 'Accepted.'),
          400: apiErrorResponse(
            400,
            'The adopt was not confirmed and was not a dry run.',
          ),
          404: apiErrorResponse(404),
          409: apiErrorResponse(
            409,
            'Revision conflict, an active write, or an Idempotency-Key payload mismatch.',
          ),
          ...apiErrorResponses,
        },
      }),
      apiValidator('param', BindingParamsSchema),
      apiValidator('header', IdempotencyHeaderSchema),
      apiValidator('json', AdoptBodySchema),
      async (context) => {
        const { bindingId } = context.req.valid('param') as {
          bindingId: string;
        };
        const body = context.req.valid('json') as AdoptInput;
        const result = await service().adopt(
          actorOf(context),
          bindingId,
          body,
          headerKey(context),
        );
        if ('dryRun' in result) return context.json({ data: result });
        return context.json({ data: result }, 202);
      },
    );

    router.get(
      '/enterpriseDeployment/bindings/:bindingId/operations',
      view,
      describeRoute({
        tags,
        summary: 'List operations for a binding',
        operationId: 'enterpriseDeploymentListOperations',
        description: 'Requires enterpriseDeployment view.',
        responses: {
          200: listResponse(OperationSchema, ListMetaSchema),
          404: apiErrorResponse(404),
          ...apiErrorResponses,
        },
      }),
      apiValidator('param', BindingParamsSchema),
      apiValidator('query', ListQuerySchema),
      async (context) => {
        const { bindingId } = context.req.valid('param') as {
          bindingId: string;
        };
        const query = context.req.valid('query') as {
          page: number;
          pageSize: number;
        };
        const page = await service().listOperations(bindingId, query);
        return context.json({
          data: page.items,
          meta: {
            total: page.total,
            page: page.page,
            pageSize: page.pageSize,
          },
        });
      },
    );

    router.post(
      '/enterpriseDeployment/bindings/:bindingId/operations',
      operate,
      describeRoute({
        tags,
        summary: 'Queue a lifecycle operation',
        operationId: 'enterpriseDeploymentCreateOperation',
        description:
          'Requires enterpriseDeployment operate. Queues a pending operation and returns 202. The worker executes deploy, upgrade, rollback, start, stop, and restart. Other types are rejected with OPERATION_TYPE_NOT_SUPPORTED.',
        responses: {
          202: dataResponse(OperationSchema, 'Accepted.'),
          404: apiErrorResponse(404),
          409: apiErrorResponse(
            409,
            'Revision conflict, an active write, or an Idempotency-Key payload mismatch.',
          ),
          ...apiErrorResponses,
        },
      }),
      apiValidator('param', BindingParamsSchema),
      apiValidator('header', IdempotencyHeaderSchema),
      apiValidator('json', CreateOperationBodySchema),
      async (context) => {
        const { bindingId } = context.req.valid('param') as {
          bindingId: string;
        };
        const body = context.req.valid('json') as CreateOperationInput;
        const data = await service().createOperation(
          actorOf(context),
          bindingId,
          body,
          headerKey(context),
        );
        enqueue(container, data.operationId, data.state);
        return context.json({ data }, 202);
      },
    );

    router.get(
      '/enterpriseDeployment/operations/:operationId',
      view,
      describeRoute({
        tags,
        summary: 'Get an operation',
        operationId: 'enterpriseDeploymentGetOperation',
        description:
          'Requires enterpriseDeployment view. error.reason is a stable code. The body has no stack and no secret.',
        responses: {
          200: dataResponse(OperationSchema),
          404: apiErrorResponse(404),
          ...apiErrorResponses,
        },
      }),
      apiValidator('param', OperationParamsSchema),
      async (context) => {
        const { operationId } = context.req.valid('param') as {
          operationId: string;
        };
        return context.json({
          data: await service().getOperation(operationId),
        });
      },
    );

    router.post(
      '/enterpriseDeployment/operations/:operationId/retry',
      operate,
      describeRoute({
        tags,
        summary: 'Retry a failed operation with a safe side-effect state',
        operationId: 'enterpriseDeploymentRetryOperation',
        description:
          'Requires enterpriseDeployment operate. Inserts a new pending attempt and leaves the failed row unchanged. Rejects needsReview, running, succeeded, and a failure whose side-effect state is not safe. needsReview uses reconcile.',
        responses: {
          202: dataResponse(OperationSchema, 'Accepted.'),
          400: apiErrorResponse(
            400,
            'The operation is not a failed attempt that can be retried.',
          ),
          404: apiErrorResponse(404),
          409: apiErrorResponse(
            409,
            'The failure is not safe to retry, the revision conflicts, another attempt is active, or the Idempotency-Key payload mismatches.',
          ),
          ...apiErrorResponses,
        },
      }),
      apiValidator('param', OperationParamsSchema),
      apiValidator('header', IdempotencyHeaderSchema),
      apiValidator('json', RetryBodySchema),
      async (context) => {
        const { operationId } = context.req.valid('param') as {
          operationId: string;
        };
        const body = context.req.valid('json');
        const data = await service().retryOperation(
          actorOf(context),
          operationId,
          body,
          headerKey(context),
        );
        enqueue(container, data.operationId, data.state);
        return context.json({ data }, 202);
      },
    );

    router.post(
      '/enterpriseDeployment/operations/:operationId/reconcile',
      manage,
      describeRoute({
        tags,
        summary: 'Reconcile a needsReview operation',
        operationId: 'enterpriseDeploymentReconcileOperation',
        description:
          'Requires enterpriseDeployment manage. Queues a read-back of an existing execution. Does not insert an attempt and does not redeploy. The body is a reason only: status, hostId, releaseId, and any other desired outcome are rejected. When no execution id is stored, returns RESULT_UNKNOWN and leaves the row unchanged.',
        responses: {
          202: dataResponse(OperationSchema, 'Accepted.'),
          400: apiErrorResponse(
            400,
            'The operation is not needsReview, or the host result is unknown and cannot be read back.',
          ),
          404: apiErrorResponse(404),
          409: apiErrorResponse(
            409,
            'The Idempotency-Key was already used with a different payload.',
          ),
          ...apiErrorResponses,
        },
      }),
      apiValidator('param', OperationParamsSchema),
      apiValidator('header', IdempotencyHeaderSchema),
      apiValidator('json', ReconcileBodySchema),
      async (context) => {
        const { operationId } = context.req.valid('param') as {
          operationId: string;
        };
        const body = context.req.valid('json');
        const data = await service().reconcileOperation(
          actorOf(context),
          operationId,
          body,
          headerKey(context),
        );
        enqueueReconcile(container, data.operationId, data.step);
        return context.json({ data }, 202);
      },
    );

    root.route('/', router);
    return root;
  });

function enqueue(
  container: AppPluginApplication['container'],
  operationId: string,
  state: string,
): void {
  if (state !== 'pending') return;
  if (!container.has(enterpriseDeploymentExecutorToken)) return;
  void container
    .resolve(enterpriseDeploymentExecutorToken)
    .execute(operationId)
    .catch(() => undefined);
}

/** Reads the existing execution back. It does not start a new host deploy. */
function enqueueReconcile(
  container: AppPluginApplication['container'],
  operationId: string,
  step: string,
): void {
  if (step !== 'reconcileQueued') return;
  if (!container.has(enterpriseDeploymentExecutorToken)) return;
  void container
    .resolve(enterpriseDeploymentExecutorToken)
    .execute(operationId)
    .catch(() => undefined);
}

const routes: readonly AppApiRouteContribution<AppPluginApplication>[] = [
  apiRoutes,
];

async function resolveTarget(
  context: { req: { param(name: string): string | undefined } },
  deployment: EnterpriseDeploymentService,
): Promise<{
  bindingId?: string;
  appId?: string;
  environmentId?: string;
}> {
  const bindingId = context.req.param('bindingId');
  if (bindingId) {
    const binding = await deployment.getBinding(bindingId);
    return {
      bindingId: binding.bindingId,
      appId: binding.logicalAppId,
      environmentId: binding.environmentId,
    };
  }
  const operationId = context.req.param('operationId');
  if (operationId) {
    const operation = await deployment.getOperation(operationId);
    const binding = await deployment.getBinding(operation.bindingId);
    return {
      bindingId: binding.bindingId,
      appId: binding.logicalAppId,
      environmentId: binding.environmentId,
    };
  }
  return {};
}

function actorOf(context: {
  get(key: 'auth'): DeploymentEnv['Variables']['auth'];
  req: { header(name: string): string | undefined };
}): { actorId: string | null; traceId?: string } {
  return {
    actorId: context.get('auth')?.user?.id ?? null,
    traceId: context.req.header('x-request-id'),
  };
}

function headerKey(context: {
  req: { valid(target: 'header'): unknown };
}): string {
  const header = context.req.valid('header') as {
    'idempotency-key': string;
  };
  return header['idempotency-key'];
}

export default routes;
