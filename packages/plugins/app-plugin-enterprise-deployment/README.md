# Enterprise deployment

Control-plane orchestration for a logical application in one release environment. The plugin stores bindings and operations. It asks the Releases plugin to read environments and release applications, and it asks the Identity Hub ControlBridge when that bridge is configured.

Create a binding with `POST /api/enterpriseDeployment/bindings`. The response is `202` and an operation. `hostScopeId` is the environment driver and is never taken from the client. Omit `releaseAppId` to allocate one through Releases.

`POST /api/enterpriseDeployment/bindings/:bindingId/adopt` with `dryRun: true` returns `200` and writes nothing. A confirmed adopt in this slice records a `needsReview` operation and does not mark the binding managed. Lifecycle operations (`deploy`, `upgrade`, and the other types) are recorded as `needsReview` with reason `EXECUTION_DEFERRED` until a later slice executes them.

The same `Idempotency-Key` and payload returns the original operation. The same key with a different payload is `409`. Writes that name `expectedRevision` use compare-and-swap against `lifecycleRevision`. A binding has at most one operation in `pending`, `running`, or `waitingApproval`.

Hub reads use `ENTERPRISE_DEPLOYMENT_HUB_URL` and `ENTERPRISE_DEPLOYMENT_HUB_REGISTRY_READ_KEY` (falling back to `ENTERPRISE_DEPLOYMENT_HUB_BRIDGE_KEY`). The key is sent as `x-identity-hub-control-bridge-key`. It is not a user session and not a deployment key. Enterprise mode requires `hubDeploymentId`. Control reads the Hub application and that deployment, checks the configured environment map, and stores `hubDeploymentId`, `hubEnvironment`, and `hubPolicySnapshot`. An unconfigured Hub fails that create. Local mode may still record `logicalAppValidation: local-only` when the Hub is unset, unless `ENTERPRISE_DEPLOYMENT_HUB_REQUIRED` is `true` or `1`.

`PUT /api/identityHub/controlBridge/deployments/:deploymentId` is not called yet.
