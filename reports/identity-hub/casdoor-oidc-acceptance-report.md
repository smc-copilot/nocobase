# Casdoor OIDC acceptance report

This report records the Identity Hub Casdoor OIDC round on branch `feat/v3-enterprise-identity-hub`. Results below come from commands re-run on 2026-11-29 against PostgreSQL database `nocobase_identity_test` on the plan host. The business database `nocobase3` was not used.

## Commits

| Stage | SHA                                        |
| ----- | ------------------------------------------ |
| A     | `52f32a44e2debacf4b02d514410b3619c732d400` |
| B     | `582cedd2a70c27c6c0507ceda3f84c366e207fda` |
| C     | `5d94a1cbd486f1a974e81b503ada530d986baf00` |
| D     | `6112424b76d652154bfff23d2b941c40a710aac0` |

A later commit may refresh only this report after Stage D; that SHA is not listed above so the Stage D row stays stable.

## PostgreSQL

The harness printed `PostgreSQL 16.15 (Ubuntu 16.15-0ubuntu0.24.04.1) on x86_64-pc-linux-gnu, compiled by gcc (Ubuntu 13.3.0-6ubuntu2~24.04.1) 13.3.0, 64-bit`.

Host `192.168.99.164`, port `5432`, database `nocobase_identity_test`. Credentials came from the root `.env` TEST DATABASE block.

## Casdoor discovery

Live discovery against `http://ai.superic.com:8000/.well-known/openid-configuration` returned the following. No client secret is included.

| Field                       | Value                                                     |
| --------------------------- | --------------------------------------------------------- |
| Issuer                      | `http://ai.superic.com:8000`                              |
| ID token signing algorithms | RS256, RS512, ES256, ES384, ES512                         |
| Token endpoint auth methods | client_secret_basic, client_secret_post, private_key_jwt  |
| Authorization endpoint      | `http://ai.superic.com:8000/login/oauth/authorize`        |
| Token endpoint              | `http://ai.superic.com:8000/api/login/oauth/access_token` |
| JWKS URI                    | `http://ai.superic.com:8000/.well-known/jwks`             |
| JWKS key count              | 1                                                         |
| Adapter health              | ok, detail `discovery`                                    |

The acceptance list has no OIDC-009.

## Results

| ID       | Result | Evidence                                                                                                                                                                                                                                                   |
| -------- | ------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| PG-001   | PASS   | `postgres-harness.test.ts` reported dialect `postgres`.                                                                                                                                                                                                    |
| PG-002   | PASS   | Same file printed the PostgreSQL 16.15 version string above.                                                                                                                                                                                               |
| PG-003   | PASS   | `migrations.test.ts` applied both Identity Hub migrations.                                                                                                                                                                                                 |
| PG-004   | PASS   | Same tests rolled the migrations back.                                                                                                                                                                                                                     |
| PG-005   | PASS   | Same tests applied the migrations again.                                                                                                                                                                                                                   |
| PG-006   | PASS   | `oidc-flow-resolve.test.ts` concurrent first login left one identity.                                                                                                                                                                                      |
| PG-007   | PASS   | Same concurrent test left one person.                                                                                                                                                                                                                      |
| PG-008   | PASS   | Same file forced an audit failure and found no person row.                                                                                                                                                                                                 |
| PG-009   | PASS   | First-login test read `verifiedAt` and `lastAuthenticatedAt` back as timestamps. Migration checks cover JSON columns.                                                                                                                                      |
| PG-010   | PASS   | `postgres-harness.test.ts` gave two provisions different schemas.                                                                                                                                                                                          |
| OIDC-001 | PASS   | Live discovery HTTP response was ok.                                                                                                                                                                                                                       |
| OIDC-002 | PASS   | Discovery issuer equaled `http://ai.superic.com:8000`.                                                                                                                                                                                                     |
| OIDC-003 | PASS   | Authorization endpoint returned an HTTP status below 500.                                                                                                                                                                                                  |
| OIDC-004 | PASS   | Token endpoint returned an HTTP status below 500 without a client secret in the request.                                                                                                                                                                   |
| OIDC-005 | PASS   | JWKS returned one key.                                                                                                                                                                                                                                     |
| OIDC-006 | PASS   | `OidcAdapter.healthCheck` returned ok with detail `discovery`. The HTTP route `identityHubTestProvider` was not called.                                                                                                                                    |
| OIDC-007 | PASS   | Authorization URL and provider list JSON did not contain the client secret.                                                                                                                                                                                |
| OIDC-008 | PASS   | A client configured with issuer `http://issuer.invalid` was rejected for issuer mismatch.                                                                                                                                                                  |
| OIDC-010 | PASS   | Browser harness at `http://app.superic.com:13100/`; callback `/identityHub/callback/casdoor`; person `5df2eae2-0aa6-4711-bbfc-99cc094a31d1` (`firstLogin: true`, 2026-11-29T01:49:55Z). Issuer fp `40b1a3eb...2b92fe56`, subject fp `c94f7074...c6c58794`. |
| OIDC-011 | PASS   | Same browser callback completed PKCE S256 code exchange (`client_secret_post`) and ID token verify; result in `.harness-last-oidc-result.json`.                                                                                                            |
| OIDC-012 | PASS   | Callback with an unknown state was rejected before the token endpoint.                                                                                                                                                                                     |
| OIDC-013 | PASS   | A second callback with the same state was rejected.                                                                                                                                                                                                        |
| OIDC-014 | PASS   | `verifyIdToken` rejected a nonce mismatch.                                                                                                                                                                                                                 |
| OIDC-015 | PASS   | The consumed transaction cannot present the same nonce again.                                                                                                                                                                                              |
| OIDC-016 | PASS   | A token signed by a different key was rejected.                                                                                                                                                                                                            |
| OIDC-017 | PASS   | `alg=none` was rejected.                                                                                                                                                                                                                                   |
| OIDC-018 | PASS   | The wrong issuer was rejected.                                                                                                                                                                                                                             |
| OIDC-019 | PASS   | The wrong audience was rejected.                                                                                                                                                                                                                           |
| OIDC-020 | PASS   | The wrong `azp` on a multi-audience token was rejected.                                                                                                                                                                                                    |
| OIDC-021 | PASS   | An expired token was rejected.                                                                                                                                                                                                                             |
| OIDC-022 | PASS   | A token without `exp` was rejected.                                                                                                                                                                                                                        |
| OIDC-023 | PASS   | A token without `iat` was rejected.                                                                                                                                                                                                                        |
| OIDC-024 | PASS   | A token without `sub` was rejected.                                                                                                                                                                                                                        |
| OIDC-025 | PASS   | The same authorization code was rejected on the second callback. The token endpoint was called once.                                                                                                                                                       |
| OIDC-026 | PASS   | The JWKS cache refreshed once for an unknown `kid` and then verified the token. Casdoor's signing key was not rotated in its admin console.                                                                                                                |
| OIDC-027 | PASS   | Discovery against `http://127.0.0.1:9` failed with `IDENTITY_HUB_OIDC_NETWORK`.                                                                                                                                                                            |
| IAM-001  | PASS   | First resolve created one person.                                                                                                                                                                                                                          |
| IAM-002  | PASS   | That person has one OIDC identity.                                                                                                                                                                                                                         |
| IAM-003  | PASS   | The second resolve returned the same person id and `firstLogin: false`.                                                                                                                                                                                    |
| IAM-004  | PASS   | Two subjects with one email created two persons.                                                                                                                                                                                                           |
| IAM-005  | PASS   | Two concurrent resolves created one person.                                                                                                                                                                                                                |
| IAM-006  | PASS   | A subject outside the admission policy created no person.                                                                                                                                                                                                  |
| IAM-007  | PASS   | Disabled and archived persons were rejected.                                                                                                                                                                                                               |
| IAM-008  | PASS   | A disabled provider was rejected and created no person.                                                                                                                                                                                                    |
| IAM-009  | PASS   | An audit failure inside the create transaction left no person and no identity.                                                                                                                                                                             |
| IAM-010  | PASS   | Audit JSON did not contain the token or secret strings planted in the claims.                                                                                                                                                                              |

## Browser cases

OIDC-010 and OIDC-011 passed on 2026-11-29 via the domain harness (not Portal/Meeting).

Harness:

- Local URL: `http://app.superic.com:13100/`
- Casdoor redirect URI (must be listed on Application `admin/nocobase`): `http://app.superic.com:13100/identityHub/callback/casdoor`
- Start command: `pnpm --filter @nocobase/app-plugin-identity-hub oidc:browser-harness`
- Postgres: `192.168.99.164:5432/nocobase_identity_test`
- Token endpoint auth: `client_secret_post` (Casdoor Application client secret from project `.env`; harness forces Casdoor/Postgres keys from `.env` over a polluted parent shell)
- Provider id: `casdoor` (path segment under `/identityHub/callback/:providerId`)
- Admission for this browser round: `allowSubjects=*` (Casdoor `sub` is typically `organization/name`; override with `CASDOOR_TEST_ALLOW_SUBJECTS`)
- DNS/hosts for `app.superic.com` resolved to the host running the harness (listen `0.0.0.0:13100`)
- Evidence file: `packages/plugins/app-plugin-identity-hub/.harness-last-oidc-result.json` (`oidc010`/`oidc011` PASS; no tokens or secrets)
- Note: `firstLogin: true` for person `5df2eae2-...` is expected after renaming the provider id to `casdoor`; the earlier `abb7e0c1-...` row belonged to the previous provider id.

## Conclusion

Casdoor connected as standard OIDC Provider to Identity Hub; browser Auth Code + PKCE and automated suites pass for auth validation, subject verification, Person mapping, and PostgreSQL persistence.
