---
name: nocobase-app-plugin-identity-hub
description: Enterprise Identity Hub for persons, providers, apps, memberships, permission manifests, roles, assignments, and policy delivery. Use when wiring this plugin, its IAM APIs, catalog rename, or console pages.
---

# Identity Hub App Plugin

The plugin is the enterprise identity, user master, permission registry, and authorization manager. Casdoor remains authentication/SSO only. Membership (whether a person may enter an App/environment) is not a business role. Business apps execute Hub roles as native Permission Sets.

## Public surfaces

- Server plugin and tokens from `@nocobase/app-plugin-identity-hub/server`.
- Client console from `@nocobase/app-plugin-identity-hub/client` at `/persons`, `/providers`, `/organizations`, `/apps`, `/memberships`, `/roles`, `/assignments`, `/policies`, `/admission-decisions`, `/audit`, `/conflicts`.
- HTTP API under `/api/identityHub`. Routes use `describeRoute()`, `apiValidator`, `ApiError`, and `{ data }`.
- Canonical App ID `identity-hub`. Historical `identity-center` is a read alias after migrate. Catalog writes must use `identity-hub`. Do not register both.

## IAM

Register a permission manifest per App. Define App Roles bound to registered resources/actions. Assign roles to persons or departments. Publish a policy revision per deployment. Apps pull `GET /api/identityHub/deployments/:deploymentId/sync` with `x-identity-hub-deployment-key` and acknowledge `POST /api/identityHub/projections/ack`. Portal admission uses `POST /api/identityHub/portal/authorizedApps` with `x-identity-hub-portal-admission-key`.

Never map a Hub role to `root` or an unrestricted Permission Set. Membership does not grant write.

## Events

Production requires `@nocobase/app-plugin-message-broker`. The default no-op OutboxPublisher is not a production path. The in-memory broker is same-process only. Cross-app consumers pull policy and ingest inbox events; already-issued tokens are not claimed to be revoked.

## Ownership

The plugin owns `identityHub*` tables. The host application (`@superice/app-identity-hub`) owns Users, Permission Sets, and the initial `identity-hub-admin` seed. Do not register this plugin into Portal or Meeting from this package. `pluginPolicy` stays `do-not-preinstall`.
