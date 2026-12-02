# @nocobase/app-plugin-enterprise-identity-client

Standard OIDC sign-in for a business application. The plugin discovers the issuer, runs authorization code with PKCE, verifies the ID token with `jose`, and asks Identity Hub to resolve the person. It does not depend on `@nocobase/app-plugin-identity-hub` or any Casdoor package.

Identity Hub is called with `POST {identityHubUrl}/api/identityHub/resolve` and the `x-identity-hub-deployment-key` header. A non-2xx response does not create a local user or a session. The first accepted login creates one local user with no password and no root grant, and stores an `appUserBindings` row. A later login for the same person reuses that user. Email is never used to merge two persons.

Session revoke is local to this application. `POST /api/identityClient/reconcile` asks Identity Hub for membership status, pulls the latest policy revision, maps Hub roles onto native Permission Sets (never `root`), and acknowledges the digest. Bindings Hub refuses lose their local sessions. `POST /api/identityClient/events` is an idempotent inbox for Hub lifecycle events. This plugin does not claim to invalidate already-issued tokens.

Register the `enterpriseIdentityClient` config section with `defineEnterpriseIdentityClientConfig()` from `@nocobase/app-plugin-enterprise-identity-client/server`. Environment variables `ENTERPRISE_IDENTITY_*` override the section. `clientSecretRef` names another environment variable that holds the client secret.

## Routes

- `GET /api/identityClient/login` starts sign-in and redirects to the issuer.
- `GET /api/identityClient/callback` completes sign-in. It is a browser callback and is hidden from the API document.
- `POST /api/identityClient/logout` revokes the signed-in user's sessions in this application.
- `GET /api/identityClient/health` reports configuration, Hub reachability, and the binding count.
- `POST /api/identityClient/reconcile` requires `identityClient.reconcile` manage or an unrestricted administrator.
- `POST /api/identityClient/events` ingests a Hub lifecycle event by `eventId`.
- `GET /api/identityClient/me` returns the signed-in user's person binding.

The client adds a sign-in page that navigates to `/api/identityClient/login` and a personal settings page at `/me/identity`.

## Verification

```bash
pnpm --filter @nocobase/app-plugin-enterprise-identity-client lint
pnpm --filter @nocobase/app-plugin-enterprise-identity-client typecheck
pnpm --filter @nocobase/app-plugin-enterprise-identity-client test
pnpm --filter @nocobase/app-plugin-enterprise-identity-client build
```

Database tests require `NOCOBASE_TEST_DB_DIALECT=postgres`.
