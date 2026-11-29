import type { AppPluginApplication } from '@nocobase/app-server/plugins';
import {
  apiErrorResponse,
  apiValidator,
  dataResponse,
  describeRoute,
} from '@nocobase/app-server/router';
import { databaseManagerToken } from '@nocobase/db';
import type { Hono } from 'hono';
import { createMiddleware } from 'hono/factory';

import {
  assertControlBridgeScope,
  CONTROL_BRIDGE_KEY_HEADER,
  CONTROL_BRIDGE_SCOPE_HEADER,
  CONTROL_BRIDGE_SCOPE_REGISTRY_READ,
  controlBridgeAuthenticatorFromEnv,
  type ControlBridgeAuthenticator,
} from '../control-bridge.js';
import { hubError } from '../errors.js';
import {
  appRegistryServiceToken,
  controlBridgeAuthenticatorToken,
  identityAuditLogToken,
} from '../tokens.js';
import { AppParamsSchema, AppSchema } from './schemas.js';

const tags = ['IdentityHub'];

type BridgeContainer = AppPluginApplication['container'];

/**
 * Service-principal read of one application. Registered before session
 * middleware so a root session or a deployment key cannot pass this route.
 */
export function registerControlBridgeRoutes(
  router: Hono<never>,
  container: BridgeContainer,
): void {
  const authenticator = (): ControlBridgeAuthenticator =>
    container.has(controlBridgeAuthenticatorToken)
      ? container.resolve(controlBridgeAuthenticatorToken)
      : controlBridgeAuthenticatorFromEnv();

  const principals = new WeakMap<object, { serviceId: string }>();
  const requireBridge = createMiddleware(async (context, next) => {
    const presentedScope = context.req.header(CONTROL_BRIDGE_SCOPE_HEADER);
    if (
      presentedScope &&
      presentedScope.trim() !== CONTROL_BRIDGE_SCOPE_REGISTRY_READ
    ) {
      throw hubError(
        'PERMISSION_DENIED',
        'CONTROL_BRIDGE_SCOPE_DENIED',
        'This ControlBridge credential only grants registry.read.',
      );
    }
    const principal = authenticator().authenticate(
      context.req.header(CONTROL_BRIDGE_KEY_HEADER),
    );
    if (!principal) {
      throw hubError(
        'UNAUTHENTICATED',
        'CONTROL_BRIDGE_KEY_REJECTED',
        'The x-identity-hub-control-bridge-key header is required.',
      );
    }
    assertControlBridgeScope(principal, CONTROL_BRIDGE_SCOPE_REGISTRY_READ);
    principals.set(context, principal);
    await next();
  });

  router.get(
    '/identityHub/controlBridge/apps/:appId',
    requireBridge,
    describeRoute({
      tags,
      summary: 'Read one application for Control',
      operationId: 'identityHubControlBridgeGetApp',
      description:
        'Service principal only. Send x-identity-hub-control-bridge-key. The credential must include registry.read. A session cookie and a deployment key are not accepted. Returns that application and no other.',
      security: [],
      responses: {
        200: dataResponse(AppSchema),
        401: apiErrorResponse(401),
        403: apiErrorResponse(
          403,
          'The credential does not include registry.read (`CONTROL_BRIDGE_SCOPE_DENIED`).',
        ),
        404: apiErrorResponse(404),
        500: apiErrorResponse(500),
      },
    }),
    apiValidator('param', AppParamsSchema),
    async (context) => {
      const { appId } = context.req.valid('param') as { appId: string };
      const principal = principals.get(context) ?? {
        serviceId: 'control-bridge',
      };
      const app = await container.resolve(appRegistryServiceToken).get(appId);
      await recordRead(container, {
        serviceId: principal.serviceId,
        appId,
        traceId: traceOf(context.req.header('x-request-id')),
      });
      return context.json({ data: app });
    },
  );
}

function traceOf(header: string | undefined): string {
  if (header && /^[A-Za-z0-9_.:-]{8,128}$/u.test(header)) return header;
  return 'control-bridge';
}

async function recordRead(
  container: BridgeContainer,
  event: { serviceId: string; appId: string; traceId: string },
): Promise<void> {
  if (
    !container.has(identityAuditLogToken) ||
    !container.has(databaseManagerToken)
  ) {
    return;
  }
  try {
    const audit = container.resolve(identityAuditLogToken);
    const database = container.resolve(databaseManagerToken);
    await audit.append(
      {
        action: 'controlBridge.registry.read',
        entityType: 'identityHubApp',
        entityId: event.appId,
        appId: event.appId,
        requestId: event.traceId,
        details: {
          serviceId: event.serviceId,
          traceId: event.traceId,
          scope: CONTROL_BRIDGE_SCOPE_REGISTRY_READ,
        },
      },
      database.connection(),
    );
  } catch {
    // A failed audit write does not hide an application the principal may read.
  }
}
