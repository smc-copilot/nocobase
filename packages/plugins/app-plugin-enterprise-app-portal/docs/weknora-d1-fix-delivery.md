# WeKnora D1-FIX delivery note

PRD: PORTAL-WEKNORA-D1-FIX PRD V1.0 (2026-12-04).

Starting SHA (reviewed D1 implementation / `feat/portal-weknora-d1-baseline` tip): `2f5dc92c27417702cf1fdd51cf7617e99adc292e`.

Fix branch: `fix/portal-weknora-d1`. Fix HEAD is the tip of that branch after this delivery. Product baseline `develop/v3.0.2` at `4feba84a7137f8968297513d9e5d777c8e391086` was not modified, merged, force-pushed, or deployed.

This note is G1 (code and local isolation tests). It is not a live WeKnora v0.9.0 compatibility result (G2) and not a browser E2E result (G3). Isolation mocks must not be treated as live compatibility.

## Allowed-path change list

All product code is inside PRD section 14.2.

`packages/plugins/app-plugin-enterprise-app-portal/`

- `server/services/weknora/native-contracts.ts`, `probe-tenant.ts`, `identity.ts`
- `server/services/weknora/http-client.ts`, `credentials.ts`, `url-guard.ts`, `capability-checks.ts`, `instance-store.ts`, `instance-service.ts`
- `server/routes/weknora.ts`, `server/routes/schemas.ts`
- `database/migrations/enterprise_app_portal_202612040001_weknora_d1_fix.ts` (append-only; `enterprise_app_portal_202612030001_weknora_instances` was not edited)
- tests under `tests/server/` and `tests/database/`
- this delivery note

`packages/apps/app-enterprise-portal/`

- `client/pages/settings/portal-weknora.tsx`, `portal-weknora-model.ts`
- `client/locales/en-US.ts`, `client/locales/zh-CN.ts`
- `tests/client/portal-weknora.test.tsx`

`.changeset/portal-weknora-d1-fix.md` covers both publishable packages.

## D1-FIX items

| Id     | Change                                                                                  |
| ------ | --------------------------------------------------------------------------------------- |
| FIX-01 | Platform keys use `X-API-Key`; user sessions use a private Bearer access token          |
| FIX-02 | Login token is extracted from the raw body before redaction; `[redacted]` is never sent |
| FIX-03 | Each endpoint validates its native envelope; HTTP 200 HTML/empty JSON is a mismatch     |
| FIX-04 | Saved `probeTenantId` is an opaque string; space-level reads send `X-Tenant-ID`         |
| FIX-05 | Version evidence is `GET /api/v1/system/info` via an authorized user session            |
| FIX-06 | Confirmed identity is persisted separately; ordinary save cannot confirm drift          |
| FIX-07 | URL normalize is origin + mount prefix, stripping one trailing `/api/v1`                |
| FIX-08 | Credentialed outbound re-checks allowlist, confirmation, refs, and space scope          |
| FIX-09 | Config update succeeds only when the revision-conditioned update changes one row        |
| FIX-10 | Omitted fields keep current values; `disableManagement` is local and revision-guarded   |
| FIX-11 | Capability records pin context at start and distinguish current/stale/superseded        |
| FIX-12 | Instance page binds drafts and results to the selected instance and request generation  |
| FIX-13 | Local disable works on drifted managed records and does not roll back remote resources  |
| FIX-14 | Missing or failed principals continue independently; no silent privilege swap           |

## Baseline protection (BL-01–BL-10)

No Casdoor, Identity Hub, Octop, WeKnora v0.9.0 source, already-merged baseline migrations, NocoBase templates/framework, or existing permission IDs were changed. `enterpriseAppPortal.weknora` view and connectionConfig are reused and not granted to everyone. Connection checks may log in for native reads; they do not create or modify business resources.

## Rollback

Turn off management writes locally (`POST .../disableManagement` or `managementEnabled=false`). Do not change Casdoor or Octop.

## Isolation

Capability, HTTP, identity, page, concurrency, and migration tests in this package are isolation tests. They are not a live WeKnora, Casdoor, or Octop integration success. Existing local PostgreSQL secrets were not overwritten and examples were not defaulted back to SQLite.
