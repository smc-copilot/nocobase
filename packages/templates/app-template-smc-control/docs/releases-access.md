# Release management access in SMC Control

The Releases plugin declares what can be granted. This application binds `releasesAccessToken` in `server/providers/releases-access.ts` (mapping logic in `server/lib/releases-permissions.ts`) so those grants come from Authorization Permission Sets.

## Permission Sets

| Permission Set   | Releases reach                                                                                                                                                                                       |
| ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `root`           | Everything on every App (`allPermissions`)                                                                                                                                                           |
| `platform-admin` | Same as `root` for release management                                                                                                                                                                |
| `publisher`      | Related Apps: ones they created, plus Apps whose binding assigns them as publisher (`createdBy` may be null). View, logs, configure, upload, deploy, operate. May create Apps and read environments. |
| `observer`       | View and logs on Apps whose binding assigns them. No deploy or operate.                                                                                                                              |
| Any other set    | Nothing (`noPermissions`)                                                                                                                                                                            |

The seed `202611300003_enterprise_deployment_permission_sets` creates `platform-admin`, `publisher`, and `observer` without assigning them to anyone. Assign users in the Authorization UI. The built-in `root` set already maps to unrestricted release access. A publisher assignment is a row in `enterpriseDeploymentBindingPublishers`, not the Permission Set by itself.

## Dual configuration (required)

A non-root publisher must hold **both**:

1. Authorization grants from `publisherAuthorizationGrants()` — including native `page:rel-apps/access`, related `rel.apps/*` actions, and `rel.environments` read.
2. The Permission Set key `publisher`, so `ReleasesAccess.permissionsOf` returns `pages['rel-apps']=true` and related App scopes.

Holding only the ReleasesAccess page flag (or only the Authorization page grant) is not enough: the client route checks `page:rel-apps/access`, and the Releases API checks `ReleasesAccess`. Gate A covers this with `tests/server/publisher-releases-boundary.test.ts`.

## Client pages

- Users and Permission Set administration: `client/pages/settings/routes.ts` (registered from `client/routes.ts`).
- Release UI: `@nocobase/app-plugin-releases/client` at `/releases` and `/release-environments`. This template does not add custom React pages for Releases.
