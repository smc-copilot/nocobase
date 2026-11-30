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
  CONTROL_BRIDGE_SCOPE_DEPLOYMENT_WRITEBACK,
  CONTROL_BRIDGE_SCOPE_HEADER,
  CONTROL_BRIDGE_SCOPE_REGISTRY_READ,
  controlBridgeAuthenticatorFromEnv,
  type ControlBridgeAuthenticator,
  type ControlBridgeDecision,
} from '../control-bridge.js';
import { hubError } from '../errors.js';
import {
  appRegistryServiceToken,
  controlBridgeAuthenticatorToken,
  deploymentServiceToken,
  identityAuditLogToken,
} from '../tokens.js';
import {
  AppParamsSchema,
  AppSchema,
  DeploymentParamsSchema,
  DeploymentSchema,
  RuntimeWritebackBodySchema,
} from './schemas.js';
import type { RuntimeSnapshotInput } from '../services/apps.js';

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
    const decision = bridgeDecision(
      authenticator(),
      context.req.header(CONTROL_BRIDGE_KEY_HEADER),
      presentedScope?.trim() || CONTROL_BRIDGE_SCOPE_REGISTRY_READ,
    );
    if (!decision.ok) throw bridgeDenied(decision);
    const principal = {
      serviceId: 'control-bridge',
      scopes: [decision.scope],
    };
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
        'Service principal only. Send x-identity-hub-control-bridge-key for a credential bound to registry.read. The scope comes from the key, not from a wider scope header. A session cookie and a deployment key are not accepted. Returns that application and no other.',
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
        entityType: 'identityHubApp',
        entityId: appId,
        appId,
        traceId: traceOf(context.req.header('x-request-id')),
      });
      return context.json({ data: app });
    },
  );

  router.get(
    '/identityHub/controlBridge/deployments/:deploymentId',
    requireBridge,
    describeRoute({
      tags,
      summary: 'Read one deployment for Control',
      operationId: 'identityHubControlBridgeGetDeployment',
      description:
        'Service principal only. Send x-identity-hub-control-bridge-key for a credential bound to registry.read. The scope comes from the key, not from a wider scope header. A session cookie and a deployment key are not accepted. Returns that deployment and no other.',
      security: [],
      responses: {
        200: dataResponse(DeploymentSchema),
        401: apiErrorResponse(401),
        403: apiErrorResponse(
          403,
          'The credential does not include registry.read (`CONTROL_BRIDGE_SCOPE_DENIED`).',
        ),
        404: apiErrorResponse(404),
        500: apiErrorResponse(500),
      },
    }),
    apiValidator('param', DeploymentParamsSchema),
    async (context) => {
      const { deploymentId } = context.req.valid('param') as {
        deploymentId: string;
      };
      const principal = principals.get(context) ?? {
        serviceId: 'control-bridge',
      };
      const deployment = await container
        .resolve(deploymentServiceToken)
        .get(deploymentId);
      await recordRead(container, {
        serviceId: principal.serviceId,
        entityType: 'identityHubDeployment',
        entityId: deployment.deploymentId,
        appId: deployment.appId,
        deploymentId: deployment.deploymentId,
        traceId: traceOf(context.req.header('x-request-id')),
      });
      return context.json({ data: deployment });
    },
  );

  const requireWriteback = createMiddleware(async (context, next) => {
    const decision = bridgeDecision(
      authenticator(),
      context.req.header(CONTROL_BRIDGE_KEY_HEADER),
      context.req.header(CONTROL_BRIDGE_SCOPE_HEADER)?.trim() ||
        CONTROL_BRIDGE_SCOPE_DEPLOYMENT_WRITEBACK,
    );
    if (!decision.ok) throw bridgeDenied(decision);
    if (decision.scope !== CONTROL_BRIDGE_SCOPE_DEPLOYMENT_WRITEBACK) {
      throw bridgeDenied({
        ok: false,
        status: 'PERMISSION_DENIED',
        reason: 'IDENTITY_HUB_CONTROL_BRIDGE_SCOPE_DENIED',
        message:
          'This ControlBridge credential does not grant deployment.writeback.',
      });
    }
    await next();
  });

  router.put(
    '/identityHub/controlBridge/deployments/:deploymentId/runtime',
    requireWriteback,
    describeRoute({
      tags,
      summary: 'Write a host runtime snapshot',
      operationId: 'identityHubControlBridgePutRuntime',
      description:
        'Service principal only. Send x-identity-hub-control-bridge-key for a credential bound to deployment.writeback. A session cookie, a deployment key, and a registry.read key are not accepted. The same payload is idempotent. A stale operation revision or event sequence is rejected. currentReleaseId changes only for a healthy deploy, upgrade, or rollback. Memberships and permission sets are not changed.',
      security: [],
      responses: {
        200: dataResponse(DeploymentSchema),
        401: apiErrorResponse(401),
        403: apiErrorResponse(
          403,
          'The credential does not include deployment.writeback (`CONTROL_BRIDGE_SCOPE_DENIED`).',
        ),
        404: apiErrorResponse(404),
        409: apiErrorResponse(
          409,
          'The snapshot is older than the stored runtime (`RUNTIME_EVENT_STALE`).',
        ),
        500: apiErrorResponse(500),
      },
    }),
    apiValidator('param', DeploymentParamsSchema),
    apiValidator('json', RuntimeWritebackBodySchema),
    async (context) => {
      const { deploymentId } = context.req.valid('param') as {
        deploymentId: string;
      };
      const body = context.req.valid('json') as RuntimeSnapshotInput;
      const deployment = await container
        .resolve(deploymentServiceToken)
        .updateRuntimeSnapshot(deploymentId, body, {
          actorId: 'control-bridge',
          requestId: traceOf(context.req.header('x-request-id')),
        });
      return context.json({ data: deployment });
    },
  );
}

function bridgeDecision(
  auth: ControlBridgeAuthenticator,
  presentedKey: string | undefined,
  presentedScope: string | undefined,
): ControlBridgeDecision {
  if (auth.decide) return auth.decide(presentedKey, presentedScope);
  const principal = auth.authenticate(presentedKey, presentedScope);
  if (!principal || principal.scopes.length !== 1) {
    return {
      ok: false,
      status: 'UNAUTHENTICATED',
      reason: 'IDENTITY_HUB_CONTROL_BRIDGE_DENIED',
      message:
        'ControlBridge requires x-identity-hub-control-bridge-key. A session or deployment key is not accepted.',
    };
  }
  const scope = principal.scopes[0];
  if (
    scope !== 'registry.read' &&
    scope !== 'admission.evaluate' &&
    scope !== 'deployment.writeback'
  ) {
    return {
      ok: false,
      status: 'PERMISSION_DENIED',
      reason: 'IDENTITY_HUB_CONTROL_BRIDGE_SCOPE_DENIED',
      message:
        'This ControlBridge credential does not grant the requested scope.',
    };
  }
  return { ok: true, scope };
}

function bridgeDenied(decision: Extract<ControlBridgeDecision, { ok: false }>) {
  return hubError(
    decision.status,
    decision.status === 'PERMISSION_DENIED'
      ? 'CONTROL_BRIDGE_SCOPE_DENIED'
      : 'CONTROL_BRIDGE_KEY_REJECTED',
    decision.message,
  );
}

function traceOf(header: string | undefined): string {
  if (header && /^[A-Za-z0-9_.:-]{8,128}$/u.test(header)) return header;
  return 'control-bridge';
}

async function recordRead(
  container: BridgeContainer,
  event: {
    serviceId: string;
    entityType: string;
    entityId: string;
    appId: string;
    traceId: string;
    deploymentId?: string;
  },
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
        entityType: event.entityType,
        entityId: event.entityId,
        appId: event.appId,
        requestId: event.traceId,
        details: {
          serviceId: event.serviceId,
          traceId: event.traceId,
          scope: CONTROL_BRIDGE_SCOPE_REGISTRY_READ,
          ...(event.deploymentId ? { deploymentId: event.deploymentId } : {}),
        },
      },
      database.connection(),
    );
  } catch {
    // A failed audit write does not hide a record the principal may read.
  }
}
