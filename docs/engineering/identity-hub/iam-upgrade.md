# Identity Hub IAM structure upgrade

This note is the operator runbook for NB-IAM-PRD-001 V1.1 on a development or canary database. It is not a production switch. Do not run unapproved migrations against a production database. Do not merge accounts by email.

## Canonical names

| Role          | Canonical                        | Historical alias only               |
| ------------- | -------------------------------- | ----------------------------------- |
| App directory | `packages/apps/app-identity-hub` | `packages/apps/app-identity-center` |
| Package       | `@superice/app-identity-hub`     | `@superice/app-identity-center`     |
| App ID        | `identity-hub`                   | `identity-center`                   |
| Database      | `nocobase_identity`              | `nocobase_identity_center`          |

A catalog sync that would create `identity-hub` while `identity-center` still exists is refused. Do not register both.

## Inventory

1. List Hub apps: `GET /api/identityHub/apps`.
2. Preview the rename: `GET /api/identityHub/appIdAliases/preview`.
3. Dry-run: `POST /api/identityHub/appIdAliases/migrate` with `{ "dryRun": true }`.
4. Record current memberships, deployments, and release bindings. Do not rewrite local user ids.

## Mapping

Write requests must use `identity-hub`. Read requests may still pass `identity-center`; the alias table resolves them after a successful migrate.

Person records, memberships, and local `appUserBindings.personId` keep their ids. Meeting OA employee-number mapping stays in Meeting and is not Hub Person.

## Apply (non-production)

1. Install this release and run plugin migrations, including `identity_hub_202612020001_iam_registry`.
2. Run `POST /api/identityHub/appIdAliases/migrate` with `{ "dryRun": false }` only when preview is `rename-alias` or `already-canonical`.
3. If preview is `conflict`, stop. Do not merge or delete either App row.
4. Re-export the catalog (`deployment/identity-app-catalog.json`) so the snapshot uses `identity-hub`.
5. Register permission manifests, roles, and assignments. Publish a policy revision per deployment.
6. Point each business app Identity Client at the Hub deployment key and pull policy. Map Hub `roleKey` to a native Permission Set of the same key. Never map to `root`.

## Portal

Internal `appType=nocobase` rows use Hub Membership (`POST /api/identityHub/portal/authorizedApps` with `IDENTITY_HUB_PORTAL_ADMISSION_KEY`). Catalog registration does not grant access. External HTTPS/Octop/Weknora rows may keep independent Casdoor rules and must not be mixed with the internal path.

## Events

Production Identity Hub requires `@nocobase/app-plugin-message-broker`. The default no-op OutboxPublisher is not a production path. The in-memory adapter is same-process only. Business apps pull policy and ingest inbox events; they do not treat a Casdoor token or a NocoBase session as a Hub JWT. Person disable and membership revoke revoke **local application sessions**. Already-issued tokens are not claimed to be invalidated.

## Rollback

1. Leave the alias row in place so history queries still resolve `identity-center`.
2. Do not edit applied migrations. A correction is a new migration.
3. Restore the previous application release and keep the existing database. Local user ids stay bound to business data.
4. If both App ids were created despite the guard, stop the batch and restore from backup. Do not auto-merge.

## Reconciliation

Compare Hub membership revision and policy digest with each app's `appUserBindings` and `enterpriseIdentityPolicyProjections`. Drift is repaired by `POST /api/identityClient/reconcile` plus Hub `POST /api/identityHub/deployments/:deploymentId/reconcile`. Email is never a merge key.
