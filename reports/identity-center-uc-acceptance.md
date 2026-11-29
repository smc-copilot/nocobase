# Identity Center UC acceptance

**Date:** 2026-11-29T07:24:25.826Z
**Local URL:** http://127.0.0.1:13010/main/
**Healthz:** http://127.0.0.1:13010/main/api/healthz

| ID | Status | Notes |
| --- | --- | --- |
| UC-001 | PASS | healthz 200; Local http://127.0.0.1:13010/main/ |
| UC-008 | PASS | orgId=19935455-5de6-48c8-9385-1d125a9b4faa |
| UC-009 | PASS | departmentId=02b78a29-927c-41e4-9935-506a7f872855 |
| PROVIDER | PASS | casdoor provider created |
| UC-002 | PASS | personId=3034164d-2a88-4120-8b2d-f7371b44de33 version=1 |
| UC-003 | PASS | version 1 -> 2 |
| UC-004 | PASS | status=disabled |
| UC-005 | PASS | identities=1 |
| UC-006 | PASS | preview=200 identityId=3f18d388-1819-4976-a695-ddc7b2ad0b22 |
| UC-007 | PASS | unlink + relink for canary |
| UC-010 | PASS | apps=enterprise-demo,meeting |
| UC-011 | PASS | meeting-local + enterprise-demo-local registered |
| API-KEY | PASS | deployment keys minted (local secrets only) |
| UC-012 | PASS | granted meeting-local + enterprise-demo-local |
| UC-013 | PASS | revoked meeting-local; enterprise-demo-local membership intact |
| UC-014 | PASS | events=20 hasActor=true |

## Method

Seeded admin session via Better Auth username sign-in; Hub HTTP APIs exercised against the live Identity Center process. Deployment API keys and Casdoor subject are stored only under `packages/apps/app-identity-center/.local-canary-secrets.json` (gitignored).

## Non-claims

- UI browser clicks were not separately recorded; API coverage maps to UC-002–014 behaviours in PRD §9.1.
- Casdoor `register-client` and live OIDC browser login are covered in Meeting/Demo canary steps.
