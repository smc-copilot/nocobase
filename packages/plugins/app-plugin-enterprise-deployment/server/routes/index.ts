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
  IdempotencyHeaderSchema,
  ListMetaSchema,
  ListQuerySchema,
  OperationParamsSchema,
  OperationSchema,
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
        const allowed = await access().allows(userId, action);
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
        description: 'Requires enterpriseDeployment view.',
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
        const page = await service().listBindings(query);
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
          'Requires enterpriseDeployment manage. hostScopeId is the environment id and is rejected if the client sends it. When the Hub bridge is not configured, logical-app checks are local-only and the operation records that fact. Returns the create operation.',
        responses: {
          202: dataResponse(OperationSchema, 'Accepted.'),
          400: apiErrorResponse(
            400,
            'The environment is missing, the logical application is not active, or the release application does not match the environment.',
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
        summary: 'Record a lifecycle operation',
        operationId: 'enterpriseDeploymentCreateOperation',
        description:
          'Requires enterpriseDeployment operate. This slice records the operation as needsReview with reason EXECUTION_DEFERRED and does not call the release driver.',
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
        summary: 'Retry a failed or needsReview operation',
        operationId: 'enterpriseDeploymentRetryOperation',
        description:
          'Requires enterpriseDeployment operate. Keeps the same operationId. Only failed and needsReview operations are accepted.',
        responses: {
          202: dataResponse(OperationSchema, 'Accepted.'),
          400: apiErrorResponse(
            400,
            'The operation is not failed or needsReview.',
          ),
          404: apiErrorResponse(404),
          409: apiErrorResponse(
            409,
            'Revision conflict, an active write, or an Idempotency-Key payload mismatch.',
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
        return context.json({ data }, 202);
      },
    );

    root.route('/', router);
    return root;
  });

const routes: readonly AppApiRouteContribution<AppPluginApplication>[] = [
  apiRoutes,
];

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
