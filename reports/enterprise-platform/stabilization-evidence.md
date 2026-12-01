# Stabilization evidence (STAB-01..10)

Branch `fix/v3-enterprise-deployment-stabilization`. `git rev-parse HEAD` at write time is `de0d361f4dc10ee1335584e8b1daf5d45587dd2d`. That SHA is the parent of the commit that adds this report, `scripts/stabilization-e2e.mjs`, and `.github/workflows/v3-enterprise-deployment-stabilization.yml`.

Stabilization Gate is **NOT PASS**. M1 is not unlocked.

No row below is PASS. Code landed for STAB-01..08 means the implementation commits are on this branch. Gate evidence stays BLOCKED because this workspace has no Docker Host, no trusted GitHub Actions OIDC issuer for the Gate, no pre-production E2E topology, no 10k pressure run, and no required check claimed green.

## STAB-01..10

| Item    | Code status                                                                                                                                                                                                                                                                            | Evidence |
| ------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- |
| STAB-01 | Landed in `70a4ce67d1` (pending Binding activates only after verified first-deploy success)                                                                                                                                                                                            | BLOCKED  |
| STAB-02 | Landed in `597ea46795` (two-phase admission, no self-approve, execution bound to lease generation)                                                                                                                                                                                     | BLOCKED  |
| STAB-03 | Landed in `3421c75573` (rollback gate and source/target audit fields)                                                                                                                                                                                                                  | BLOCKED  |
| STAB-04 | Landed in `4fe102ee0f` (leaseGeneration fencing). Dual-connection coverage is in the package tests and is not recorded as Gate PASS here                                                                                                                                               | BLOCKED  |
| STAB-05 | Landed in `52d449054b` (dueAt predicate and SKIP LOCKED fairness). 10k pressure was not run                                                                                                                                                                                            | BLOCKED  |
| STAB-06 | Landed in `6998d5df25` (safe retry creates a new Attempt; UNKNOWN is not an ordinary retry)                                                                                                                                                                                            | BLOCKED  |
| STAB-07 | Landed in `b4921294a3` (authoritative host observation and reconcile API). Real Host dual-artifact consistency was not observed                                                                                                                                                        | BLOCKED  |
| STAB-08 | Landed in `de0d361f4d` (trust policy object; ephemeral self-verify is not PASS). Trusted GHA OIDC positive verification was not run                                                                                                                                                    | BLOCKED  |
| STAB-09 | Harness only: `scripts/stabilization-e2e.mjs` prints E01–E14 and exits nonzero while Control, Worker, Identity Hub, PostgreSQL, or Host Docker is missing                                                                                                                              | BLOCKED  |
| STAB-10 | Workflow skeleton: `.github/workflows/v3-enterprise-deployment-stabilization.yml`. quality, unit-contract, and integration-db-http run on `develop/v3.0.2` push/PR and on dispatch. build-attest, identity-verify, integration-e2e, and acceptance-report are dispatch-only and exit 1 | BLOCKED  |

## BLOCKED reasons

- No Docker Host is available for Gate evidence on the machine that wrote this report.
- No trusted GitHub Actions OIDC issuer, repository, workflow, and ref are configured for the Gate. The stabilization workflow does not request `id-token` and does not treat a same-job ephemeral key as PASS.
- No pre-production E2E topology is up: Control + Worker + Identity Hub + PostgreSQL + Host Docker.
- 10k outbox pressure was not run.
- Required checks are not claimed green. `acceptance-report` writes BLOCKED and exits 1. A green lint, typecheck, or Vitest job is not Stabilization Gate PASS.

## What this commit does not claim

`node scripts/stabilization-e2e.mjs` is expected to print BLOCKED and exit nonzero until that topology exists, and it still exits nonzero when the variables are set because E01–E14 are stubs. The workflow has no `continue-on-error` and no `|| true`. M1 stays locked while the Gate is NOT PASS.
