import type { AppPluginApplication } from '@nocobase/app-server/plugins';
import {
  apiErrorResponse,
  apiErrorResponses,
  apiValidator,
  dataResponse,
  describeRoute,
  listResponse,
} from '@nocobase/app-server/router';
import type { Hono, MiddlewareHandler } from 'hono';
import { createMiddleware } from 'hono/factory';

import { SETTINGS_ADMISSION } from '../authorization.js';
import {
  CONTROL_BRIDGE_KEY_HEADER,
  CONTROL_BRIDGE_SCOPE_ADMISSION_EVALUATE,
  CONTROL_BRIDGE_SCOPE_HEADER,
  CONTROL_BRIDGE_SERVICE_ID,
  controlBridgeAuthenticatorFromEnv,
  type ControlBridgeAuthenticator,
} from '../control-bridge.js';
import { hubError } from '../errors.js';
import type { ReleaseAdmissionInput } from '../services/release-admission.js';
import {
  controlBridgeAuthenticatorToken,
  releaseAdmissionServiceToken,
} from '../tokens.js';
import type { HubEnv } from './hub-env.js';
import {
  AdmissionDecisionListQuerySchema,
  AdmissionDecisionParamsSchema,
  AdmissionDecisionSchema,
  EvaluateReleaseAdmissionSchema,
  PageMetaSchema,
} from './schemas.js';

const tags = ['IdentityHub'];

type BridgeContainer = AppPluginApplication['container'];

/**
 * Evaluate accepts a settings manage grant or a ControlBridge key scoped to
 * admission.evaluate. It is registered before the session middleware.
 */
export function registerReleaseAdmissionEvaluate(
  router: Hono<HubEnv>,
  container: BridgeContainer,
  session: {
    readonly requireSession: MiddlewareHandler;
    readonly bindAuthz: MiddlewareHandler;
  },
): void {
  router.post(
    '/identityHub/admission/evaluate',
    requireAdmissionCaller(container, session),
    describeRoute({
      tags,
      summary: 'Evaluate release admission',
      operationId: 'identityHubEvaluateAdmission',
      description:
        'Requires manage on identityHub.admission, or the admission.evaluate ControlBridge key. The scope comes from the key that matched, not from the scope header alone. A missing check is stored as a rejection. The response is the stored decision.',
      responses: {
        200: dataResponse(AdmissionDecisionSchema),
        401: apiErrorResponse(401),
        403: apiErrorResponse(403),
        500: apiErrorResponse(500),
      },
    }),
    apiValidator('json', EvaluateReleaseAdmissionSchema),
    async (context) => {
      const header = context.req.header('x-request-id');
      const requestId =
        header && /^[A-Za-z0-9_.:-]{1,64}$/u.test(header) ? header : null;
      return context.json({
        data: await container
          .resolve(releaseAdmissionServiceToken)
          .evaluateReleaseAdmission(
            context.req.valid('json') as ReleaseAdmissionInput,
            {
              actorId: context.get('hubActorId') ?? null,
              requestId,
            },
          ),
      });
    },
  );
}

/** Read routes never evaluate. They are registered after session authentication. */
export function registerReleaseAdmissionReads(
  router: Hono<HubEnv>,
  container: BridgeContainer,
  admissionRead: MiddlewareHandler<HubEnv>,
): void {
  const decisions = () => container.resolve(releaseAdmissionServiceToken);

  router.get(
    '/identityHub/admission/decisions',
    admissionRead,
    describeRoute({
      tags,
      summary: 'List admission decisions',
      operationId: 'identityHubListAdmissionDecisions',
      description:
        'Requires read on identityHub.admission. Returns stored decisions and does not evaluate a release.',
      responses: {
        200: listResponse(AdmissionDecisionSchema, PageMetaSchema),
        ...apiErrorResponses,
      },
    }),
    apiValidator('query', AdmissionDecisionListQuerySchema),
    async (context) => {
      const page = await decisions().listDecisions(
        context.req.valid('query') as {
          page?: number;
          pageSize?: number;
          deploymentId?: string;
        },
      );
      return context.json({
        data: page.items,
        meta: { total: page.total, page: page.page, pageSize: page.pageSize },
      });
    },
  );

  router.get(
    '/identityHub/admission/decisions/:decisionId',
    admissionRead,
    describeRoute({
      tags,
      summary: 'Get an admission decision',
      operationId: 'identityHubGetAdmissionDecision',
      description:
        'Requires read on identityHub.admission. Returns the stored decision and does not evaluate again.',
      responses: {
        200: dataResponse(AdmissionDecisionSchema),
        ...apiErrorResponses,
        404: apiErrorResponse(404),
      },
    }),
    apiValidator('param', AdmissionDecisionParamsSchema),
    async (context) =>
      context.json({
        data: await decisions().getDecision(
          (context.req.valid('param') as { decisionId: string }).decisionId,
        ),
      }),
  );
}

function requireAdmissionCaller(
  container: BridgeContainer,
  session: {
    readonly requireSession: MiddlewareHandler;
    readonly bindAuthz: MiddlewareHandler;
  },
) {
  return createMiddleware<HubEnv>(async (context, next) => {
    const presentedKey = context.req.header(CONTROL_BRIDGE_KEY_HEADER);
    if (presentedKey !== undefined) {
      const presentedScope =
        context.req.header(CONTROL_BRIDGE_SCOPE_HEADER)?.trim() ?? '';
      if (
        presentedScope &&
        presentedScope !== CONTROL_BRIDGE_SCOPE_ADMISSION_EVALUATE
      ) {
        throw hubError(
          'PERMISSION_DENIED',
          'CONTROL_BRIDGE_SCOPE_DENIED',
          'This ControlBridge credential does not grant admission.evaluate.',
        );
      }
      const bridge = authenticator(container);
      if (bridge.decide) {
        const decision = bridge.decide(
          presentedKey,
          CONTROL_BRIDGE_SCOPE_ADMISSION_EVALUATE,
        );
        if (!decision.ok) {
          throw hubError(
            decision.status,
            decision.status === 'PERMISSION_DENIED'
              ? 'CONTROL_BRIDGE_SCOPE_DENIED'
              : 'CONTROL_BRIDGE_KEY_REJECTED',
            decision.message,
          );
        }
        context.set('hubActorId', CONTROL_BRIDGE_SERVICE_ID);
        await next();
        return;
      }
      const principal = bridge.authenticate(
        presentedKey,
        presentedScope || undefined,
      );
      if (
        !principal?.scopes.includes(CONTROL_BRIDGE_SCOPE_ADMISSION_EVALUATE)
      ) {
        throw hubError(
          principal ? 'PERMISSION_DENIED' : 'UNAUTHENTICATED',
          principal
            ? 'CONTROL_BRIDGE_SCOPE_DENIED'
            : 'CONTROL_BRIDGE_KEY_REJECTED',
          principal
            ? 'This ControlBridge credential does not grant admission.evaluate.'
            : 'The x-identity-hub-control-bridge-key header is required.',
        );
      }
      context.set('hubActorId', principal.serviceId);
      await next();
      return;
    }
    return session.requireSession(context, async () => {
      await session.bindAuthz(context, async () => {
        const allowed = await context.get('authz').can({
          resource: { type: 'settings', id: SETTINGS_ADMISSION },
          action: 'manage',
        });
        if (!allowed) {
          throw hubError(
            'PERMISSION_DENIED',
            'IDENTITY_HUB_MANAGE_REQUIRED',
            'Identity Hub manage access is required.',
          );
        }
        context.set('hubActorId', context.get('auth')?.user?.id ?? null);
        await next();
      });
    });
  });
}

function authenticator(container: BridgeContainer): ControlBridgeAuthenticator {
  return container.has(controlBridgeAuthenticatorToken)
    ? container.resolve(controlBridgeAuthenticatorToken)
    : controlBridgeAuthenticatorFromEnv();
}
