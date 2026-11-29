# Identity Hub Phase 3 POC evidence

This report records the T07 run of POC-01 through POC-14. Statuses are also written to [docs/engineering/identity-hub/poc-plan.md](../../docs/engineering/identity-hub/poc-plan.md). ADR-001, ADR-002, ADR-003, and ADR-004 stay **Proposed**. Their files were not edited. Casdoor was not called and is not an acceptance item for this round.

## Run

| Field              | Value                                       |
| ------------------ | ------------------------------------------- |
| Date               | 2026-11-30, vitest start 00:41:53 (UTC+8)   |
| Branch             | `feat/v3-enterprise-platform-core`          |
| Code HEAD          | `5096fd04fb9b9ac26a685199ad596258f40efbd1`  |
| Package            | `@nocobase/app-plugin-identity-hub` `0.0.1` |
| Tests actually ran | Yes                                         |

The runner read `DB_HOST`, `DB_PORT`, `DB_USER`, and `DB_PASSWORD` from the repository root `.env`, copied them to `POSTGRES_HOST`, `POSTGRES_PORT`, `POSTGRES_USER`, and `POSTGRES_PASSWORD`, and set `POSTGRES_DATABASE=nocobase_identity_test`. It then deleted every `DB_*` variable and `PROXY_TARGET_URL` in that process, and set `NOCOBASE_TEST_DB_DIALECT=postgres`. The password was not printed. The Hub test helper rejects the process unless that dialect variable is `postgres`.

Command, from the repository root:

```text
node scripts/t07-run-poc.mjs
```

That process ran:

```text
pnpm --filter @nocobase/app-plugin-identity-hub exec vitest run tests/server/t07-poc-evidence.test.ts
```

Vitest summary:

```text
T07_POC_RUNNER dialect=postgres host=192.168.99.164 port=5432 database=nocobase_identity_test user=postgres

 RUN  v4.1.10 D:/git/nocobase/packages/plugins/app-plugin-identity-hub

 Test Files  1 passed (1)
      Tests  1 passed (1)
   Start at  00:41:53
   Duration  3.42s (transform 1.72s, setup 0ms, import 2.15s, tests 1.13s, environment 0ms)
```

The temporary test and runner were removed after this output was captured. They are not part of the product suite. The test called Hub services on a database provisioned by `@nocobase/app-testing` (`createDatabaseTest`), applied the Identity Hub migrations, and printed one JSON evidence array. The file fixture drops that schema when the file ends.

## Database

| Item                            | Value                                                                                                                                     |
| ------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| Host                            | `192.168.99.164`                                                                                                                          |
| Port                            | `5432`                                                                                                                                    |
| Database                        | `nocobase_identity_test`                                                                                                                  |
| Dialect reported by the harness | `postgres`                                                                                                                                |
| `select version()`              | PostgreSQL 16.15 (Ubuntu 16.15-0ubuntu0.24.04.1) on x86_64-pc-linux-gnu, compiled by gcc (Ubuntu 13.3.0-6ubuntu2~24.04.1) 13.3.0, 64-bit  |
| Schema                          | `nbt_0hpvtop_7244_1_1_za4rhq_0`                                                                                                           |
| Employee-number index           | `CREATE UNIQUE INDEX uq_identity_hub_persons_employee_no ON nbt_0hpvtop_7244_1_1_za4rhq_0.identity_hub_persons USING btree (employee_no)` |

`current_database()` returned `nocobase_identity_test`. The index definition is the POC-08 schema evidence: uniqueness is `employee_no` alone.

## Status

| ID     | Status  | Result used for the status                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| ------ | ------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| POC-01 | PASS    | Person `5326d886-4dca-4443-b2b0-1fc212f5222a` stored `active`, version 1, manual identity `9b2a35e4-9135-4e96-acec-cc0f2f9081fc`, subject `poc01-ada`, provider type `manual`. Reread `personId` matched.                                                                                                                                                                                                                                                       |
| POC-02 | NOT RUN | No manual login session.                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| POC-03 | BLOCKED | ADRs stay Proposed. No Broker selection. No IdP or Broker live acceptance.                                                                                                                                                                                                                                                                                                                                                                                      |
| POC-04 | BLOCKED | ADRs stay Proposed. No Broker selection. No IdP or Broker live acceptance.                                                                                                                                                                                                                                                                                                                                                                                      |
| POC-05 | BLOCKED | ADRs stay Proposed. No Broker selection. No IdP or Broker live acceptance.                                                                                                                                                                                                                                                                                                                                                                                      |
| POC-06 | BLOCKED | Casdoor is not an acceptance item this round. Same Broker/IdP block as POC-03.                                                                                                                                                                                                                                                                                                                                                                                  |
| POC-07 | PASS    | Persons `6c461cd4-fcb2-4519-9296-3f569604fbb3` and `ac0ac4b7-6da3-4010-81af-a854cf470008` were not merged. Subjects `subject-ada` and `subject-grace`. `emailMatchIgnored` true. `suggestedPersonId` null.                                                                                                                                                                                                                                                      |
| POC-08 | PARTIAL | Organizations `21b2d252-8fce-44fb-9e72-144164b7fc0e` and `fa26ef7a-40c4-4384-b191-2f32a36eec42`. First person `43f54647-d683-4601-a780-9effc0d50d63` held `E-POC08`. Same-organization create returned `IDENTITY_HUB_DUPLICATE_EMPLOYEE_NO` and conflict `8c7d7537-1276-4bf2-976f-12ed10e01da3`. Cross-organization create returned the same reason and stored no second person. Open `duplicate-employee-no` conflicts: 2. Persons still holding `E-POC08`: 1. |
| POC-09 | PASS    | Person `30e61e0b-5fb3-4677-898b-d587e844bea6`. Resolve before disable: `active`. After disable: status `disabled`, `disabledAt` `2026-11-29T16:41:56.497Z`, resolve reason `IDENTITY_HUB_PERSON_NOT_ACTIVE`.                                                                                                                                                                                                                                                    |
| POC-10 | PASS    | Person `56f0ed3e-0418-49a2-9c71-7ad143e72066`. `poc10-meeting-test` revoked; resolve reason `IDENTITY_HUB_MEMBERSHIP_REVOKED`. `poc10-portal-test` membership `active`; resolve status `active`.                                                                                                                                                                                                                                                                |
| POC-11 | PASS    | Person `68d5ce44-2c9d-4a24-9fe6-ef2c3dea42ca` disabled. Resolve on `poc11-portal-test` and `poc11-meeting-test` both returned `IDENTITY_HUB_PERSON_NOT_ACTIVE`. Both membership-status rows reported `personStatus` `disabled` and membership status `active`.                                                                                                                                                                                                  |
| POC-12 | BLOCKED | ADRs stay Proposed. No Broker selection. No IdP or Broker live acceptance.                                                                                                                                                                                                                                                                                                                                                                                      |
| POC-13 | BLOCKED | ADRs stay Proposed. No Broker selection. No IdP or Broker live acceptance.                                                                                                                                                                                                                                                                                                                                                                                      |
| POC-14 | PASS    | App `poc14-client` reread as `active`. Deployment `poc14-client-test`, `oidcClientId` `poc14-client-test`. `vendorPackageDeclared` false on `@nocobase/app-plugin-identity-hub@0.0.1`.                                                                                                                                                                                                                                                                          |

## What the passing checks exercised

POC-01 created a provider with `providerType` `manual` and a person whose manual identity subject was `poc01-ada`.

POC-07 created two persons with email `shared@example.com`, linked `subject-ada`, previewed `subject-grace`, then linked `subject-grace` to the second person. Issuer on those links was `https://idp.example`.

POC-09, POC-10, and POC-11 used the same example issuer and Hub `resolve` / `memberships.revoke` / `persons.disable`. They did not send a browser login, a token request, or a Broker restart.

POC-14 registered app id `poc14-client` with package name `@example/poc14-client` and created the deployment through `apps.register` and `deployments.create`. Package names on the other scenarios were `@example/poc09-portal`, `@example/poc10-portal`, `@example/poc10-meeting`, `@example/poc11-portal`, and `@example/poc11-meeting`, because the Hub unique-constrains `packageName`.

## Limits

The schema was private to this vitest file and is dropped by the database test fixture. These `personId` values are evidence of the run, not rows to look up later in `nocobase_identity_test`.

POC-08 refuses a duplicate and opens a conflict. It still applies that rule globally. Organization-scoped uniqueness is the T08 migration (`employeeNoScopeKey`), which is not in this code HEAD.

POC-09 and POC-11 prove the Hub resolve gate. They do not prove a live identity provider rejecting a password or a token.

POC-11 leaves the membership row status at `active`. Clients learn the global disable from `personStatus` and from a failed resolve.

POC-14 proves Hub registration without a vendor plugin declaration. It does not prove a running Portal or Meeting process completing a login through that client.

POC-02 was left NOT RUN. POC-03, POC-04, POC-05, POC-06, POC-12, and POC-13 are BLOCKED for the policy reason above. No production database was migrated.
