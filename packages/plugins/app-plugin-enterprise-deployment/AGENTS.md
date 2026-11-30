# AGENTS.md

Read the repository `AGENTS.md`, `.agents/rules/plugin-development.md`, and `packages/app/app-skills/skills/nocobase-app-plugin-development/SKILL.md` before changing this plugin.

This package is a server-only NocoBase application plugin. It owns `enterpriseDeploymentBindings`, `enterpriseDeploymentOperations`, and `enterpriseDeploymentBindingPublishers`. It does not write `rel*` tables. Releases is reached through `releasesPortToken` / `ReleasesPort` (`releasesPortFromReleases`). The Identity Hub is reached through `hubRegistryPortToken` / `HubRegistryPort` and `GET /api/identityHub/controlBridge/apps/:appId` plus `GET /api/identityHub/controlBridge/deployments/:deploymentId` with `x-identity-hub-control-bridge-key`.

Identity-sensitive packages (`@nocobase/app-server`, `@nocobase/db`, `@nocobase/service-provider`, `@nocobase/authorization`, and other `@nocobase/app-plugin-*`) stay in `peerDependencies`. `hono` and `zod` stay in `dependencies`.

Migrations are self-contained and immutable once merged. The migration `name` matches its filename. Routes live under `/api/enterpriseDeployment` and declare `describeRoute()`.

`hostScopeId` is the release environment's driver, derived on the server. Client input cannot set it. Enterprise mode requires `hubDeploymentId` and a configured Hub; it never records local-only validation. Local mode records `logicalAppValidation: local-only` only when the Hub URL or registry-read key is unset and `hubRequired` is false. That is not Hub approval. The registry-read key is `ENTERPRISE_DEPLOYMENT_HUB_REGISTRY_READ_KEY`, falling back to `ENTERPRISE_DEPLOYMENT_HUB_BRIDGE_KEY`.
