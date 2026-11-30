import type { DatabaseManager } from '@nocobase/db';

import { deploymentError } from '../errors.js';
import { ACTIVE_OPERATION_STATES } from '../model.js';
import type { HubPolicySnapshot } from '../model.js';
import { readJson, text, textOrNull } from '../rows.js';
import { tables } from '../tables.js';
import {
  assembleAdmissionInput,
  type AdmissionEvidence,
} from './admission-facts.js';
import type { AdmissionDecisionSnapshot, HubRegistryPort } from './ports.js';

const ACTIVE_STATES: readonly string[] = ACTIVE_OPERATION_STATES;

export interface ManagedOperationRequest {
  readonly appId: string;
  readonly action: 'deploy' | 'rollback' | 'start' | 'stop' | 'restart';
  readonly releaseId?: string;
  readonly environmentId: string;
  readonly actor: {
    readonly userId: string | null;
    readonly kind: string;
  };
}

interface ManagedBinding {
  readonly bindingId: string;
  readonly releaseAppId: string;
  readonly environmentId: string;
  readonly hostScopeId: string;
  readonly hubDeploymentId: string;
  readonly hubPolicySnapshot: HubPolicySnapshot | null;
  readonly status: string;
}

interface ManagedOperation {
  readonly operationId: string;
  readonly type: string;
  readonly state: string;
  readonly releaseId: string | null;
  readonly leaseGeneration: number | null;
}

/**
 * Releases calls this before deploy, rollback, start, stop, restart, and
 * before an approved request starts a deployment. No binding means the app
 * is unmanaged and the call returns. A managed app needs an active operation
 * and a matching approved decision that has not expired.
 *
 * A pending binding may take its first deploy when that decision matches
 * this operation, binding, and digest. Other lifecycle actions still need
 * an active binding. The decision's lease generation is compared only when
 * the decision recorded one.
 */
export class ManagedOperationGate {
  public constructor(
    private readonly options: {
      readonly database: DatabaseManager;
      readonly hub: HubRegistryPort | (() => HubRegistryPort);
      readonly evidence: AdmissionEvidence | (() => AdmissionEvidence);
      readonly now?: () => Date;
    },
  ) {}

  public async assertAllowed(input: ManagedOperationRequest): Promise<void> {
    const binding = await this.findBinding(input.appId);
    if (!binding) return;
    if (binding.environmentId !== input.environmentId) {
      throw operationRequired(
        'The deployment binding does not match this environment.',
      );
    }
    const operation = await this.findOperation(binding.bindingId, input.action);
    if (!operation) {
      throw operationRequired(
        'A managed application needs an active Enterprise Deployment operation.',
      );
    }
    if (!bindingMayDeploy(binding.status, operation.type)) {
      throw operationRequired('The deployment binding is not active.');
    }
    const releaseId = input.releaseId ?? operation.releaseId ?? undefined;
    if (
      input.releaseId &&
      operation.releaseId &&
      operation.releaseId !== input.releaseId
    ) {
      throw operationRequired(
        'The active operation does not match this release.',
      );
    }
    if (!releaseId) {
      throw operationRequired('The active operation does not name a release.');
    }
    const hub = resolve(this.options.hub);
    const currentReleaseId = await this.currentRelease(
      hub,
      binding.hubDeploymentId,
      operation.operationId,
    );
    const evidence = resolve(this.options.evidence);
    const body = await assembleAdmissionInput(evidence, {
      bindingId: binding.bindingId,
      hubDeploymentId: binding.hubDeploymentId,
      environmentId: binding.environmentId,
      hostScopeId: binding.hostScopeId,
      hubPolicySnapshot: binding.hubPolicySnapshot,
      operationId: operation.operationId,
      releaseId,
      leaseGeneration: operation.leaseGeneration,
      actorUserId: input.actor.userId,
      appId: input.appId,
      ...(currentReleaseId !== undefined ? { currentReleaseId } : {}),
    });
    if (!hub.evaluateAdmission) {
      throw deploymentError(
        'UNAVAILABLE',
        'HUB_BRIDGE_UNAVAILABLE',
        'The Identity Hub admission client is not configured.',
      );
    }
    let decision: AdmissionDecisionSnapshot;
    try {
      decision = await hub.evaluateAdmission(body, operation.operationId);
    } catch (error) {
      if (isDeploymentError(error)) throw error;
      throw deploymentError(
        'UNAVAILABLE',
        'HUB_BRIDGE_UNAVAILABLE',
        'The Identity Hub ControlBridge did not respond while evaluating admission.',
      );
    }
    assertDecision(decision, {
      operationId: operation.operationId,
      bindingId: binding.bindingId,
      releaseId,
      artifactDigest:
        typeof body.artifact?.artifactDigest === 'string'
          ? body.artifact.artifactDigest
          : null,
      policyHash: body.policyHash,
      leaseGeneration: operation.leaseGeneration,
      now: this.options.now?.() ?? new Date(),
    });
  }

  /**
   * The Hub's current release, so the admission body can name initial, same,
   * or upgrade. A missing read method leaves the relation unset. A failed
   * read fails closed.
   */
  private async currentRelease(
    hub: HubRegistryPort,
    hubDeploymentId: string,
    traceId: string,
  ): Promise<string | null | undefined> {
    if (!hub.readDeployment) return undefined;
    let fresh: Awaited<ReturnType<HubRegistryPort['readDeployment']>>;
    try {
      fresh = await hub.readDeployment(hubDeploymentId, traceId);
    } catch (error) {
      if (isDeploymentError(error)) throw error;
      throw deploymentError(
        'UNAVAILABLE',
        'HUB_BRIDGE_UNAVAILABLE',
        'The Identity Hub ControlBridge did not respond while reading the deployment.',
      );
    }
    if (!fresh) {
      throw deploymentError(
        'FAILED_PRECONDITION',
        'HUB_DEPLOYMENT_NOT_FOUND',
        'The Identity Hub has no deployment with this id.',
      );
    }
    if (fresh.status !== 'active' || fresh.releaseEligible !== true) {
      throw deploymentError(
        'FAILED_PRECONDITION',
        'HUB_DEPLOYMENT_NOT_ACTIVE',
        'The Hub deployment is not active and release eligible.',
      );
    }
    return fresh.currentReleaseId === undefined
      ? undefined
      : fresh.currentReleaseId;
  }

  private async findBinding(appId: string): Promise<ManagedBinding | null> {
    const row = await this.options.database
      .connection()
      .query.selectFrom(tables.bindings)
      .select([
        'bindingId',
        'releaseAppId',
        'environmentId',
        'hostScopeId',
        'hubDeploymentId',
        'hubPolicySnapshot',
        'status',
      ])
      .where('releaseAppId', '=', appId)
      .executeTakeFirst();
    if (!row) return null;
    const hubDeploymentId = textOrNull(row.hubDeploymentId);
    // A local binding has a release app and no Hub deployment. It stays on
    // the native Releases path. Enterprise bindings always name a Hub deployment.
    if (!hubDeploymentId) return null;
    return {
      bindingId: text(row.bindingId),
      releaseAppId: text(row.releaseAppId),
      environmentId: text(row.environmentId),
      hostScopeId: text(row.hostScopeId),
      hubDeploymentId,
      hubPolicySnapshot: readJson<HubPolicySnapshot | null>(
        row.hubPolicySnapshot,
        null,
      ),
      status: text(row.status),
    };
  }

  private async findOperation(
    bindingId: string,
    action: ManagedOperationRequest['action'],
  ): Promise<ManagedOperation | null> {
    const types = action === 'deploy' ? ['deploy', 'upgrade'] : [action];
    const row = await this.options.database
      .connection()
      .query.selectFrom(tables.operations)
      .select(['operationId', 'type', 'state', 'externalRefs'])
      .where('bindingId', '=', bindingId)
      .where('type', 'in', types)
      .where('state', 'in', [...ACTIVE_STATES])
      .orderBy('createdAt', 'desc')
      .executeTakeFirst();
    if (!row) return null;
    const refs = readJson<Record<string, unknown>>(row.externalRefs, {});
    const releaseId =
      typeof refs.releaseId === 'string' && refs.releaseId.trim()
        ? refs.releaseId.trim()
        : null;
    return {
      operationId: text(row.operationId),
      type: text(row.type),
      state: text(row.state),
      releaseId,
      leaseGeneration: integerOrNull(refs.leaseGeneration),
    };
  }
}

/** Active bindings run. A pending binding may take its first deploy only. */
function bindingMayDeploy(status: string, operationType: string): boolean {
  if (status === 'active') return true;
  return status === 'pending' && operationType === 'deploy';
}

function integerOrNull(value: unknown): number | null {
  if (typeof value === 'number' && Number.isInteger(value)) return value;
  if (typeof value === 'string' && /^-?\d+$/u.test(value)) return Number(value);
  return null;
}

function resolve<T>(value: T | (() => T)): T {
  return typeof value === 'function' ? (value as () => T)() : value;
}

function operationRequired(message: string) {
  return deploymentError(
    'FAILED_PRECONDITION',
    'ENTERPRISE_DEPLOYMENT_OPERATION_REQUIRED',
    message,
  );
}

function assertDecision(
  decision: AdmissionDecisionSnapshot,
  expected: {
    readonly operationId: string;
    readonly bindingId: string;
    readonly releaseId: string;
    readonly artifactDigest: string | null;
    readonly policyHash: string;
    readonly leaseGeneration: number | null;
    readonly now: Date;
  },
): void {
  if (decision.outcome !== 'approved') {
    throw rejected(decision);
  }
  const expiresAt = decision.expiresAt
    ? Date.parse(decision.expiresAt)
    : Number.NaN;
  if (!Number.isFinite(expiresAt) || expiresAt <= expected.now.getTime()) {
    throw deploymentError(
      'FAILED_PRECONDITION',
      'ADMISSION_REJECTED',
      'The admission decision has expired.',
    );
  }
  if (
    decision.leaseGeneration != null &&
    decision.leaseGeneration !== expected.leaseGeneration
  ) {
    throw deploymentError(
      'FAILED_PRECONDITION',
      'ADMISSION_REJECTED',
      'The admission decision does not match this attempt lease generation.',
    );
  }
  if (
    decision.operationId !== expected.operationId ||
    decision.bindingId !== expected.bindingId ||
    decision.releaseId !== expected.releaseId ||
    decision.policyHash !== expected.policyHash ||
    (expected.artifactDigest !== null &&
      decision.artifactDigest !== expected.artifactDigest)
  ) {
    throw deploymentError(
      'FAILED_PRECONDITION',
      'ADMISSION_REJECTED',
      'The admission decision does not match this operation, release, digest, or policy.',
    );
  }
}

function rejected(decision: AdmissionDecisionSnapshot) {
  const failed = new Set(
    decision.checks.filter((item) => !item.pass).map((item) => item.name),
  );
  if (failed.has('approvalPresent')) {
    return deploymentError(
      'FAILED_PRECONDITION',
      'APPROVAL_REQUIRED',
      'This environment requires an approved deployment request.',
    );
  }
  if (failed.has('publisherPermission')) {
    return deploymentError(
      'PERMISSION_DENIED',
      'PUBLISHER_NOT_ASSIGNED',
      'The publisher is not assigned to this binding.',
    );
  }
  if (failed.has('hostHealthy')) {
    return deploymentError(
      'FAILED_PRECONDITION',
      'HOST_UNHEALTHY',
      'The host is not healthy or has no capacity.',
    );
  }
  if (failed.has('trustedSource')) {
    return deploymentError(
      'FAILED_PRECONDITION',
      'ARTIFACT_ATTESTATION_MISSING',
      'The release has no trusted build attestation.',
    );
  }
  if (failed.has('manifestDigest')) {
    return deploymentError(
      'FAILED_PRECONDITION',
      'ARTIFACT_DIGEST_MISMATCH',
      'The artifact digest does not match the manifest.',
    );
  }
  return deploymentError(
    'FAILED_PRECONDITION',
    'ADMISSION_REJECTED',
    decision.reason ?? 'Release admission was rejected.',
  );
}

function isDeploymentError(error: unknown): error is { reason: string } {
  return (
    !!error &&
    typeof error === 'object' &&
    'reason' in error &&
    typeof (error as { reason?: unknown }).reason === 'string' &&
    'domain' in error
  );
}
