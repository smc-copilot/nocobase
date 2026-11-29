# Enterprise Platform Phase 0 baseline

This report freezes the checkout used for Phase 0 of the enterprise platform work. The SHA below is the parent of the commit that adds this file (`feat/v3-enterprise-platform-core` at `a10ac3c24c97d6ef8b1b74fe07781ce3d0d10bb3`, `feat(control): add enterprise-deployment plugin and Control wiring`). Integration PRs for this fork target `develop/v3.0.2`.

## Untracked drift

`git status` on that checkout showed no tracked modifications. The untracked paths below are local drift and were left out of the Phase 0 commit. `prd/`, `.env`, and `.cursor/plans` are expected.

- `prd/` — product requirement documents, including the v3.0.2 enterprise platform and identity PRDs.
- `.env` and `.env.test` — local environment files.
- `.cursor/` — editor plans and local rules, including the enterprise platform plan.
- `.agents/rules/lat.md` and `lat.md/` — local notes.
- `.specify/` — local spec-kit files.
- `.worktrees/` — local git worktrees.
- `docs/sql/` and `docs/superpowers/plans/2026-11-21-casdoor-portal-status-report.md` — local docs outside the engineering contracts.
- `packages/plugins/app-plugin-business-ui-adapter/tests/fixtures/octop/business_ui/__pycache__/` — generated Python bytecode.
- `reports/deploy-192.168.99.164-report.md`, `reports/source-integration-draft.md`, and `reports/source-integration-p1-2026-11-27.md` — earlier local reports. This Phase 0 report is the new file under `reports/enterprise-platform/`.
- `skills-lock.json` and `storage/` — local skill lock and runtime storage.

## Build commands and output directories

Repository root `packageManager` is `pnpm@11.11.0`. Each command below is run from the repository root. `pnpm build` writes that app's `dist/`. `pnpm build --tar` writes `storage/exports/dist.tar.gz` next to that `dist/` (the archive contains `dist/`, `config.example.yml`, and the Dockerfile). Paths below are relative to the repository root.

| App key           | Package                           | Build script             | Command                                               | `dist/`                                     | `storage/exports/dist.tar.gz`                                     |
| ----------------- | --------------------------------- | ------------------------ | ----------------------------------------------------- | ------------------------------------------- | ----------------------------------------------------------------- |
| identity-center   | `@superice/app-identity-center`   | `nocobase build`         | `pnpm --filter @superice/app-identity-center build`   | `packages/apps/app-identity-center/dist/`   | `packages/apps/app-identity-center/storage/exports/dist.tar.gz`   |
| enterprise-portal | `@superice/app-enterprise-portal` | `node scripts/build.mjs` | `pnpm --filter @superice/app-enterprise-portal build` | `packages/apps/app-enterprise-portal/dist/` | `packages/apps/app-enterprise-portal/storage/exports/dist.tar.gz` |
| meeting           | `@nocobase/app-meeting`           | `nocobase build`         | `pnpm --filter @nocobase/app-meeting build`           | `packages/apps/app-meeting/dist/`           | `packages/apps/app-meeting/storage/exports/dist.tar.gz`           |
| enterprise-demo   | `@superice/app-enterprise-demo`   | `node scripts/build.mjs` | `pnpm --filter @superice/app-enterprise-demo build`   | `packages/apps/app-enterprise-demo/dist/`   | `packages/apps/app-enterprise-demo/storage/exports/dist.tar.gz`   |

`node scripts/build.mjs` on Portal and Enterprise Demo inserts `build` and then runs `@nocobase/app-cli`, so `pnpm build --tar` reaches the same packager as `nocobase build --tar`. Those two scripts take the reference-app SQLite branch only when the package name is `@nocobase/app-template-default`, which neither app is.

Add `--tar` for the archive: `pnpm --filter <package> build --tar`.

## Plugin assembly matrix

Plugins are listed in `defineServerPlugins` / `defineClientPlugins` order from each app's `server/plugins.ts` and `client/plugins.ts`. A name is the npm package. Server entries import `<package>/server`. Client entries import `<package>/client` unless noted.

`@nocobase/app-plugin-concurrency` and `@nocobase/app-plugin-notification-providers` are server-only on every app below. Every other shared shell plugin is registered on both sides.

### identity-center (`@superice/app-identity-center`)

Server: `@nocobase/app-plugin-concurrency`, `@nocobase/app-plugin-authentication`, `@nocobase/app-plugin-authorization`, `@nocobase/app-plugin-authz-default-access`, `@nocobase/app-plugin-authz-sharing-rules`, `@nocobase/app-plugin-authz-restriction-rules`, `@nocobase/app-plugin-database-explorer`, `@nocobase/app-plugin-users`, `@nocobase/app-plugin-api-keys`, `@nocobase/app-plugin-i18n`, `@nocobase/app-plugin-notification`, `@nocobase/app-plugin-notification-in-app`, `@nocobase/app-plugin-notification-providers`, `@nocobase/app-plugin-file`, `@nocobase/app-plugin-scheduler`, `@nocobase/app-plugin-mail`, `@nocobase/app-plugin-foundation`, `@nocobase/app-plugin-identity-hub`.

Client: the same list without concurrency and notification-providers. `@nocobase/app-plugin-identity-hub` is on the client as well. This app does not register the enterprise identity client, Casdoor, or the enterprise app portal plugin.

### enterprise-portal (`@superice/app-enterprise-portal`)

Server: `@nocobase/app-plugin-concurrency`, `@nocobase/app-plugin-authentication`, `@nocobase/app-plugin-enterprise-identity-client`, `@nocobase/app-plugin-authorization`, `@nocobase/app-plugin-authz-default-access`, `@nocobase/app-plugin-authz-sharing-rules`, `@nocobase/app-plugin-authz-restriction-rules`, `@nocobase/app-plugin-database-explorer`, `@nocobase/app-plugin-users`, `@nocobase/app-plugin-api-keys`, `@nocobase/app-plugin-i18n`, `@nocobase/app-plugin-notification`, `@nocobase/app-plugin-notification-in-app`, `@nocobase/app-plugin-notification-providers`, `@nocobase/app-plugin-file`, `@nocobase/app-plugin-scheduler`, `@nocobase/app-plugin-mail`, `@nocobase/app-plugin-casdoor-identity`, `@superice/app-plugin-enterprise-app-portal`, `@nocobase/app-plugin-foundation`.

Client: `@nocobase/app-plugin-authentication`, `@nocobase/app-plugin-enterprise-identity-client`, `@nocobase/app-plugin-authorization`, `@nocobase/app-plugin-authz-default-access`, `@nocobase/app-plugin-authz-sharing-rules`, `@nocobase/app-plugin-authz-restriction-rules`, `@nocobase/app-plugin-database-explorer`, `@nocobase/app-plugin-users`, `@nocobase/app-plugin-api-keys`, `@nocobase/app-plugin-i18n`, `@nocobase/app-plugin-notification-in-app`, `@nocobase/app-plugin-notification`, `@nocobase/app-plugin-file`, `@nocobase/app-plugin-scheduler`, `@nocobase/app-plugin-mail`, `@nocobase/app-plugin-foundation`.

Casdoor identity and `@superice/app-plugin-enterprise-app-portal` are server-only. Identity Hub is not registered here.

### meeting (`@nocobase/app-meeting`)

Server: `@nocobase/app-plugin-concurrency`, `@nocobase/app-plugin-authentication`, `@nocobase/app-plugin-enterprise-identity-client`, `@nocobase/app-plugin-authorization`, `@nocobase/app-plugin-authz-default-access`, `@nocobase/app-plugin-authz-sharing-rules`, `@nocobase/app-plugin-authz-restriction-rules`, `@nocobase/app-plugin-database-explorer`, `@nocobase/app-plugin-users`, `@nocobase/app-plugin-api-keys`, `@nocobase/app-plugin-i18n`, `@nocobase/app-plugin-notification`, `@nocobase/app-plugin-notification-in-app`, `@nocobase/app-plugin-notification-providers`, `@nocobase/app-plugin-file`, `@nocobase/app-plugin-scheduler`, `@nocobase/app-plugin-mail`, `@nocobase/app-plugin-foundation`.

Client: `@nocobase/app-plugin-authentication`, `@nocobase/app-plugin-enterprise-identity-client`, `@nocobase/app-plugin-authorization`, `@nocobase/app-plugin-authz-default-access`, `@nocobase/app-plugin-authz-sharing-rules`, `@nocobase/app-plugin-authz-restriction-rules`, `@nocobase/app-plugin-database-explorer`, `@nocobase/app-plugin-users`, `@nocobase/app-plugin-api-keys`, `@nocobase/app-plugin-i18n`, `@nocobase/app-plugin-notification-in-app`, `@nocobase/app-plugin-notification`, `@nocobase/app-plugin-file`, `@nocobase/app-plugin-scheduler`, `@nocobase/app-plugin-mail`, `@nocobase/app-plugin-foundation`.

### enterprise-demo (`@superice/app-enterprise-demo`)

Server: the same packages and order as Meeting.

Client: the same packages and order as Meeting, plus a `defineClientPlugin` contribution whose `packageName` is `@nocobase/audit` (locale labels only, inserted after i18n). Authorization is called with this app's page catalog, workspace, and page titles. Mail is called with `routes.mail` and `routes.mailTeam` set to false. Those options do not add another plugin package.

## Portal dependency drift

`@nocobase/app-plugin-agents` was declared in `packages/apps/app-enterprise-portal/package.json` and was not imported by `server/plugins.ts` or `client/plugins.ts`. Grep of `*.ts`, `*.tsx`, `*.json`, `*.mjs`, and `*.yml` under that app found no remaining source import after the dependency was removed. The generated `.agents/.skills-sync.json` still names the Agents skill and is gitignored. The dependency and its `pnpm-lock.yaml` importer entry for this app were removed. Other workspace packages still depend on Agents, so the plugin package itself stays in the lockfile.

`@nocobase/app-plugin-knowledge` is kept. It is not registered in `plugins.ts`. It is used by config: `server/config/knowledge.ts` imports `defineKnowledgeConfig` from `@nocobase/app-plugin-knowledge/config`, and `server/config/index.ts` registers that factory on the app config. `config.example.yml` keeps the knowledge section commented (opt-in), and `tests/project/config-example.test.ts` asserts that the active file has no `knowledge` key and that the commented example parses. Removing the package would break that config import.

## Dockerfile pnpm alignment

`ARG PNPM_VERSION` moved from `11.7.0` to `11.11.0` so image builds match the repository `packageManager`. Updated Dockerfiles:

- `packages/apps/app-identity-center/Dockerfile`
- `packages/apps/app-enterprise-portal/Dockerfile`
- `packages/apps/app-meeting/Dockerfile`
- `packages/apps/app-enterprise-demo/Dockerfile`
- `packages/templates/app-template-default/Dockerfile`
- `packages/templates/app-template-examples/Dockerfile`
- `packages/templates/app-template-smc-enterprise/Dockerfile`
- `packages/templates/app-template-smc-control/Dockerfile`
- `packages/templates/app-template-integration-demo/Dockerfile`
