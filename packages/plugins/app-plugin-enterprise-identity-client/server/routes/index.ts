import type { AuthEnv } from '@nocobase/app-plugin-authentication/server';
import { authenticationToken } from '@nocobase/app-plugin-authentication/server';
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
  type AppApiRouteContribution,
} from '@nocobase/app-server/router';
import { Hono } from 'hono';
import { createMiddleware } from 'hono/factory';

import { clientError } from '../errors.js';
import { enterpriseIdentityClientServiceToken } from '../tokens.js';
import { IDENTITY_CLIENT_RECONCILE_SETTINGS } from '../../shared/access.js';
import {
  BindingSchema,
  CallbackQuerySchema,
  HealthSchema,
  IdentityEventBodySchema,
  IdentityEventResultSchema,
  LoginQuerySchema,
  LogoutSchema,
  ReconcileSchema,
} from './schemas.js';

const tags = ['EnterpriseIdentityClient'];

type ClientEnv = {
  Variables: AuthEnv['Variables'] & AuthorizationEnv['Variables'];
};

function requireReconcile() {
  return createMiddleware<ClientEnv>(async (context, next) => {
    const authz = context.get('authz');
    const snapshot = await authz.snapshot();
    if (!snapshot.unrestricted) {
      const allowed = await authz.can({
        resource: { type: 'settings', id: IDENTITY_CLIENT_RECONCILE_SETTINGS },
        action: 'manage',
      });
      if (!allowed) {
        throw clientError(
          'PERMISSION_DENIED',
          'IDENTITY_CLIENT_RECONCILE_REQUIRED',
          'Enterprise identity reconcile access is required.',
        );
      }
    }
    await next();
  });
}

function userId(context: {
  get(key: 'auth'): ClientEnv['Variables']['auth'];
}): string {
  const id = context.get('auth')?.user?.id;
  if (!id) {
    throw clientError(
      'UNAUTHENTICATED',
      'AUTHENTICATION_REQUIRED',
      'Authentication required.',
    );
  }
  return id;
}

export const apiRoutes: AppApiRouteContribution<AppPluginApplication> =
  defineApiRoutes(({ container }) => {
    const root = new Hono();
    const router = new Hono<ClientEnv>();
    const authentication = container.resolve(authenticationToken);
    const authorization = container.resolve(authorizationToken);
    const service = () =>
      container.resolve(enterpriseIdentityClientServiceToken);
    router.onError((error, context) => apiErrorHandler(error, context));

    router.get(
      '/identityClient/login',
      describeRoute({
        tags,
        summary: 'Start enterprise identity sign-in',
        operationId: 'identityClientLogin',
        description:
          'Starts an authorization-code sign-in with PKCE and redirects the browser to the identity provider. With linkMode and link=1, an authenticated local session is required and no local user is created.',
        security: [],
        responses: {
          302: { description: 'Redirect to the identity provider.' },
          400: apiErrorResponse(
            400,
            'Enterprise identity sign-in is not configured.',
          ),
          401: apiErrorResponse(401),
          503: apiErrorResponse(503),
        },
      }),
      // Optional session: linkMode needs the current user when link=1.
      authentication.optional(),
      apiValidator('query', LoginQuerySchema),
      async (context) => {
        const query = context.req.valid('query');
        const link = isTruthyFlag(query.link);
        const localUserId = context.get('auth')?.user?.id;
        const started = await service().startLogin({
          request: context.req.raw,
          returnTo: query.returnTo,
          link,
          localUserId,
        });
        context.header('cache-control', 'no-store');
        return context.redirect(started.authorizationUrl, 302);
      },
    );

    // Browser-only OAuth callback. The authorization code is not a documented API.
    router.get(
      '/identityClient/callback',
      describeRoute({
        tags,
        summary: 'Complete enterprise identity sign-in',
        operationId: 'identityClientCallback',
        hide: true,
        description:
          'Verifies the ID token, resolves the person at Identity Hub, and creates a local session. A refused membership does not create a user.',
        security: [],
        responses: {
          302: {
            description: 'Redirect to the application with a session cookie.',
          },
          400: apiErrorResponse(400),
          401: apiErrorResponse(401),
          403: apiErrorResponse(403),
          503: apiErrorResponse(503),
        },
      }),
      apiValidator('query', CallbackQuerySchema),
      async (context) => {
        const query = context.req.valid('query');
        return service().completeLogin({
          request: context.req.raw,
          code: query.code,
          state: query.state,
          error: query.error,
        });
      },
    );

    router.get(
      '/identityClient/health',
      describeRoute({
        tags,
        summary: 'Read enterprise identity client health',
        operationId: 'identityClientHealth',
        description:
          'Reports whether sign-in is configured, whether Identity Hub answered, and how many local bindings exist. It does not return secrets.',
        security: [],
        responses: {
          200: dataResponse(HealthSchema),
          500: apiErrorResponse(500),
        },
      }),
      async (context) => context.json({ data: await service().health() }),
    );

    router.use('*', authentication.required(), authorization.middleware());

    router.get(
      '/identityClient/me',
      describeRoute({
        tags,
        summary: 'Read the current enterprise identity binding',
        operationId: 'identityClientMe',
        description: 'Returns the person binding for the signed-in local user.',
        responses: {
          200: dataResponse(BindingSchema),
          ...apiErrorResponses,
          404: apiErrorResponse(404),
        },
      }),
      async (context) =>
        context.json({ data: await service().me(userId(context)) }),
    );

    router.post(
      '/identityClient/logout',
      describeRoute({
        tags,
        summary: 'Revoke the current application session',
        operationId: 'identityClientLogout',
        description:
          'Revokes sessions for the signed-in local user in this application only.',
        responses: {
          200: dataResponse(LogoutSchema),
          ...apiErrorResponses,
        },
      }),
      async (context) => {
        await service().logout(userId(context));
        return context.json({ data: null });
      },
    );

    router.post(
      '/identityClient/events',
      requireReconcile(),
      describeRoute({
        tags,
        summary: 'Ingest an Identity Hub lifecycle event',
        operationId: 'identityClientIngestEvent',
        description:
          "Requires manage on identityClient.reconcile. Idempotent on eventId. Person disable and membership revoke revoke this app's sessions. Already-issued tokens are not claimed to be invalidated.",
        responses: {
          200: dataResponse(IdentityEventResultSchema),
          ...apiErrorResponses,
        },
      }),
      apiValidator('json', IdentityEventBodySchema),
      async (context) => {
        const body = context.req.valid('json') as {
          eventId: string;
          eventType: string;
          personId?: string | null;
          payload?: Record<string, unknown>;
        };
        return context.json({ data: await service().ingestEvent(body) });
      },
    );

    router.post(
      '/identityClient/reconcile',
      requireReconcile(),
      describeRoute({
        tags,
        summary: 'Reconcile local bindings with Identity Hub',
        operationId: 'identityClientReconcile',
        description:
          'Requires manage on identityClient.reconcile, or an unrestricted administrator. Resolves each stored person and revokes local sessions when Identity Hub refuses them. This is a manual check. It is not a realtime revoke channel.',
        responses: {
          200: dataResponse(ReconcileSchema),
          ...apiErrorResponses,
        },
      }),
      async (context) => context.json({ data: await service().reconcile() }),
    );

    root.route('/', router);
    return root;
  });

const routes: readonly AppApiRouteContribution<AppPluginApplication>[] = [
  apiRoutes,
];

function isTruthyFlag(value: boolean | string | undefined): boolean {
  if (value === true) return true;
  if (typeof value !== 'string') return false;
  const normalized = value.trim().toLowerCase();
  return normalized === '1' || normalized === 'true';
}

export default routes;
