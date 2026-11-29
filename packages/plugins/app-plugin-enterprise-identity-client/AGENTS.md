# AGENTS.md

Read the repository `AGENTS.md`, `.agents/rules/plugin-development.md`, and `packages/app/app-skills/skills/nocobase-app-plugin-development/SKILL.md` before changing this plugin.

This package is the enterprise identity client a business app installs. It performs OIDC login with `jose` and `fetch`, asks the Identity Hub to resolve the person, projects one local user, and opens a Better Auth session in this app. It does not depend on `@nocobase/app-plugin-identity-hub` and it does not use a Casdoor SDK.

Do not merge local users by email, grant root, set a password on a projected user, or copy another application's permission sets. Do not write SQL against Better Auth `user`, `account`, or `session` tables. Create users with `internalAdapter.createUser(..., { method: 'admin' })` and revoke sessions with `UserAdministrationService.revokeSessions`. The local user id may differ from the hub person id.

Reconciliation is poll-based. `POST /identityClient/reconcile` calls Hub `POST /identityHub/membership-status` and, when that endpoint is absent, resolves each stored issuer and subject. There is no reliable realtime revocation in this version: an existing session remains until reconcile runs or the next sign-in is refused. The deployment key is sent as `x-identity-hub-deployment-key`. A refused resolve does not create a local user or a session.

Identity-sensitive packages stay in `peerDependencies`. `hono`, `jose`, and `zod` stay in `dependencies`. Migrations are self-contained and immutable once merged. The migration `name` matches its filename. Routes live under `/api/identityClient` and declare `describeRoute()`.

Register `defineEnterpriseIdentityClientConfig()` as the `enterpriseIdentityClient` application config section. Secrets prefer `clientSecretRef` and `deploymentKeyRef` (`env:NAME`).
