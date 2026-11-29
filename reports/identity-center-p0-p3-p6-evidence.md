# Identity Center P0–P3 + P6 evidence

**Branch:** `feat/v3-enterprise-identity-hub`  
**Baseline:** `a7bcd290806ab5bba392db5f332de4e42991d6a7`  
**Result commit:** `df33815bc6` (branch tip; see `git rev-parse HEAD`)  
**Date:** 2026-11-29  
**Scope:** P0, P1, P2, P3, P6 (P4/P5/P7 out of scope)

## Verification

| Package / check                                   | Command                                | Exit    | Notes                                                                              |
| ------------------------------------------------- | -------------------------------------- | ------- | ---------------------------------------------------------------------------------- |
| `@nocobase/app-plugin-identity-hub`               | lint                                   | 0       | PASS (P0–P2)                                                                       |
| `@nocobase/app-plugin-identity-hub`               | typecheck                              | 0       | PASS                                                                               |
| `@nocobase/app-plugin-identity-hub`               | test                                   | 0       | PASS — 95 passed, 6 skipped (Postgres `192.168.99.164` / `nocobase_identity_test`) |
| `@nocobase/app-plugin-identity-hub`               | build                                  | 0       | PASS                                                                               |
| `@nocobase/app-plugin-enterprise-identity-client` | lint                                   | 0       | PASS                                                                               |
| `@nocobase/app-plugin-enterprise-identity-client` | typecheck                              | 0       | PASS                                                                               |
| `@nocobase/app-plugin-enterprise-identity-client` | test                                   | 0       | PASS — 36 passed (Postgres)                                                        |
| `@nocobase/app-plugin-enterprise-identity-client` | build                                  | 0       | PASS                                                                               |
| `@superice/app-identity-center`                   | typecheck                              | 0       | PASS                                                                               |
| `@nocobase/app-template-smc-enterprise`           | typecheck / lint / build               | 0       | PASS                                                                               |
| Catalog                                           | `pnpm app-engineering:check`           | 0       | PASS — includes `identity-center`                                                  |
| Changesets                                        | `node scripts/validate-changesets.mjs` | see run | —                                                                                  |

Dialect for hub and identity-client tests: **postgres** only (`NOCOBASE_TEST_DB_DIALECT=postgres`).

## Migrations added (immutable earlier files untouched)

| Name                                                        | Package                    |
| ----------------------------------------------------------- | -------------------------- |
| `identity_hub_202611290002_app_deployments`                 | identity-hub               |
| `identity_hub_202611290003_broker_subjects`                 | identity-hub               |
| `enterprise_identity_client_202611290001_app_user_bindings` | enterprise-identity-client |

## Acceptance status (plan §9 subset)

### Identity Center (UC)

| ID            | Status                                | Notes                                                                                                                                              |
| ------------- | ------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| UC-001        | NOT RUN                               | Live start blocked: DB `nocobase_identity_center` / `config.yml` not provisioned on reachable Postgres; scripts ready (`13010` / `14010` / `5180`) |
| UC-002–UC-014 | PASS (API/service) / NOT RUN (UI e2e) | Server APIs + Hub client pages shipped; browser e2e against running Identity Center not executed                                                   |

### Business App Identity Client (BI)

| ID            | Status  | Notes                                                     |
| ------------- | ------- | --------------------------------------------------------- |
| BI-001        | NOT RUN | Live OIDC broker login not executed in this round         |
| BI-002–BI-005 | PASS    | Automated OIDC negative tests                             |
| BI-006–BI-007 | PASS    | Projection / idempotent login tests                       |
| BI-008        | NOT RUN | Second-app projection deferred (no Meeting Canary / P4)   |
| BI-009–BI-010 | PASS    | Resolve/membership reject + reconcile paths covered       |
| BI-011        | NOT RUN | Permission Sets remain app-owned; not exercised cross-app |
| BI-012        | PASS    | Logout revokes this app’s sessions only (unit/service)    |

### Template (TMP)

| ID              | Status  | Notes                            |
| --------------- | ------- | -------------------------------- |
| TMP-001         | PASS    | Template typecheck/lint/build    |
| TMP-002         | PASS    | No Casdoor adapter registered    |
| TMP-003–TMP-008 | NOT RUN | Demo App creation deferred to P4 |

### Deploy (DEP)

| ID              | Status  | Notes                           |
| --------------- | ------- | ------------------------------- |
| DEP-001–DEP-010 | NOT RUN | P7 / server deploy out of scope |

## Artifacts

- App: `packages/apps/app-identity-center` (`@superice/app-identity-center`)
- Plugin: `packages/plugins/app-plugin-enterprise-identity-client`
- Template: `packages/templates/app-template-smc-enterprise`
- Catalog: `deployment/apps.json` → `identity-center`
- Changesets: `identity-center-deployments-and-ui.md`, `enterprise-identity-client.md`, `app-identity-center.md`, `app-template-smc-enterprise.md`

## Explicit non-claims

- No reliable realtime membership revoke (reconcile only).
- Casdoor invitation mail endpoint BLOCKED; account create/link and OIDC client register use Casdoor REST where verified.
- Portal / Meeting production databases and processes were not modified.
- OIDC browser harness login is not Business App login acceptance.
