# Meeting local identity canary

**Date:** 2026-11-29T07:59:07.556Z
**Meeting Local:** http://app.superic.com:13000/main/
**Enterprise Demo Local:** http://app.superic.com:13020/main/
**Identity Center:** http://127.0.0.1:13010/main/
**personId:** 3034164d-2a88-4120-8b2d-f7371b44de33
**casdoorSubject:** 64626ae4-f94a-44f1-8cce-7351e94a20c1

| Check | Status | Notes |
| --- | --- | --- |
| MEETING-OIDC-LOGIN | PASS | returned http://app.superic.com:13000/main |
| MEETING-ME | PASS | personId=3034164d-2a88-4120-8b2d-f7371b44de33 localUserId=400377711165440 |
| DEMO-OIDC-SSO | PASS | re-auth then http://app.superic.com:13020/main |
| DEMO-ME | PASS | personId=3034164d-2a88-4120-8b2d-f7371b44de33 localUserId=400378078167040 |
| SSO-DUAL-APP | PASS | same personId; meeting local=400377711165440 demo local=400378078167040 |
| OA-LTPA-SEPARATE | PASS | MEETING_OA_SSO_ENABLED=false; OIDC via enterpriseIdentityClient; CASDOOR_* empty |
| MEMBERSHIP-REVOKE | PASS | revoke=200 resolve=400 |
| PERSON-DISABLE-REJECT | PASS | m=400 d=400 |
| RECONCILE-DOCUMENTED | PASS | Not realtime revoke. Manual POST /api/identityClient/reconcile. reconcile 200 {"data":{"checked":1,"active":0,"revoked":1}} |

## Hosts

Casdoor redirect URIs and `APP_PUBLIC_ORIGIN` use `app.superic.com` (hosts → 127.0.0.1).

## Plan B3 / D mapping

- OIDC login + me + AppUserBinding: MEETING-ME / DEMO-ME
- Dual-app SSO: SSO-DUAL-APP / DEMO-OIDC-SSO
- OA LTPA separate: OA-LTPA-SEPARATE
- Membership revoke / Person disable new Resolve: MEMBERSHIP-REVOKE / PERSON-DISABLE-REJECT
- Existing sessions: RECONCILE-DOCUMENTED (no realtime claim)
