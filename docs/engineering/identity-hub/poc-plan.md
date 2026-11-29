# IAM POC record (POC-01 through POC-14)

| Field       | Value                                                               |
| ----------- | ------------------------------------------------------------------- |
| Status      | Partial Hub evidence. ADRs remain Proposed.                         |
| Date        | 2026-11-30                                                          |
| Branch      | `feat/v3-enterprise-platform-core`                                  |
| Code HEAD   | `5096fd04fb9b9ac26a685199ad596258f40efbd1`                          |
| Package     | `@nocobase/app-plugin-identity-hub` `0.0.1`                         |
| PRD         | Identity Hub PRD 17.5 and 18.2; Enterprise Platform PRD Phase 3 T07 |
| ADR-001–004 | Proposed. This record does not change that status.                  |

The 2026-11-28 record on `feat/v3-enterprise-identity-hub` had no PASS. This file replaces those statuses with the 2026-11-30 Phase 3 run. Full excerpts, the database target, and the vitest summary are in [reports/enterprise-platform/identity-poc-report.md](../../../reports/enterprise-platform/identity-poc-report.md).

Casdoor is not an acceptance item for this round. The test did not call Casdoor, LDAP, Keycloak, Authentik, or any other live identity provider. No Broker was selected or restarted.

## Environment

| Item           | Value                                                                                 |
| -------------- | ------------------------------------------------------------------------------------- |
| Dialect        | PostgreSQL, selected by `NOCOBASE_TEST_DB_DIALECT=postgres`                           |
| Server         | `192.168.99.164:5432`                                                                 |
| Database       | `nocobase_identity_test`                                                              |
| Server version | PostgreSQL 16.15 (Ubuntu 16.15-0ubuntu0.24.04.1)                                      |
| Isolation      | Private schema `nbt_0hpvtop_7244_1_1_za4rhq_0`, dropped when the vitest file finished |
| Parent `DB_*`  | Cleared before the test process, including any injected `DB_DIALECT`                  |
| Runner result  | Vitest 4.1.10, 1 file, 1 test, passed, 3.42s, started 00:41:53 local (UTC+8)          |

## Results

| ID     | Scenario                      | Expected                                                                        | Status  | Evidence notes                                                                                                                                                                                                                                                                                                              |
| ------ | ----------------------------- | ------------------------------------------------------------------------------- | ------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| POC-01 | Create a person by hand       | A stable Person is stored                                                       | PASS    | Hub `persons.create` with a manual identity stored `personId` `5326d886-4dca-4443-b2b0-1fc212f5222a`, status `active`, version 1, subject `poc01-ada`. A reread returned the same `personId`.                                                                                                                               |
| POC-02 | Manual login                  | The same Person is recognized                                                   | NOT RUN | This round called Hub administration and resolve APIs. It did not open a manual login session.                                                                                                                                                                                                                              |
| POC-03 | LDAP login                    | An existing Person is recognized or linked                                      | BLOCKED | ADRs stay Proposed. No Broker selection. No IdP or Broker live acceptance.                                                                                                                                                                                                                                                  |
| POC-04 | OIDC Provider A login         | A Person is recognized                                                          | BLOCKED | ADRs stay Proposed. No Broker selection. No IdP or Broker live acceptance.                                                                                                                                                                                                                                                  |
| POC-05 | OIDC Provider B login         | The same Person can be linked                                                   | BLOCKED | ADRs stay Proposed. No Broker selection. No IdP or Broker live acceptance.                                                                                                                                                                                                                                                  |
| POC-06 | Casdoor login                 | Casdoor, as an optional source, resolves the same Person                        | BLOCKED | Casdoor is not an acceptance item this round. ADRs stay Proposed. No Broker selection. No IdP or Broker live acceptance.                                                                                                                                                                                                    |
| POC-07 | Same email, different subject | The two subjects are not auto-merged                                            | PASS    | Two persons (`6c461cd4-fcb2-4519-9296-3f569604fbb3`, `ac0ac4b7-6da3-4010-81af-a854cf470008`) kept separate subjects `subject-ada` and `subject-grace` with email `shared@example.com`. Link preview set `emailMatchIgnored` true and `suggestedPersonId` null.                                                              |
| POC-08 | Duplicate employee number     | Automatic match is refused and a conflict is opened, scoped to the organization | PARTIAL | Same-organization duplicate `E-POC08` returned `IDENTITY_HUB_DUPLICATE_EMPLOYEE_NO` and opened conflict `8c7d7537-1276-4bf2-976f-12ed10e01da3`. The other organization received the same refusal. The live unique index is global: `uq_identity_hub_persons_employee_no` on `employee_no` alone. Organization scope is T08. |
| POC-09 | Disable a Person              | New login is refused                                                            | PASS    | Resolve succeeded while the person was active, then `persons.disable` set status `disabled`. The next resolve returned `IDENTITY_HUB_PERSON_NOT_ACTIVE`. This is the Hub resolve gate. No live IdP login was sent.                                                                                                          |
| POC-10 | Revoke one App Membership     | Only the target deployment refuses access                                       | PASS    | Revoke on `poc10-meeting-test` left that membership `revoked` and resolve returned `IDENTITY_HUB_MEMBERSHIP_REVOKED`. `poc10-portal-test` stayed `active` and resolve returned `active`.                                                                                                                                    |
| POC-11 | Disable the Person globally   | Every deployment loses access                                                   | PASS    | After one disable, resolve on `poc11-portal-test` and `poc11-meeting-test` both returned `IDENTITY_HUB_PERSON_NOT_ACTIVE`. Membership-status on both rows reported `personStatus` `disabled`. The membership row status stayed `active`; the global gate is person status. No live Broker session was revoked.              |
| POC-12 | Restart the Broker            | Person mapping and auth configuration come back                                 | BLOCKED | ADRs stay Proposed. No Broker selection. No IdP or Broker live acceptance.                                                                                                                                                                                                                                                  |
| POC-13 | One identity provider is down | Other providers still authenticate                                              | BLOCKED | ADRs stay Proposed. No Broker selection. No IdP or Broker live acceptance.                                                                                                                                                                                                                                                  |
| POC-14 | Register an app client        | Registration completes without a vendor identity plugin                         | PASS    | Hub `apps.register` stored `poc14-client` (`active`) and deployment `poc14-client-test` with `oidcClientId` `poc14-client-test`. The Hub manifest declares no Casdoor package. A business app did not complete a live client connection in this run.                                                                        |

## Limits

Secrets, passwords, authorization codes, and access tokens are absent from this record. The rows above lived in a schema the test fixture drops at the end of the file. Passing Hub resolve checks does not accept ADR-001 through ADR-004 and does not exit P1. Production IAM migration stays out of scope while those ADRs are Proposed.
