# AGENTS.md

Read the repository `AGENTS.md`, `.agents/rules/plugin-development.md`, and `packages/app/app-skills/skills/nocobase-app-plugin-development/SKILL.md` before changing this plugin.

This package is a server-only NocoBase application plugin. It owns `enterpriseDeploymentBindings` and `enterpriseDeploymentOperations`. It does not write `rel*` tables. Releases is reached through `releasesPortToken` / `ReleasesPort` (`releasesPortFromReleases`). The Identity Hub is reached through `hubRegistryPortToken` / `HubRegistryPort` and `GET /api/identityHub/controlBridge/apps/:appId` with `x-identity-hub-control-bridge-key`.

Identity-sensitive packages (`@nocobase/app-server`, `@nocobase/db`, `@nocobase/service-provider`, `@nocobase/authorization`, and other `@nocobase/app-plugin-*`) stay in `peerDependencies`. `hono` and `zod` stay in `dependencies`.

Migrations are self-contained and immutable once merged. The migration `name` matches its filename. Routes live under `/api/enterpriseDeployment` and declare `describeRoute()`.

`hostScopeId` is the release environment's driver, derived on the server. Client input cannot set it. When `ENTERPRISE_DEPLOYMENT_HUB_URL` or `ENTERPRISE_DEPLOYMENT_HUB_BRIDGE_KEY` is unset, binding create validates locally and records `logicalAppValidation: local-only` on the operation. That is not Hub approval.
