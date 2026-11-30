# Stabilization S0 mapping (code-reachable / evidence BLOCKED)

Branch `fix/v3-enterprise-deployment-stabilization`. Baseline after FF-merge of closure `392e994cd1` into `develop/v3.0.2`. Scope: Stabilization PRD STAB-01..10 product code; real Host / trusted GHA / E2E / 10k pressure / required-check green stay **BLOCKED**. Stabilization Gate remains **NOT PASS**. M1 not unlocked.

## Object map (closure → PRD)

| PRD logical object | Existing home                                                 | Key identifiers                                                                         |
| ------------------ | ------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| Binding            | `enterpriseDeploymentBindings`                                | `bindingId`, `hubDeploymentId`, `status` pending\|active\|…, pointers to add this round |
| Admission decision | `identityHubAdmissionDecisions`                               | `decisionId`, `operationId`, `bindingId`, `expiresAt`, TTL 5m                           |
| Deployment Attempt | `enterpriseDeploymentOperations`                              | `operationId`, `state`, `leasedBy`, `leaseExpiresAt`                                    |
| Execution Lease    | same operations row                                           | needs `leaseGeneration` this round                                                      |
| Hub sync Outbox    | `enterpriseDeploymentHubSyncOutbox`                           | not the execution-intent queue; fairness fix this round                                 |
| Host observation   | Hub `runtime*` on `identityHubAppDeployments` + PUT writeback | must stop inventing hostId from `hostScopeId`                                           |
| Attestation        | `build-attestation.ts` Ed25519 + env PEM                      | trust policy object this round; real GHA PASS BLOCKED                                   |
| Releases lifecycle | `@nocobase/app-plugin-releases` + ManagedOperationGate        | deploy/rollback/start/stop/restart                                                      |
| Control UI         | `app-template-smc-control` `/enterprise-deployments`          | list/detail present                                                                     |

## Closure already covers (not re-built)

BIND hub snapshot, publishers/`allows`, admission TTL columns, executor+worker lease columns, hub sync outbox, runtime PUT, Control pages, ephemeral attestation workflow (not Gate evidence).

## Gaps this round closes in code

STAB-01 activate on verified success; STAB-02 two-phase + no self-approve + lease-bound EXECUTION_ALLOWED; STAB-03 rollback gate; STAB-04 fencing token; STAB-05 dueAt SKIP LOCKED; STAB-06 new Attempt rows; STAB-07 authoritative host observation + reconcile; STAB-08 trust policy; STAB-09/10 harnesses that fail-closed with BLOCKED.

## BLOCKED evidence (explicit)

| Item                                        | Reason                                                |
| ------------------------------------------- | ----------------------------------------------------- |
| Real Host health / dual-artifact writeback  | No Docker Host on this Windows workspace              |
| Dual OS-process + Host change count = 1     | Needs pre-prod topology                               |
| Trusted GHA OIDC / Hub verify positive path | No pre-trusted issuer wired for Gate                  |
| STAB-09 E01–E14                             | Needs Control+Worker+Hub+Postgres+Host Docker         |
| 10k outbox pressure                         | CI capacity / pre-prod                                |
| Required checks green                       | Must not fake-green; Gate stays failed until pre-prod |
