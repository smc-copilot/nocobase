---
name: nocobase-app-plugin-enterprise-identity-client
description: Enterprise OIDC sign-in, Identity Hub resolve, and local user projection for a business app. Use when wiring this plugin, its config, or its login and reconcile routes.
---

# Enterprise Identity Client

The plugin signs users in with authorization code and PKCE. ID tokens are verified with `jose`. The person is resolved at Identity Hub with the deployment key. There is no Casdoor SDK and no dependency on the Identity Hub package. A NocoBase session or Casdoor token is not a Hub JWT.

Realtime revoke of already-issued tokens is not provided. Call `POST /api/identityClient/reconcile` to compare stored bindings with Identity Hub, pull the latest policy revision, map Hub roles onto native Permission Sets (never `root`), acknowledge the digest, and revoke local sessions that Hub refuses. `POST /api/identityClient/events` is an idempotent inbox for Hub lifecycle events.

## Public surfaces

- Server plugin and `defineEnterpriseIdentityClientConfig()` from `@nocobase/app-plugin-enterprise-identity-client/server`.
- Routes under `/api/identityClient`: `login`, `callback`, `logout`, `health`, `reconcile`, `events`, `me`.
- Client sign-in page and personal settings at `/me/identity`.
- Settings item `identityClient.reconcile` (`manage`) for reconcile and inbox ingest. An unrestricted administrator may also run it.

## Configuration

Register `enterpriseIdentityClient` with `defineEnterpriseIdentityClientConfig()`. Set `issuer`, `clientId`, `clientSecret` or `clientSecretRef`, `identityHubUrl`, `deploymentId`, `deploymentKey`, and `appId`. `ENTERPRISE_IDENTITY_*` environment variables override those fields. The callback path defaults to `/api/identityClient/callback`.

## Ownership

The plugin owns `appUserBindings` and `identityClientOidcTransactions`. The host owns the authentication user table, sessions, and where the pages sit in navigation. Do not register this plugin into Portal or Meeting from this package.
