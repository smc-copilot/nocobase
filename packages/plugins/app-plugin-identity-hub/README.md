# Identity Hub App Plugin

The Identity Hub plugin is the provider-neutral record of persons, linked identities, identity providers, organizations, applications, and per-application memberships. It does not install itself into an application (`pluginPolicy: do-not-preinstall`) and it does not replace the Casdoor identity plugin.

Register the Server entry only in an application that is ready to own enterprise identity master data. Authentication and Authorization are peers: every `/api/identityHub` route requires a session and an `identityHub.*` settings grant. Migrations live in `database/migrations` and run against the installing application's default connection.

Writes commit the row, an `identityHubAuditEvents` record, and an outbox message in one database transaction. This cut publishes through an `OutboxPublisher` port. The production adapter should call message-broker `publisher('identity-hub').publish(message, { transaction })`. The default publisher is a no-op so the hub does not create a second outbox table. See `reports/identity-hub/p2-core-report.md`.

## Casdoor OIDC browser harness (OIDC-010 / OIDC-011)

Local acceptance entry that does not touch Portal or Meeting:

1. In Casdoor, register redirect URI exactly: `http://127.0.0.1:13100/identityHub/oidcCallback`.
2. Ensure root `.env` has `CASDOOR_ENDPOINT`, `CASDOOR_CLIENT_ID`, `CASDOOR_CLIENT_SECRET`, and the TEST DATABASE block for Postgres `192.168.99.164` / dedicated DB `nocobase_identity_test`.
3. Optionally set `CASDOOR_TEST_ALLOW_SUBJECTS` (comma-separated Casdoor `sub` values; default `admin`).
4. Run `pnpm --filter @nocobase/app-plugin-identity-hub oidc:browser-harness`.
5. Open Local URL `http://127.0.0.1:13100/`, click “用 Casdoor 登录”, complete login in the browser.

The callback page shows `personId` and fingerprints only — never tokens or secrets. A machine-readable result is written to `.harness-last-oidc-result.json` (gitignored).
