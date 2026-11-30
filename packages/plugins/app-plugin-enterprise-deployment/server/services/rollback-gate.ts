/**
 * Pure checks for a rollback source. The executor loads the binding and the
 * Releases deployment, then stores the decision on the operation. Nothing
 * here writes a deployment or changes a historical success record.
 */

export type MigrationCompatibility = 'compatible' | 'incompatible' | 'unknown';

export interface RollbackSourceFacts {
  readonly id: string;
  readonly appId: string;
  readonly status: string;
  /** Digest stored on the historical deployment. */
  readonly artifactDigest: string | null;
  /** Digest read again from the release artifact. */
  readonly recheckedDigest: string | null;
  readonly migrationCompatibility: MigrationCompatibility;
}

export interface RollbackGateFacts {
  readonly bindingStatus: string;
  readonly releaseAppId: string;
  readonly rollbackToDeploymentId: string | null;
  readonly source: RollbackSourceFacts | null;
  /** Binding success pointer, or the Releases current deployment. */
  readonly fromDeploymentId: string | null;
  readonly concurrentOperationId: string | null;
}

export type RollbackGateDecision =
  | {
      readonly ok: true;
      readonly rollbackToDeploymentId: string;
      readonly fromDeploymentId: string;
    }
  | { readonly ok: false; readonly reason: string };

export function evaluateRollbackGate(
  facts: RollbackGateFacts,
): RollbackGateDecision {
  if (facts.bindingStatus !== 'active') {
    return { ok: false, reason: 'BINDING_NOT_ACTIVE' };
  }
  const rollbackToDeploymentId = clean(facts.rollbackToDeploymentId);
  if (!rollbackToDeploymentId) {
    return { ok: false, reason: 'ROLLBACK_TARGET_REQUIRED' };
  }
  const source = facts.source;
  if (!source || clean(source.id) !== rollbackToDeploymentId) {
    return { ok: false, reason: 'ROLLBACK_SOURCE_NOT_FOUND' };
  }
  if (!facts.releaseAppId || source.appId !== facts.releaseAppId) {
    return { ok: false, reason: 'ROLLBACK_SOURCE_APP_MISMATCH' };
  }
  if (source.status !== 'succeeded') {
    return { ok: false, reason: 'ROLLBACK_SOURCE_NOT_SUCCEEDED' };
  }
  if (!digestsMatch(source.artifactDigest, source.recheckedDigest)) {
    return { ok: false, reason: 'ROLLBACK_ARTIFACT_UNAVAILABLE' };
  }
  if (source.migrationCompatibility === 'unknown') {
    return { ok: false, reason: 'ROLLBACK_MIGRATION_UNDECLARED' };
  }
  if (source.migrationCompatibility !== 'compatible') {
    return { ok: false, reason: 'ROLLBACK_MIGRATION_INCOMPATIBLE' };
  }
  const fromDeploymentId = clean(facts.fromDeploymentId);
  if (!fromDeploymentId) {
    return { ok: false, reason: 'ROLLBACK_CURRENT_UNKNOWN' };
  }
  if (clean(facts.concurrentOperationId)) {
    return { ok: false, reason: 'BINDING_OPERATION_ACTIVE' };
  }
  return { ok: true, rollbackToDeploymentId, fromDeploymentId };
}

/**
 * A release may roll back only when it declares compatibility. A full
 * migration plan (risk, backup, and rollback) is that declaration. An
 * explicit incompatible value blocks even when the plan is present.
 */
export function migrationCompatibilityFromManifest(
  manifest: Readonly<Record<string, unknown>> | null | undefined,
): MigrationCompatibility {
  if (!manifest) return 'unknown';
  const declared = manifest.migrationCompatibility;
  if (declared === 'incompatible') return 'incompatible';
  if (declared === 'compatible') return 'compatible';
  const plan = record(manifest.migrationPlan) ?? record(manifest.migration);
  if (!plan) return 'unknown';
  if (
    plan.compatible === false ||
    plan.migrationCompatibility === 'incompatible'
  ) {
    return 'incompatible';
  }
  if (field(plan.risk) && field(plan.backup) && field(plan.rollback)) {
    return 'compatible';
  }
  return 'unknown';
}

function digestsMatch(
  recorded: string | null,
  rechecked: string | null,
): boolean {
  const left = digestKey(recorded);
  const right = digestKey(rechecked);
  return left !== null && left === right;
}

function digestKey(value: string | null): string | null {
  if (!value) return null;
  const trimmed = value.trim().toLowerCase();
  if (!trimmed) return null;
  const bare = trimmed.startsWith('sha256:') ? trimmed.slice(7) : trimmed;
  return bare.length > 0 ? bare : null;
}

function clean(value: string | null): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function record(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function field(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}
