# WeKnora resource management D1 delivery note

Baseline branch: `develop/v3.0.2`. Actual baseline SHA: `4feba84a7137f8968297513d9e5d777c8e391086`. Diff versus PRD review commit `4feba84a7137f8968297513d9e5d777c8e391086`: empty (0 commits). Later user changes on the baseline were not overwritten because none existed.

This branch: `feat/portal-weknora-d1-baseline`. HEAD is the tip of that branch after D1 lands. Do not merge, deploy, or run production migrations until review.

## Allowed-path change list

All product code is inside PRD section 17.1.

`packages/plugins/app-plugin-enterprise-app-portal/`

- `server/config.ts`, `server/index.ts`, `server/authorization.ts`, `server/services/composition.ts`
- `server/services/weknora/*` (runtime config, independent URL guard, credentials, redaction, HTTP client, write guard, instance store/service, per-category capability checks)
- `server/routes/weknora.ts`, `server/routes/portal.ts`, `server/routes/schemas.ts`
- `database/migrations/enterprise_app_portal_202612030001_weknora_instances.ts`
- tests under `tests/server/` and `tests/database/`
- this delivery note

`packages/apps/app-enterprise-portal/`

- `server/config/enterprise-app-portal.ts` (independent WeKnora runtime mapping)
- `client/pages/settings/routes.ts` (business-group card, Instance tab at `/settings/portal-weknora`)
- `client/pages/settings/portal-weknora.tsx`, `portal-weknora-model.ts`
- `client/locales/en-US.ts`, `client/locales/zh-CN.ts`
- `tests/client/portal-weknora.test.tsx`, `tests/client/settings-navigation.test.ts`

`.changeset/portal-weknora-d1-baseline.md` covers both publishable packages.

## Baseline comparison (must keep)

| Area                  | Unchanged                                                                                                                                                                                                                             |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Base packages         | No NocoBase template, framework, or dependency-set upgrade                                                                                                                                                                            |
| Page / permission IDs | Existing `enterpriseAppPortal.catalog`, `.casdoor`, `.audit`, `.agentGrants` ids and actions are unchanged. New ids are only `enterpriseAppPortal.weknora.*`. No `authenticated:*`. D1 UI enables only `view` and `connectionConfig`. |
| Original APIs         | Existing catalog, launch, Casdoor, agent-grant, and route-ticket routes keep their paths and contracts                                                                                                                                |
| Original migrations   | No merged migration was edited. D1 adds `enterprise_app_portal_202612030001_weknora_instances` only                                                                                                                                   |
| Casdoor               | Grant algorithm, login, and application authorization are unchanged. This module only reads grant results                                                                                                                             |
| Octop                 | DTOs, status fields, URL-validation semantics, and tables are unchanged. WeKnora data is not stored in Octop tables                                                                                                                   |

## Rollback

Turn off management writes (`managementEnabled=false`, the default). Do not change Casdoor grants or Octop configuration. Optional: drop the two new collections with the migration `down` after review; do not rebuild the database.

## Isolation

Capability, HTTP, and UI tests in this package are isolation mocks. They are not a live WeKnora or Casdoor integration success.
