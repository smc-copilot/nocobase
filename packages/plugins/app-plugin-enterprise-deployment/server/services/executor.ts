import { randomUUID } from 'node:crypto';

import type { DatabaseConnection, DatabaseManager } from '@nocobase/db';

import { deploymentError } from '../errors.js';
import {
  ACTIVE_OPERATION_STATES,
  canTransition,
  inferSideEffectState,
  isOrdinaryRetryable,
  type HubPolicySnapshot,
  type OperationState,
  type OperationView,
  type SideEffectState,
} from '../model.js';
import {
  iso,
  isoOrNull,
  readJson,
  text,
  textOrNull,
  toDate,
  toDateOrNull,
  toInt,
  writeJson,
} from '../rows.js';
import { tables } from '../tables.js';
import type { EnterpriseDeploymentAccess } from '../tokens.js';
import {
  assembleAdmissionInput,
  type AdmissionEvidence,
} from './admission-facts.js';
import { HubSyncOutbox } from './outbox.js';
import {
  evaluateRollbackGate,
  migrationCompatibilityFromManifest,
  type MigrationCompatibility,
} from './rollback-gate.js';
import {
  authoritativeHostId,
  mapHostResult,
  observationSupportsSuccess,
  observedText,
  sanitizeErrorMessage,
  shouldWriteBack,
  type OperationOutcome,
  type RuntimeWritebackDraft,
} from './runtime-snapshot.js';
import type {
  AdmissionDecisionSnapshot,
  EvaluateAdmissionRequest,
  HubDeploymentView,
  HubRegistryPort,
  ReleaseDeploymentSnapshot,
  ReleaseRuntimeSnapshot,
  ReleasesPort,
} from './ports.js';

const LEASE_TTL_MS = 60_000;
const BACKOFF_BASE_MS = 5_000;
const BACKOFF_CAP_MS = 5 * 60_000;

const OPENABLE = [
  'pending',
  'running',
  'waitingApproval',
  'needsReview',
] as const;
const TERMINAL = new Set<OperationState>(['succeeded', 'failed', 'cancelled']);

interface OperationRecord {
  readonly operationId: string;
  readonly bindingId: string;
  readonly type: string;
  readonly state: OperationState;
  readonly step: string;
  readonly attempt: number;
  readonly externalRefs: Record<string, unknown>;
  readonly lastErrorReason: string | null;
  readonly actorId: string | null;
  readonly traceId: string;
  readonly nextAttemptAt: Date | null;
  readonly createdAt: Date;
  readonly finishedAt: Date | null;
  readonly leasedBy: string | null;
  readonly leaseExpiresAt: Date | null;
  /** Monotonic fencing token. Acquire increments it; stale writers must match it. */
  readonly leaseGeneration: number;
  readonly desiredRevision: number;
}

interface BindingRecord {
  readonly bindingId: string;
  readonly logicalAppId: string;
  readonly releaseAppId: string | null;
  readonly environmentId: string;
  readonly hostScopeId: string;
  readonly hubDeploymentId: string | null;
  readonly hubPolicySnapshot: HubPolicySnapshot | null;
  readonly status: string;
  readonly identityState: string;
  readonly lifecycleRevision: number;
  readonly currentDeploymentId: string | null;
  readonly currentReleaseId: string | null;
}

interface SavePatch {
  readonly state?: OperationState;
  readonly step?: string;
  readonly attempt?: number;
  readonly externalRefs?: Record<string, unknown>;
  readonly lastErrorReason?: string | null;
  readonly nextAttemptAt?: Date | null;
  readonly finishedAt?: Date | null;
  readonly leasedBy?: string | null;
  readonly leaseExpiresAt?: Date | null;
}

interface PersistOutcome {
  readonly record: OperationRecord;
  readonly applied: boolean;
}

/** Generation match, and the lease owner when this worker claimed the row. */
interface WriteFence {
  readonly leaseGeneration: number;
  readonly leasedBy?: string;
}

/**
 * Runs one operation: lease, re-check permission and Hub, admit, call
 * Releases as the acting user, then confirm the host runtime.
 */
export class DeploymentExecutor {
  private readonly workerId: string;
  private readonly now: () => Date;
  private readonly leaseTtlMs: number;
  private readonly outbox: HubSyncOutbox;

  public constructor(
    private readonly options: {
      readonly database: DatabaseManager;
      readonly releases: ReleasesPort;
      readonly hub: HubRegistryPort;
      readonly evidence: AdmissionEvidence | (() => AdmissionEvidence);
      readonly access?:
        | EnterpriseDeploymentAccess
        | (() => EnterpriseDeploymentAccess | undefined);
      readonly outbox?: HubSyncOutbox;
      readonly workerId?: string;
      readonly now?: () => Date;
      readonly leaseTtlMs?: number;
    },
  ) {
    this.workerId = options.workerId ?? `exec-${randomUUID()}`;
    this.now = options.now ?? (() => new Date());
    this.leaseTtlMs = options.leaseTtlMs ?? LEASE_TTL_MS;
    this.outbox =
      options.outbox ??
      new HubSyncOutbox({ database: options.database, now: this.now });
  }

  public async execute(operationId: string): Promise<OperationView> {
    const current = await this.load(operationId);
    if (!current) {
      throw deploymentError(
        'NOT_FOUND',
        'OPERATION_NOT_FOUND',
        'The deployment operation was not found.',
      );
    }
    if (TERMINAL.has(current.state)) return toView(current);
    const leased = await this.acquire(current);
    if (!leased) {
      const latest = await this.load(operationId);
      return toView(latest ?? current);
    }
    try {
      return await this.run(leased);
    } catch (error) {
      return this.fail(leased, reasonOf(error), 'failed');
    }
  }

  /** Applies a Releases lifecycle event to the operation that owns the ref. */
  public async applySignal(signal: ExecutionSignal): Promise<void> {
    const operation = await this.findBySignal(signal);
    if (!operation || TERMINAL.has(operation.state)) return;
    if (signal.kind === 'rejected') {
      await this.fail(operation, 'APPROVAL_REQUIRED', 'approval', undefined, {
        matchOwner: false,
      });
      return;
    }
    if (signal.kind === 'cancelled') {
      const writeback = await this.runtimeWriteback(
        operation,
        'cancelled',
        'cancelled',
        null,
        null,
      );
      await this.persist(
        operation,
        {
          state: 'cancelled',
          step: 'cancelled',
          finishedAt: this.now(),
          nextAttemptAt: null,
          leasedBy: null,
          leaseExpiresAt: null,
        },
        writeback,
        { matchOwner: false },
      );
      return;
    }
    if (signal.kind === 'failed') {
      await this.fail(
        operation,
        'RELEASE_EXECUTION_FAILED',
        'release',
        undefined,
        { matchOwner: false, sideEffectState: 'cleared' },
      );
      return;
    }
    if (signal.kind === 'approved') {
      const refs = {
        ...operation.externalRefs,
        ...(signal.deploymentId
          ? { releasesDeploymentId: signal.deploymentId }
          : {}),
        ...(signal.requestId ? { releasesRequestId: signal.requestId } : {}),
      };
      await this.persist(
        operation,
        {
          state: 'running',
          step: 'awaiting-release',
          externalRefs: refs,
          lastErrorReason: null,
        },
        null,
        { matchOwner: false },
      );
      if (signal.deploymentId) {
        await this.reconcileDeployment(
          { ...operation, externalRefs: refs, state: 'running' },
          signal.deploymentId,
        );
      }
      return;
    }
    await this.reconcileDeployment(operation, signal.deploymentId ?? '');
  }

  private async run(operation: OperationRecord): Promise<OperationView> {
    if (isReadBackOnly(operation)) return this.readBackOrHold(operation);
    const binding = await this.loadBinding(operation.bindingId);
    if (
      !binding ||
      !binding.releaseAppId ||
      !bindingMayRun(binding.status, operation.type)
    ) {
      return this.fail(operation, 'BINDING_NOT_ACTIVE', 'binding');
    }
    if (!operation.actorId) {
      return this.fail(operation, 'PERMISSION_DENIED', 'permission');
    }
    const allowed = await this.allows(operation.actorId, binding);
    if (!allowed) {
      return this.fail(operation, 'PERMISSION_DENIED', 'permission');
    }
    const fresh = await this.freshHub(binding, operation.traceId);
    if (fresh === 'unavailable') {
      return this.fail(operation, 'HUB_BRIDGE_UNAVAILABLE', 'hub');
    }
    if (fresh === 'rejected') {
      return this.fail(operation, 'HUB_POLICY_CHANGED', 'hub');
    }
    if (operation.externalRefs.releasesDeploymentId) {
      return this.reconcileDeployment(
        operation,
        text(operation.externalRefs.releasesDeploymentId),
      );
    }
    if (operation.externalRefs.releasesRequestId) {
      return this.reconcileRequest(operation, binding);
    }
    let current = operation;
    if (operation.type === 'rollback') {
      const gated = await this.prepareRollback(operation, binding);
      if (!gated.ok) {
        return this.fail(operation, gated.reason, 'rollback');
      }
      current = gated.operation;
    }
    if (await this.needsHumanApproval(binding, current)) {
      const approvalReleaseId = await this.resolveReleaseId(current, binding);
      if (!approvalReleaseId) {
        return this.fail(current, 'RELEASE_ID_REQUIRED', 'release');
      }
      return this.requestApproval(current, binding, approvalReleaseId);
    }
    const releaseId = await this.resolveReleaseId(current, binding);
    if (!releaseId) {
      return this.fail(current, 'RELEASE_ID_REQUIRED', 'release');
    }
    const withRelease = await this.persist(current, {
      step: 'admitted',
      externalRefs: { ...current.externalRefs, releaseId },
    });
    if (!withRelease.applied) return toView(withRelease.record);
    const admitted = await this.admit(
      withRelease.record,
      binding,
      releaseId,
      fresh,
    );
    if (typeof admitted === 'string') {
      return this.fail(withRelease.record, admitted, 'admission');
    }
    return this.dispatch(admitted, binding, releaseId);
  }

  /**
   * Reads the historical deployment and records the audit ids before any
   * Releases rollback or approval request. The source snapshot is not written.
   */
  private async prepareRollback(
    operation: OperationRecord,
    binding: BindingRecord,
  ): Promise<
    { ok: true; operation: OperationRecord } | { ok: false; reason: string }
  > {
    const rollbackToDeploymentId =
      textOrNull(operation.externalRefs.rollbackToDeploymentId) ??
      textOrNull(operation.externalRefs.deploymentId);
    const releaseAppId = binding.releaseAppId ?? '';
    const source =
      rollbackToDeploymentId && releaseAppId
        ? await this.lifecycle().getDeployment({
            userId: operation.actorId ?? '',
            appId: releaseAppId,
            deploymentId: rollbackToDeploymentId,
          })
        : null;
    const releaseFacts = await this.rollbackReleaseFacts(
      releaseAppId,
      source?.releaseId ?? null,
    );
    const fromDeploymentId = await this.rollbackFromDeploymentId(
      operation,
      binding,
    );
    const decision = evaluateRollbackGate({
      bindingStatus: binding.status,
      releaseAppId,
      rollbackToDeploymentId,
      source: source
        ? {
            id: source.id,
            appId: source.appId,
            status: source.status,
            artifactDigest: source.artifactDigest ?? null,
            recheckedDigest: releaseFacts.recheckedDigest,
            migrationCompatibility: releaseFacts.migrationCompatibility,
          }
        : null,
      fromDeploymentId,
      concurrentOperationId: await this.findConflictingOperation(operation),
    });
    if (!decision.ok) return decision;
    const saved = await this.persist(operation, {
      externalRefs: {
        ...operation.externalRefs,
        deploymentId: decision.rollbackToDeploymentId,
        rollbackToDeploymentId: decision.rollbackToDeploymentId,
        fromDeploymentId: decision.fromDeploymentId,
      },
    });
    if (!saved.applied) return { ok: false, reason: 'LEASE_LOST' };
    return { ok: true, operation: saved.record };
  }

  private async rollbackReleaseFacts(
    releaseAppId: string,
    releaseId: string | null,
  ): Promise<{
    recheckedDigest: string | null;
    migrationCompatibility: MigrationCompatibility;
  }> {
    if (!releaseAppId || !releaseId) {
      return { recheckedDigest: null, migrationCompatibility: 'unknown' };
    }
    const evidence = resolve(this.options.evidence);
    if (!evidence) {
      return { recheckedDigest: null, migrationCompatibility: 'unknown' };
    }
    try {
      const release = await evidence.release(releaseAppId, releaseId);
      return {
        recheckedDigest: release?.checksum ?? null,
        migrationCompatibility: migrationCompatibilityFromManifest(
          release?.manifest,
        ),
      };
    } catch {
      return { recheckedDigest: null, migrationCompatibility: 'unknown' };
    }
  }

  private async rollbackFromDeploymentId(
    operation: OperationRecord,
    binding: BindingRecord,
  ): Promise<string | null> {
    if (binding.currentDeploymentId) return binding.currentDeploymentId;
    const releaseAppId = binding.releaseAppId;
    if (!releaseAppId) return null;
    const current = await this.options.releases.currentDeploymentId?.({
      userId: operation.actorId ?? '',
      appId: releaseAppId,
    });
    return current ?? null;
  }

  private async findConflictingOperation(
    operation: OperationRecord,
  ): Promise<string | null> {
    const row = await this.options.database
      .connection()
      .query.selectFrom(tables.operations)
      .select(['operationId'])
      .where('bindingId', '=', operation.bindingId)
      .where('operationId', '!=', operation.operationId)
      .where('state', 'in', [...ACTIVE_OPERATION_STATES])
      .executeTakeFirst();
    return row ? text(row.operationId) : null;
  }

  private async dispatch(
    operation: OperationRecord,
    binding: BindingRecord,
    releaseId: string,
  ): Promise<OperationView> {
    const releases = this.lifecycle();
    const userId = operation.actorId ?? '';
    const appId = binding.releaseAppId ?? '';
    if (!(await this.renewLease(operation))) {
      return toView((await this.load(operation.operationId)) ?? operation);
    }
    const marked = await this.persist(operation, { step: 'calling-releases' });
    if (!marked.applied) return toView(marked.record);
    const owned = marked.record;
    try {
      if (operation.type === 'deploy' || operation.type === 'upgrade') {
        const deployment = await releases.deploy({
          userId,
          appId,
          releaseId,
          idempotencyKey: operation.operationId,
        });
        return this.afterDeployment(owned, deployment);
      }
      if (operation.type === 'rollback') {
        const deploymentId = textOrNull(operation.externalRefs.deploymentId);
        if (!deploymentId) {
          return this.fail(owned, 'ROLLBACK_TARGET_REQUIRED', 'rollback');
        }
        const deployment = await releases.rollback({
          userId,
          appId,
          deploymentId,
        });
        return this.afterDeployment(owned, deployment);
      }
      const runtime = await releases[
        operation.type as 'start' | 'stop' | 'restart'
      ]({
        userId,
        appId,
      });
      return this.finishRuntime(owned, runtime);
    } catch (error) {
      if (reasonOf(error) === 'APPROVAL_REQUIRED') {
        return this.requestApproval(owned, binding, releaseId);
      }
      if (hasExternalRef(owned)) {
        return this.fail(owned, reasonOf(error), 'release');
      }
      throw error;
    }
  }

  private async requestApproval(
    operation: OperationRecord,
    binding: BindingRecord,
    releaseId: string,
  ): Promise<OperationView> {
    const releases = this.lifecycle();
    if (!(await this.renewLease(operation))) {
      return toView((await this.load(operation.operationId)) ?? operation);
    }
    if (!releases.createRequest) {
      return this.fail(operation, 'APPROVAL_REQUIRED', 'approval');
    }
    const rollbackTarget =
      operation.type === 'rollback'
        ? textOrNull(operation.externalRefs.deploymentId)
        : null;
    const request = await releases.createRequest({
      userId: operation.actorId ?? '',
      appId: binding.releaseAppId ?? '',
      ...(rollbackTarget
        ? { rollbackToDeploymentId: rollbackTarget }
        : { releaseId }),
    });
    const saved = await this.persist(operation, {
      state: 'waitingApproval',
      step: 'awaiting-approval',
      lastErrorReason: null,
      externalRefs: {
        ...operation.externalRefs,
        releaseId,
        releasesRequestId: request.id,
        releasesAppId: binding.releaseAppId,
      },
    });
    return toView(saved.record);
  }

  private async afterDeployment(
    operation: OperationRecord,
    deployment: ReleaseDeploymentSnapshot,
  ): Promise<OperationView> {
    const saved = await this.persist(operation, {
      state: 'running',
      step: 'awaiting-release',
      externalRefs: {
        ...operation.externalRefs,
        releaseId: deployment.releaseId || operation.externalRefs.releaseId,
        releasesDeploymentId: deployment.id,
        releasesAppId: deployment.appId,
        ...(deployment.requestId
          ? { releasesRequestId: deployment.requestId }
          : {}),
      },
    });
    if (!saved.applied) return toView(saved.record);
    return this.finishDeployment(saved.record, deployment);
  }

  /**
   * Reads an execution that already exists. A needsReview row with nothing
   * to read stays unknown. Neither path calls Releases to deploy again.
   */
  private async readBackOrHold(
    operation: OperationRecord,
  ): Promise<OperationView> {
    const deploymentId = textOrNull(
      operation.externalRefs.releasesDeploymentId,
    );
    if (deploymentId) return this.reconcileDeployment(operation, deploymentId);
    if (textOrNull(operation.externalRefs.releasesRequestId)) {
      const binding = await this.loadBinding(operation.bindingId);
      if (!binding?.releaseAppId) return this.holdUnknown(operation);
      return this.reconcileRequest(operation, binding);
    }
    return this.holdUnknown(operation);
  }

  /** Keeps an unknown host result unknown and releases the scan lease. */
  private async holdUnknown(
    operation: OperationRecord,
  ): Promise<OperationView> {
    const saved = await this.persist(operation, {
      state: 'needsReview',
      step: 'needs-review',
      lastErrorReason: operation.lastErrorReason ?? 'HOST_RESULT_UNKNOWN',
      nextAttemptAt: new Date(this.now().getTime() + BACKOFF_BASE_MS),
      leasedBy: null,
      leaseExpiresAt: null,
      externalRefs: {
        ...operation.externalRefs,
        sideEffectState: 'unknown',
      },
    });
    return toView(saved.record);
  }

  private async reconcileDeployment(
    operation: OperationRecord,
    deploymentId: string,
  ): Promise<OperationView> {
    if (!deploymentId) {
      return this.needsReview(operation, 'RELEASE_RESULT_UNKNOWN');
    }
    const binding = await this.loadBinding(operation.bindingId);
    const releases = this.lifecycle();
    const deployment = await releases.getDeployment({
      userId: operation.actorId ?? '',
      appId: binding?.releaseAppId ?? '',
      deploymentId,
    });
    if (!deployment)
      return this.needsReview(operation, 'RELEASE_RESULT_UNKNOWN');
    return this.finishDeployment(operation, deployment);
  }

  private async reconcileRequest(
    operation: OperationRecord,
    binding: BindingRecord,
  ): Promise<OperationView> {
    const releases = this.lifecycle();
    const requestId = text(operation.externalRefs.releasesRequestId);
    if (!releases.getRequest) {
      return this.needsReview(operation, 'RELEASE_RESULT_UNKNOWN');
    }
    const request = await releases.getRequest({
      userId: operation.actorId ?? '',
      requestId,
    });
    if (!request) return this.needsReview(operation, 'RELEASE_RESULT_UNKNOWN');
    if (request.status === 'rejected' || request.status === 'cancelled') {
      return this.fail(
        operation,
        request.status === 'cancelled'
          ? 'APPROVAL_CANCELLED'
          : 'APPROVAL_REQUIRED',
        'approval',
      );
    }
    const approver = request.decidedBy ? { approverId: request.decidedBy } : {};
    if (request.deploymentId) {
      const saved = await this.persist(operation, {
        state: 'running',
        step: 'awaiting-release',
        externalRefs: {
          ...operation.externalRefs,
          releasesDeploymentId: request.deploymentId,
          releasesAppId: binding.releaseAppId,
          ...approver,
        },
      });
      if (!saved.applied) return toView(saved.record);
      return this.reconcileDeployment(saved.record, request.deploymentId);
    }
    const waiting = await this.persist(operation, {
      state: 'waitingApproval',
      step: 'awaiting-approval',
      externalRefs: { ...operation.externalRefs, ...approver },
    });
    return toView(waiting.record);
  }

  private async finishDeployment(
    operation: OperationRecord,
    deployment: ReleaseDeploymentSnapshot,
  ): Promise<OperationView> {
    if (
      deployment.status === 'queued' ||
      deployment.status === 'deploying' ||
      deployment.status === 'cancelling'
    ) {
      const waiting = await this.persist(operation, {
        state: 'running',
        step: 'awaiting-release',
        externalRefs: {
          ...operation.externalRefs,
          releasesDeploymentId: deployment.id,
        },
      });
      return toView(waiting.record);
    }
    if (deployment.status === 'cancelled') {
      const writeback = await this.runtimeWriteback(
        operation,
        'cancelled',
        'cancelled',
        null,
        null,
      );
      const cancelled = await this.persist(
        operation,
        {
          state: 'cancelled',
          step: 'cancelled',
          finishedAt: this.now(),
          nextAttemptAt: null,
          leasedBy: null,
          leaseExpiresAt: null,
        },
        writeback,
      );
      return toView(cancelled.record);
    }
    if (deployment.status === 'failed') {
      const runtime = projectRuntime(
        await this.observedRuntime(deployment.appId),
        deployment,
      );
      return this.fail(
        operation,
        'RELEASE_EXECUTION_FAILED',
        'release',
        runtime,
        { sideEffectState: 'cleared' },
      );
    }
    const runtime = projectRuntime(
      await this.lifecycle().runtimeStatus(deployment.appId),
      deployment,
    );
    return this.finishRuntime(
      operation,
      runtime,
      deployment.status === 'succeeded',
    );
  }

  private async finishRuntime(
    operation: OperationRecord,
    runtime: ReleaseRuntimeSnapshot | null,
    deploymentSucceeded = true,
  ): Promise<OperationView> {
    const verdict = runtimeVerdict(operation.type, runtime);
    if (!deploymentSucceeded || verdict === 'failed') {
      return this.fail(
        operation,
        'RELEASE_EXECUTION_FAILED',
        'runtime',
        undefined,
        { sideEffectState: verdict === 'failed' ? 'cleared' : 'unknown' },
      );
    }
    if (
      verdict === 'unknown' ||
      !observationSupportsSuccess(
        operation.type,
        runtime,
        textOrNull(operation.externalRefs.releaseId),
      )
    ) {
      return this.needsReview(operation, 'HOST_RESULT_UNKNOWN', runtime);
    }
    const writeback = await this.runtimeWriteback(
      operation,
      'succeeded',
      'confirmed',
      null,
      runtime,
    );
    const saved = await this.persist(
      operation,
      {
        state: 'succeeded',
        step: 'confirmed',
        lastErrorReason: null,
        finishedAt: this.now(),
        nextAttemptAt: null,
        leasedBy: null,
        leaseExpiresAt: null,
      },
      writeback,
    );
    return toView(saved.record);
  }

  /**
   * After a restart, unfinished operations that already called Releases are
   * read back and corrected. An in-progress release stays running.
   * `needsReview` without an execution id stays unknown and is not deployed.
   */
  public async reconcileOutstanding(): Promise<number> {
    const rows = await this.options.database
      .connection()
      .query.selectFrom(tables.operations)
      .selectAll()
      .where('state', 'in', [...OPENABLE])
      .execute();
    let count = 0;
    for (const row of rows) {
      const operation = decode(row);
      if (operation.state === 'needsReview' && !hasExternalRef(operation)) {
        continue;
      }
      if (!hasExternalRef(operation)) continue;
      await this.execute(operation.operationId).catch(() => undefined);
      count += 1;
    }
    return count;
  }

  private async admit(
    operation: OperationRecord,
    binding: BindingRecord,
    releaseId: string,
    fresh: HubDeploymentView | null,
  ): Promise<OperationRecord | string> {
    const hub = this.options.hub;
    if (!binding.hubDeploymentId || !hub.evaluateAdmission) {
      return 'HUB_BRIDGE_UNAVAILABLE';
    }
    const evidence = resolve(this.options.evidence);
    if (!evidence) return 'HUB_BRIDGE_UNAVAILABLE';
    let body: EvaluateAdmissionRequest;
    try {
      body = await assembleAdmissionInput(evidence, {
        bindingId: binding.bindingId,
        hubDeploymentId: binding.hubDeploymentId,
        environmentId: binding.environmentId,
        hostScopeId: binding.hostScopeId,
        hubPolicySnapshot: binding.hubPolicySnapshot,
        operationId: operation.operationId,
        releaseId,
        leaseGeneration: operation.leaseGeneration,
        actorUserId: operation.actorId,
        appId: binding.releaseAppId ?? '',
        ...(fresh && fresh.currentReleaseId !== undefined
          ? { currentReleaseId: fresh.currentReleaseId }
          : {}),
      });
    } catch (error) {
      if (isDeploymentError(error)) return reasonOf(error);
      return 'HUB_BRIDGE_UNAVAILABLE';
    }
    let decision: AdmissionDecisionSnapshot;
    try {
      decision = await hub.evaluateAdmission(body, operation.traceId);
    } catch (error) {
      if (isDeploymentError(error)) return reasonOf(error);
      return 'HUB_BRIDGE_UNAVAILABLE';
    }
    if (decision.outcome !== 'approved') return 'ADMISSION_REJECTED';
    const expiresAt = decision.expiresAt
      ? Date.parse(decision.expiresAt)
      : Number.NaN;
    if (!Number.isFinite(expiresAt) || expiresAt <= this.now().getTime()) {
      return 'ADMISSION_REJECTED';
    }
    if (
      decision.leaseGeneration != null &&
      decision.leaseGeneration !== operation.leaseGeneration
    ) {
      return 'ADMISSION_REJECTED';
    }
    const saved = await this.persist(operation, {
      externalRefs: {
        ...operation.externalRefs,
        releaseId,
        decisionId: decision.decisionId,
        leaseGeneration: operation.leaseGeneration,
      },
    });
    if (!saved.applied) return 'LEASE_LOST';
    return saved.record;
  }

  private async freshHub(
    binding: BindingRecord,
    traceId: string,
  ): Promise<HubDeploymentView | null | 'unavailable' | 'rejected'> {
    if (!binding.hubDeploymentId) return 'rejected';
    const hub = this.options.hub;
    if (!hub.configured) return 'unavailable';
    try {
      const app = await hub.readApp(binding.logicalAppId, traceId);
      const deployment = await hub.readDeployment(
        binding.hubDeploymentId,
        traceId,
      );
      if (!app || !deployment) return 'rejected';
      if (app.status !== 'active' || app.releaseEligible !== true)
        return 'rejected';
      if (deployment.appId !== binding.logicalAppId) return 'rejected';
      if (
        deployment.status !== 'active' ||
        deployment.releaseEligible !== true
      ) {
        return 'rejected';
      }
      if (policyDrift(binding.hubPolicySnapshot, deployment)) return 'rejected';
      return deployment;
    } catch {
      return 'unavailable';
    }
  }

  private async resolveReleaseId(
    operation: OperationRecord,
    binding: BindingRecord,
  ): Promise<string | null> {
    const named = textOrNull(operation.externalRefs.releaseId);
    if (named) return named;
    if (operation.type === 'rollback') {
      const target = textOrNull(operation.externalRefs.deploymentId);
      if (!target || !binding.releaseAppId) return null;
      const deployment = await this.lifecycle().getDeployment({
        userId: operation.actorId ?? '',
        appId: binding.releaseAppId,
        deploymentId: target,
      });
      return deployment?.releaseId ?? null;
    }
    if (!this.options.releases.currentReleaseId || !binding.releaseAppId)
      return null;
    return this.options.releases.currentReleaseId({
      userId: operation.actorId ?? '',
      appId: binding.releaseAppId,
    });
  }

  /**
   * Protected environments, and any environment that still requires approval,
   * stop at stage one. Stage two (`admit`) runs only on the path that calls
   * the host.
   */
  private async needsHumanApproval(
    binding: BindingRecord,
    operation: OperationRecord,
  ): Promise<boolean> {
    if (
      operation.type !== 'deploy' &&
      operation.type !== 'upgrade' &&
      operation.type !== 'rollback'
    ) {
      return false;
    }
    const releases = this.lifecycle();
    if (releases.environmentRequiresApproval) {
      return releases.environmentRequiresApproval(binding.environmentId);
    }
    return releases.environmentProtected
      ? releases.environmentProtected(binding.environmentId)
      : false;
  }

  private lifecycle(): Lifecycle {
    const releases = this.options.releases;
    if (
      !releases.deploy ||
      !releases.rollback ||
      !releases.start ||
      !releases.stop ||
      !releases.restart ||
      !releases.getDeployment ||
      !releases.runtimeStatus
    ) {
      throw deploymentError(
        'FAILED_PRECONDITION',
        'RELEASES_NOT_CONFIGURED',
        'Releases is not available for this deployment operation.',
      );
    }
    return releases as Lifecycle;
  }

  private async allows(
    userId: string,
    binding: BindingRecord,
  ): Promise<boolean> {
    const access = resolve(this.options.access);
    if (!access) return false;
    return access.allows({
      userId,
      action: 'operate',
      bindingId: binding.bindingId,
      appId: binding.logicalAppId,
      environmentId: binding.environmentId,
    });
  }

  private async acquire(
    operation: OperationRecord,
  ): Promise<OperationRecord | null> {
    if (!OPENABLE.includes(operation.state as (typeof OPENABLE)[number])) {
      return null;
    }
    const now = this.now();
    const heldByOther =
      operation.leasedBy !== null &&
      operation.leaseExpiresAt !== null &&
      operation.leaseExpiresAt.getTime() > now.getTime() &&
      !operation.leasedBy.startsWith(`${this.workerId}:`);
    if (heldByOther) return null;
    const leaseId = `${this.workerId}:${randomUUID()}`;
    const expiry = new Date(now.getTime() + this.leaseTtlMs);
    const nextGeneration = operation.leaseGeneration + 1;
    const nextState: OperationState =
      operation.state === 'pending' ? 'running' : operation.state;
    const attempt =
      operation.state === 'pending' &&
      (operation.step === 'queued' || operation.step === 'retryQueued')
        ? operation.attempt
        : operation.attempt + 1;
    const ownLease =
      operation.leasedBy !== null &&
      operation.leasedBy.startsWith(`${this.workerId}:`);
    const updated = await this.options.database
      .connection()
      .query.updateTable(tables.operations)
      .set({
        leasedBy: leaseId,
        leaseExpiresAt: expiry,
        leaseGeneration: nextGeneration,
        state: nextState,
        attempt,
        step: operation.step === 'queued' ? 'leased' : operation.step,
        externalRefs: writeJson({
          ...operation.externalRefs,
          leaseGeneration: nextGeneration,
        }),
      })
      .where('operationId', '=', operation.operationId)
      .where('leaseGeneration', '=', operation.leaseGeneration)
      .where('state', 'in', [...OPENABLE])
      .where((eb) =>
        eb.or([
          eb('leasedBy', 'is', null),
          eb('leaseExpiresAt', 'is', null),
          eb('leaseExpiresAt', '<=', now),
          ...(ownLease ? [eb('leasedBy', '=', operation.leasedBy)] : []),
        ]),
      )
      .execute();
    if ((updated.updatedCount ?? 0) < 1) return null;
    const latest = await this.load(operation.operationId);
    if (
      !latest ||
      latest.leasedBy !== leaseId ||
      latest.leaseGeneration !== nextGeneration
    ) {
      return null;
    }
    return latest;
  }

  /**
   * Extends this worker's lease when the generation still matches.
   * A stale generation, a different owner, or a lost database connection
   * returns false. Callers must not start a new host change after false.
   */
  public async heartbeat(lease: {
    readonly operationId: string;
    readonly leaseGeneration: number;
    readonly leasedBy: string;
  }): Promise<boolean> {
    return this.renewLease(lease);
  }

  private async renewLease(operation: {
    readonly operationId: string;
    readonly leaseGeneration: number;
    readonly leasedBy: string | null;
  }): Promise<boolean> {
    if (!operation.leasedBy) return false;
    try {
      const expiry = new Date(this.now().getTime() + this.leaseTtlMs);
      const updated = await this.options.database
        .connection()
        .query.updateTable(tables.operations)
        .set({ leaseExpiresAt: expiry })
        .where('operationId', '=', operation.operationId)
        .where('leaseGeneration', '=', operation.leaseGeneration)
        .where('leasedBy', '=', operation.leasedBy)
        .execute();
      return (updated.updatedCount ?? 0) > 0;
    } catch {
      return false;
    }
  }

  private async fail(
    operation: OperationRecord,
    reason: string,
    step: string,
    runtime?: ReleaseRuntimeSnapshot | null,
    options?: {
      readonly matchOwner?: boolean;
      readonly sideEffectState?: SideEffectState;
    },
  ): Promise<OperationView> {
    const current = await this.load(operation.operationId);
    if (!current || TERMINAL.has(current.state)) {
      return toView(current ?? stub(operation.operationId));
    }
    if (current.leaseGeneration !== operation.leaseGeneration) {
      return toView(current);
    }
    if (
      options?.matchOwner !== false &&
      operation.leasedBy &&
      current.leasedBy !== operation.leasedBy
    ) {
      return toView(current);
    }
    const writeback = await this.runtimeWriteback(
      current,
      'failed',
      step,
      reason,
      runtime === undefined ? null : runtime,
    );
    const sideEffectState =
      options?.sideEffectState ?? inferSideEffectState(current, step);
    const saved = await this.persist(
      operation,
      {
        state: 'failed',
        step,
        lastErrorReason: reason,
        finishedAt: this.now(),
        nextAttemptAt: null,
        leasedBy: null,
        leaseExpiresAt: null,
        externalRefs: {
          ...current.externalRefs,
          sideEffectState,
        },
      },
      writeback,
      options,
    );
    return toView(saved.record);
  }

  private async needsReview(
    operation: OperationRecord,
    reason: string,
    runtime?: ReleaseRuntimeSnapshot | null,
  ): Promise<OperationView> {
    const delay = Math.min(
      BACKOFF_CAP_MS,
      BACKOFF_BASE_MS * 2 ** Math.max(0, operation.attempt - 1),
    );
    const writeback = await this.runtimeWriteback(
      operation,
      'needsReview',
      'needs-review',
      reason,
      runtime ?? null,
    );
    const saved = await this.persist(
      operation,
      {
        state: 'needsReview',
        step: 'needs-review',
        lastErrorReason: reason,
        nextAttemptAt: new Date(this.now().getTime() + delay),
        leasedBy: null,
        leaseExpiresAt: null,
        externalRefs: {
          ...operation.externalRefs,
          sideEffectState: 'unknown',
        },
      },
      writeback,
    );
    return toView(saved.record);
  }

  private async persist(
    operation: OperationRecord,
    patch: SavePatch,
    writeback?: RuntimeWritebackDraft | null,
    options?: { readonly matchOwner?: boolean },
  ): Promise<PersistOutcome> {
    const fence = fenceOf(operation, options?.matchOwner !== false);
    return this.options.database.transaction(async (connection) => {
      const current = await this.load(operation.operationId, connection);
      if (!current) {
        throw deploymentError(
          'NOT_FOUND',
          'OPERATION_NOT_FOUND',
          'The deployment operation was not found.',
        );
      }
      const state =
        patch.state && !canTransition(current.state, patch.state)
          ? 'needsReview'
          : patch.state;
      let update = connection.query
        .updateTable(tables.operations)
        .set({
          ...(state ? { state } : {}),
          ...(patch.step ? { step: patch.step } : {}),
          ...(patch.attempt !== undefined ? { attempt: patch.attempt } : {}),
          ...(patch.externalRefs
            ? { externalRefs: writeJson(patch.externalRefs) }
            : {}),
          ...(patch.lastErrorReason !== undefined
            ? { lastErrorReason: patch.lastErrorReason }
            : {}),
          ...(patch.nextAttemptAt !== undefined
            ? { nextAttemptAt: patch.nextAttemptAt }
            : {}),
          ...(patch.finishedAt !== undefined
            ? { finishedAt: patch.finishedAt }
            : {}),
          ...(patch.leasedBy !== undefined ? { leasedBy: patch.leasedBy } : {}),
          ...(patch.leaseExpiresAt !== undefined
            ? { leaseExpiresAt: patch.leaseExpiresAt }
            : {}),
          ...(state === 'needsReview' &&
          patch.state &&
          patch.state !== 'needsReview'
            ? { lastErrorReason: 'ILLEGAL_TRANSITION' }
            : {}),
        })
        .where('operationId', '=', operation.operationId)
        .where('leaseGeneration', '=', fence.leaseGeneration);
      if (fence.leasedBy !== undefined) {
        update = update.where('leasedBy', '=', fence.leasedBy);
      }
      const updated = await update.execute();
      if ((updated.updatedCount ?? 0) < 1) {
        const latest =
          (await this.load(operation.operationId, connection)) ?? current;
        return { record: latest, applied: false };
      }
      const saved =
        (await this.load(operation.operationId, connection)) ?? current;
      if (
        writeback &&
        shouldWriteBack(saved.state, saved.step, saved.lastErrorReason)
      ) {
        await this.outbox.enqueue(connection, writeback);
      }
      await this.activateVerifiedBinding(connection, saved, writeback);
      return { record: saved, applied: true };
    });
  }

  /**
   * First deploy stays pending until this transaction records a confirmed
   * host success. The same commit stores the outbox row, the success
   * pointers, and pending → active. Failure and unknown leave the binding
   * pending and do not clear pointers.
   */
  private async activateVerifiedBinding(
    connection: DatabaseConnection,
    operation: OperationRecord,
    writeback: RuntimeWritebackDraft | null | undefined,
  ): Promise<void> {
    if (operation.type !== 'deploy') return;
    if (operation.state !== 'succeeded' || operation.step !== 'confirmed') {
      return;
    }
    if (
      writeback &&
      (writeback.operationOutcome !== 'succeeded' ||
        !writeback.applyCurrentRelease ||
        !writeback.hostId ||
        !writeback.releaseId ||
        !writeback.version ||
        !writeback.artifactDigest)
    ) {
      return;
    }
    const deploymentId =
      writeback?.releasesDeploymentId ??
      textOrNull(operation.externalRefs.releasesDeploymentId);
    const releaseId =
      writeback?.releaseId ?? textOrNull(operation.externalRefs.releaseId);
    if (!deploymentId || !releaseId) return;
    const binding = await this.loadBinding(operation.bindingId, connection);
    if (!binding || binding.status !== 'pending') return;
    await connection.query
      .updateTable(tables.bindings)
      .set({
        status: 'active',
        ...(binding.identityState === 'pending'
          ? { identityState: 'active' }
          : {}),
        currentDeploymentId: deploymentId,
        currentReleaseId: releaseId,
        lifecycleRevision: binding.lifecycleRevision + 1,
        updatedAt: this.now(),
      })
      .where('bindingId', '=', binding.bindingId)
      .where('status', '=', 'pending')
      .where('lifecycleRevision', '=', binding.lifecycleRevision)
      .execute();
  }

  private async findBySignal(
    signal: ExecutionSignal,
  ): Promise<OperationRecord | null> {
    const rows = await this.options.database
      .connection()
      .query.selectFrom(tables.operations)
      .innerJoin(
        tables.bindings,
        `${tables.bindings}.bindingId`,
        `${tables.operations}.bindingId`,
      )
      .selectAll(tables.operations)
      .where(`${tables.bindings}.releaseAppId`, '=', signal.appId)
      .where(`${tables.operations}.state`, 'in', [...OPENABLE])
      .execute();
    for (const row of rows) {
      const operation = decode(row);
      const deploymentId = textOrNull(
        operation.externalRefs.releasesDeploymentId,
      );
      const requestId = textOrNull(operation.externalRefs.releasesRequestId);
      if (signal.deploymentId && deploymentId === signal.deploymentId) {
        return operation;
      }
      if (signal.requestId && requestId === signal.requestId) return operation;
    }
    return null;
  }

  private async load(
    operationId: string,
    connection: DatabaseConnection = this.options.database.connection(),
  ): Promise<OperationRecord | null> {
    const row = await connection.query
      .selectFrom(tables.operations)
      .selectAll()
      .where('operationId', '=', operationId)
      .executeTakeFirst();
    return row ? decode(row) : null;
  }

  private async runtimeWriteback(
    operation: OperationRecord,
    outcome: OperationOutcome,
    step: string,
    reason: string | null,
    runtime: ReleaseRuntimeSnapshot | null,
  ): Promise<RuntimeWritebackDraft | null> {
    if (!shouldWriteBack(outcome, step, reason)) return null;
    const binding = await this.loadBinding(operation.bindingId);
    if (!binding?.hubDeploymentId) return null;
    const observed =
      runtime ??
      (outcome === 'failed' || outcome === 'cancelled'
        ? await this.observedRuntime(binding.releaseAppId ?? '')
        : null);
    const mapped = mapHostResult({
      type: operation.type,
      outcome,
      reason,
      runtimeState: observed?.state ?? null,
      intendedReleaseId: textOrNull(operation.externalRefs.releaseId),
      observedReleaseId: observed?.releaseId ?? null,
      previousReleaseId: textOrNull(operation.externalRefs.previousReleaseId),
    });
    return {
      appId: binding.logicalAppId,
      bindingId: binding.bindingId,
      hubDeploymentId: binding.hubDeploymentId,
      operationId: operation.operationId,
      operationRevision: operation.desiredRevision,
      operationType: operation.type,
      operationOutcome: mapped.operationOutcome,
      runtimeStatus: mapped.runtimeStatus,
      releaseId: observedText(observed?.releaseId) ?? mapped.releaseId,
      releasesDeploymentId: textOrNull(
        operation.externalRefs.releasesDeploymentId,
      ),
      hostId: authoritativeHostId(observed),
      version: observedText(observed?.version),
      artifactDigest: observedText(observed?.artifactDigest),
      observedAt: this.now().toISOString(),
      applyCurrentRelease: mapped.applyCurrentRelease,
      errorCode: reason,
      errorMessage: sanitizeErrorMessage(reason),
      eventType: mapped.eventType,
    };
  }

  private async observedRuntime(
    appId: string,
  ): Promise<ReleaseRuntimeSnapshot | null> {
    if (!appId) return null;
    try {
      return await this.lifecycle().runtimeStatus(appId);
    } catch {
      return null;
    }
  }

  private async loadBinding(
    bindingId: string,
    connection: DatabaseConnection = this.options.database.connection(),
  ): Promise<BindingRecord | null> {
    const row = await connection.query
      .selectFrom(tables.bindings)
      .selectAll()
      .where('bindingId', '=', bindingId)
      .executeTakeFirst();
    if (!row) return null;
    return {
      bindingId: text(row.bindingId),
      logicalAppId: text(row.logicalAppId),
      releaseAppId: textOrNull(row.releaseAppId),
      environmentId: text(row.environmentId),
      hostScopeId: text(row.hostScopeId),
      hubDeploymentId: textOrNull(row.hubDeploymentId),
      hubPolicySnapshot: readJson<HubPolicySnapshot | null>(
        row.hubPolicySnapshot,
        null,
      ),
      status: text(row.status),
      identityState: text(row.identityState),
      lifecycleRevision: toInt(row.lifecycleRevision),
      currentDeploymentId: textOrNull(row.currentDeploymentId),
      currentReleaseId: textOrNull(row.currentReleaseId),
    };
  }
}

export interface ExecutionSignal {
  readonly appId: string;
  readonly deploymentId?: string;
  readonly requestId?: string;
  readonly kind:
    | 'succeeded'
    | 'failed'
    | 'cancelled'
    | 'rolledBack'
    | 'approved'
    | 'rejected';
}

export function signalFromReleasesEvent(event: {
  readonly type: string;
  readonly app?: { readonly id: string };
  readonly deployment?: { readonly id: string };
  readonly request?: {
    readonly id: string;
    readonly deploymentId?: string | null;
  };
  readonly decision?: string;
}): ExecutionSignal | null {
  const appId = event.app?.id;
  if (!appId) return null;
  if (
    event.type === 'deployment.succeeded' ||
    event.type === 'deployment.rolledBack'
  ) {
    return {
      appId,
      deploymentId: event.deployment?.id,
      kind: event.type === 'deployment.rolledBack' ? 'rolledBack' : 'succeeded',
    };
  }
  if (event.type === 'deployment.failed') {
    return { appId, deploymentId: event.deployment?.id, kind: 'failed' };
  }
  if (event.type === 'deployment.cancelled') {
    return { appId, deploymentId: event.deployment?.id, kind: 'cancelled' };
  }
  if (event.type === 'request.decided') {
    return {
      appId,
      requestId: event.request?.id,
      ...(event.request?.deploymentId
        ? { deploymentId: event.request.deploymentId }
        : {}),
      kind:
        event.decision === 'approved'
          ? 'approved'
          : event.decision === 'cancelled'
            ? 'cancelled'
            : 'rejected',
    };
  }
  return null;
}

interface Lifecycle {
  deploy: NonNullable<ReleasesPort['deploy']>;
  rollback: NonNullable<ReleasesPort['rollback']>;
  start: NonNullable<ReleasesPort['start']>;
  stop: NonNullable<ReleasesPort['stop']>;
  restart: NonNullable<ReleasesPort['restart']>;
  getDeployment: NonNullable<ReleasesPort['getDeployment']>;
  runtimeStatus: NonNullable<ReleasesPort['runtimeStatus']>;
  environmentProtected?: ReleasesPort['environmentProtected'];
  environmentRequiresApproval?: ReleasesPort['environmentRequiresApproval'];
  createRequest?: ReleasesPort['createRequest'];
  getRequest?: ReleasesPort['getRequest'];
}

function fenceOf(operation: OperationRecord, matchOwner: boolean): WriteFence {
  if (matchOwner && operation.leasedBy) {
    return {
      leaseGeneration: operation.leaseGeneration,
      leasedBy: operation.leasedBy,
    };
  }
  return { leaseGeneration: operation.leaseGeneration };
}

function generationOf(value: unknown): number {
  const parsed = toInt(value);
  return Number.isInteger(parsed) && parsed >= 0 ? parsed : 0;
}

/** Pending may run the first deploy. Every other lifecycle action needs active. */
function isReadBackOnly(operation: OperationRecord): boolean {
  return (
    operation.state === 'needsReview' ||
    operation.step === 'needs-review' ||
    operation.step === 'reconcileQueued'
  );
}

/**
 * Copies host, version, digest, and release from the runtime snapshot and
 * the deployment record. Host id is only the runtime's host id.
 */
function projectRuntime(
  runtime: ReleaseRuntimeSnapshot | null,
  deployment?: ReleaseDeploymentSnapshot,
): ReleaseRuntimeSnapshot | null {
  if (!runtime && !deployment) return null;
  return {
    state: runtime?.state ?? 'unknown',
    available: runtime?.available === true,
    hostId: authoritativeHostId(runtime),
    version:
      observedText(runtime?.version) ?? observedText(deployment?.version),
    releaseId: observedText(runtime?.releaseId),
    artifactDigest:
      observedText(runtime?.artifactDigest) ??
      observedText(deployment?.artifactDigest),
  };
}

function bindingMayRun(status: string, type: string): boolean {
  if (status === 'active') return true;
  return status === 'pending' && type === 'deploy';
}

function runtimeVerdict(
  type: string,
  runtime: ReleaseRuntimeSnapshot | null,
): 'ok' | 'failed' | 'unknown' {
  if (!runtime || runtime.state === 'unknown') return 'unknown';
  if (type === 'stop') {
    if (runtime.state === 'stopped' || runtime.state === 'dormant') return 'ok';
    if (runtime.state === 'failed') return 'failed';
    return 'unknown';
  }
  if (runtime.state === 'running' || runtime.state === 'starting') return 'ok';
  if (runtime.state === 'failed') return 'failed';
  return 'unknown';
}

function policyDrift(
  stored: HubPolicySnapshot | null,
  fresh: HubDeploymentView,
): boolean {
  if (!stored) return true;
  return (
    stored.status !== fresh.status ||
    stored.releaseEligible !== fresh.releaseEligible ||
    stored.environment !== fresh.environment ||
    !sameList(stored.allowedHosts, fresh.allowedHosts) ||
    !sameList(stored.allowedArtifactSources, fresh.allowedArtifactSources)
  );
}

function sameList(left: readonly string[], right: readonly string[]): boolean {
  if (left.length !== right.length) return false;
  const sorted = [...right].sort();
  return [...left].sort().every((item, index) => item === sorted[index]);
}

function hasExternalRef(operation: OperationRecord): boolean {
  return Boolean(
    operation.externalRefs.releasesDeploymentId ||
    operation.externalRefs.releasesRequestId,
  );
}

function reasonOf(error: unknown): string {
  if (
    error &&
    typeof error === 'object' &&
    'reason' in error &&
    typeof error.reason === 'string'
  ) {
    return error.reason;
  }
  return 'EXECUTION_FAILED';
}

function isDeploymentError(error: unknown): boolean {
  return (
    !!error &&
    typeof error === 'object' &&
    'domain' in error &&
    'reason' in error
  );
}

function resolve<T>(value: T | (() => T) | undefined): T | undefined {
  if (typeof value === 'function') return (value as () => T)();
  return value;
}

function decode(row: Record<string, unknown>): OperationRecord {
  return {
    operationId: text(row.operationId),
    bindingId: text(row.bindingId),
    type: text(row.type),
    state: text(row.state) as OperationState,
    step: text(row.step),
    attempt: toInt(row.attempt),
    externalRefs: readJson<Record<string, unknown>>(row.externalRefs, {}),
    lastErrorReason: textOrNull(row.lastErrorReason),
    actorId: textOrNull(row.actorId),
    traceId: text(row.traceId),
    nextAttemptAt: toDateOrNull(row.nextAttemptAt),
    createdAt: toDate(row.createdAt),
    finishedAt: toDateOrNull(row.finishedAt),
    leasedBy: textOrNull(row.leasedBy),
    leaseExpiresAt: toDateOrNull(row.leaseExpiresAt),
    leaseGeneration: generationOf(row.leaseGeneration),
    desiredRevision: toInt(row.desiredRevision),
  };
}

function toView(row: OperationRecord): OperationView {
  const retryable = isOrdinaryRetryable(row.state, row.externalRefs);
  return {
    operationId: row.operationId,
    bindingId: row.bindingId,
    type: row.type,
    state: row.state,
    step: row.step,
    attempt: row.attempt,
    externalRefs: row.externalRefs,
    revision: row.desiredRevision,
    traceId: row.traceId,
    error: row.lastErrorReason
      ? { reason: row.lastErrorReason, retryable, step: row.step }
      : null,
    actorId: row.actorId,
    createdAt: iso(row.createdAt),
    finishedAt: isoOrNull(row.finishedAt),
    nextAttemptAt: isoOrNull(row.nextAttemptAt),
  };
}

function stub(operationId: string): OperationRecord {
  const now = new Date(0);
  return {
    operationId,
    bindingId: '',
    type: 'deploy',
    state: 'failed',
    step: 'failed',
    attempt: 1,
    externalRefs: {},
    lastErrorReason: 'OPERATION_NOT_FOUND',
    actorId: null,
    traceId: '',
    nextAttemptAt: null,
    createdAt: now,
    finishedAt: now,
    leasedBy: null,
    leaseExpiresAt: null,
    leaseGeneration: 0,
    desiredRevision: 1,
  };
}
