# Identity Hub App Plugin

The Identity Hub plugin is the provider-neutral record of persons, linked identities, identity providers, organizations, applications, memberships, permission manifests, roles, role assignments, and policy delivery. It does not install itself into an application (`pluginPolicy: do-not-preinstall`) and it does not replace the Casdoor identity plugin. Casdoor remains authentication/SSO only.

Register the Server and Client entries only in an application that is ready to own enterprise identity master data. This package does not register itself into Portal or Meeting. Authentication and Authorization are peers: administration routes require a session and an `identityHub.*` settings grant. `POST /api/identityHub/resolve` is the exception: it accepts `x-identity-hub-deployment-key` and does not create a session. Migrations live in `database/migrations` and run against the installing application's default connection.

Writes commit the row, an `identityHubAuditEvents` record, and an outbox message in one database transaction. Production requires `@nocobase/app-plugin-message-broker`; the default no-op OutboxPublisher is not a production delivery path. The in-memory broker adapter is same-process only. Cross-app consumers pull policy through `GET /api/identityHub/deployments/:deploymentId/sync` and acknowledge with `POST /api/identityHub/projections/ack`. Already-issued tokens are not claimed to be revoked.

## Casdoor OIDC browser harness (OIDC-010 / OIDC-011)

Local acceptance entry that does not touch Portal or Meeting. Public origin defaults to `http://app.superic.com:13100`.

1. In Casdoor, register redirect URI exactly: `http://app.superic.com:13100/identityHub/callback/casdoor`.
2. Point DNS/hosts for `app.superic.com` at the machine that runs this harness (the process listens on `0.0.0.0:13100`).
3. Ensure root `.env` has `CASDOOR_ENDPOINT`, `CASDOOR_CLIENT_ID`, `CASDOOR_CLIENT_SECRET`, and the TEST DATABASE block for Postgres `192.168.99.164` / dedicated DB `nocobase_identity_test`.
4. Optionally set `CASDOOR_TEST_ALLOW_SUBJECTS` (comma-separated Casdoor `sub` values, or `*` for any subject; harness default is `*`). Casdoor `sub` is usually `organization/name`. Override origin with `OIDC_HARNESS_PUBLIC_ORIGIN` if needed. The harness prefers Casdoor/Postgres keys from the project `.env` over a polluted parent shell.
5. Run `pnpm --filter @nocobase/app-plugin-identity-hub oidc:browser-harness`.
6. Open Local URL `http://app.superic.com:13100/`, click “Sign in with Casdoor”, complete login in the browser.

The callback page shows `personId` and fingerprints only — never tokens or secrets. A machine-readable result is written to `.harness-last-oidc-result.json` (gitignored).
