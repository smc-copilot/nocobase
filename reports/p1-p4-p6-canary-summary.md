# P1 close + Meeting Canary + Demo App summary

**Date:** 2026-11-29  
**Branch:** `feat/v3-enterprise-identity-hub`  
**Public hosts:** Identity Center `http://127.0.0.1:13010/main/`; Meeting `http://app.superic.com:13000/main/` (hosts → 127.0.0.1); Demo `http://app.superic.com:13020/main/`

## Deliverables

| Item | Status |
| --- | --- |
| Identity Center DB/role + `config.yml`/`.env` | Done (gitignored) |
| UC-001–014 | PASS — `reports/identity-center-uc-acceptance.md` |
| Meeting `enterpriseIdentityClient` + OA LTPA kept | Done |
| Casdoor independent clients `meeting-local` / `enterprise-demo-local` | Done (`register-client`) |
| Meeting OIDC canary | PASS — `reports/meeting-local-identity-canary.md` |
| `app-enterprise-demo` + catalog `enterprise-demo` | Done |
| Dual-app SSO + Person disable reject + reconcile docs | PASS in canary report |
| Changesets | Meeting, Demo, Hub Casdoor scopes patch |

## Explicit non-claims

- No realtime membership revoke; reconcile only.
- Remote 18089 / 8088 / 8089 untouched.
- Secrets stay in local `.env` / `.local-canary-secrets.json` only.
