/** Receipt written when a binding row is created. It is not a lifecycle operation type. */
export const CREATE_OPERATION_TYPE = 'create';

export const IDENTITY_MODES = ['local', 'enterprise'] as const;
export type IdentityMode = (typeof IDENTITY_MODES)[number];

export const IDENTITY_STATES = ['pending', 'active', 'disabled'] as const;
export type IdentityState = (typeof IDENTITY_STATES)[number];

export const BINDING_STATUSES = [
  'pending',
  'active',
  'disabled',
  'needsReview',
] as const;
export type BindingStatus = (typeof BINDING_STATUSES)[number];

export const OPERATION_TYPES = [
  'deploy',
  'upgrade',
  'rollback',
  'start',
  'stop',
  'restart',
  'disable',
  'enable',
  'updateConfig',
  'rotateIdentity',
] as const;
export type OperationType = (typeof OPERATION_TYPES)[number];

export const OPERATION_STATES = [
  'pending',
  'running',
  'waitingApproval',
  'succeeded',
  'failed',
  'needsReview',
  'cancelled',
] as const;
export type OperationState = (typeof OPERATION_STATES)[number];

/** States that hold the binding's single active write slot. */
export const ACTIVE_OPERATION_STATES = [
  'pending',
  'running',
  'waitingApproval',
] as const;

/**
 * Ordinary retry accepts only a confirmed failure. `needsReview` is an
 * unknown result and goes through reconcile, which does not redeploy.
 */
export const RETRYABLE_OPERATION_STATES = ['failed'] as const;

/**
 * Evidence that a failed attempt left no remaining change, or that the
 * change is safe to repeat. Missing and `unknown` are not retryable.
 */
export const SAFE_SIDE_EFFECT_STATES = [
  'none',
  'cleared',
  'idempotent',
] as const;
export type SafeSideEffectState = (typeof SAFE_SIDE_EFFECT_STATES)[number];
export type SideEffectState = SafeSideEffectState | 'unknown';

export function isSafeSideEffectState(
  value: unknown,
): value is SafeSideEffectState {
  return (
    typeof value === 'string' &&
    (SAFE_SIDE_EFFECT_STATES as readonly string[]).includes(value)
  );
}

export function isOrdinaryRetryable(
  state: string,
  externalRefs: Readonly<Record<string, unknown>> | null | undefined,
): boolean {
  return (
    state === 'failed' && isSafeSideEffectState(externalRefs?.sideEffectState)
  );
}

/**
 * A failure observed before any deployment call is `none`. A deployment id
 * plus a completed failure step is `cleared`. A call that was in flight is
 * `unknown` and must be reconciled.
 */
export function inferSideEffectState(
  operation: {
    readonly step: string;
    readonly externalRefs: Readonly<Record<string, unknown>>;
  },
  failureStep: string,
): SideEffectState {
  const marked = operation.externalRefs.sideEffectState;
  if (marked === 'unknown' || marked === 'applied') return 'unknown';
  if (isSafeSideEffectState(marked) && operation.step !== 'calling-releases') {
    return marked;
  }
  if (
    operation.step === 'calling-releases' ||
    failureStep === 'calling-releases'
  ) {
    return 'unknown';
  }
  const sawDeployment =
    typeof operation.externalRefs.releasesDeploymentId === 'string' &&
    operation.externalRefs.releasesDeploymentId.length > 0;
  if (
    sawDeployment &&
    (failureStep === 'release' || failureStep === 'runtime')
  ) {
    return 'cleared';
  }
  if (sawDeployment) return 'unknown';
  return 'none';
}

/** Types this release executes. The others return OPERATION_TYPE_NOT_SUPPORTED. */
export const EXECUTABLE_OPERATION_TYPES = [
  'deploy',
  'upgrade',
  'rollback',
  'start',
  'stop',
  'restart',
] as const;
export type ExecutableOperationType =
  (typeof EXECUTABLE_OPERATION_TYPES)[number];

export function isExecutableOperationType(
  type: string,
): type is ExecutableOperationType {
  return (EXECUTABLE_OPERATION_TYPES as readonly string[]).includes(type);
}

const OPERATION_TRANSITIONS: Readonly<
  Record<OperationState, readonly OperationState[]>
> = {
  pending: ['running', 'failed', 'cancelled'],
  running: [
    'waitingApproval',
    'succeeded',
    'failed',
    'cancelled',
    'needsReview',
  ],
  waitingApproval: ['running', 'failed', 'cancelled'],
  needsReview: ['running', 'succeeded', 'failed', 'cancelled'],
  failed: [],
  succeeded: [],
  cancelled: [],
};

/** Same-state writes renew a lease or refresh refs. Other moves follow the matrix. */
export function canTransition(
  from: OperationState,
  to: OperationState,
): boolean {
  if (from === to) return true;
  return OPERATION_TRANSITIONS[from].includes(to);
}

export const ENTERPRISE_DEPLOYMENT_ACTIONS = [
  'view',
  'manage',
  'operate',
] as const;
export type EnterpriseDeploymentAction =
  (typeof ENTERPRISE_DEPLOYMENT_ACTIONS)[number];

export const RESOURCE_TYPE = 'enterpriseDeployment';
export const RESOURCE_ID = 'enterpriseDeployment';

/** Hub facts accepted when the binding was created. */
export interface HubPolicySnapshot {
  readonly deploymentId: string;
  readonly appId: string;
  readonly environment: string;
  readonly status: string;
  readonly releaseEligible: boolean;
  readonly appReleaseEligible: boolean;
  readonly allowedHosts: readonly string[];
  readonly allowedArtifactSources: readonly string[];
  readonly identityMode: string | null;
  readonly configProfile: string | null;
  readonly hostScopeId: string;
}

export interface BindingView {
  readonly bindingId: string;
  readonly logicalAppId: string;
  readonly environmentId: string;
  readonly releaseAppId: string | null;
  readonly hostScopeId: string;
  readonly hubDeploymentId: string | null;
  readonly hubEnvironment: string | null;
  readonly hubPolicySnapshot: HubPolicySnapshot | null;
  readonly identityMode: IdentityMode;
  readonly identityState: IdentityState;
  readonly configRevision: number;
  readonly lifecycleRevision: number;
  readonly status: BindingStatus;
  /** Set only after a verified successful deploy. Null while the binding is pending. */
  readonly currentDeploymentId: string | null;
  /** Release recorded with `currentDeploymentId`. Null while the binding is pending. */
  readonly currentReleaseId: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface OperationErrorView {
  readonly reason: string;
  readonly retryable: boolean;
  readonly step: string;
}

export interface OperationView {
  readonly operationId: string;
  readonly bindingId: string;
  readonly type: string;
  readonly state: OperationState;
  readonly step: string;
  readonly attempt: number;
  readonly externalRefs: Readonly<Record<string, unknown>>;
  readonly revision: number;
  readonly traceId: string;
  readonly error: OperationErrorView | null;
  readonly actorId: string | null;
  readonly createdAt: string;
  readonly finishedAt: string | null;
  readonly nextAttemptAt: string | null;
}

export interface Page<T> {
  readonly items: readonly T[];
  readonly total: number;
  readonly page: number;
  readonly pageSize: number;
}

export interface CreateBindingInput {
  readonly appId: string;
  readonly environmentId: string;
  readonly identityMode: IdentityMode;
  readonly publicBaseUrl: string;
  readonly releaseAppId?: string;
  readonly configProfileId?: string;
  /** Required when identityMode is enterprise. Forbidden when it is local. */
  readonly hubDeploymentId?: string;
}

export interface AdoptConflict {
  readonly code: string;
  readonly message: string;
}

export interface AdoptDryRunView {
  readonly dryRun: true;
  readonly bindingId: string;
  readonly conflicts: readonly AdoptConflict[];
  readonly proposed: {
    readonly releaseAppId: string;
    readonly hubDeploymentId: string | null;
    readonly hostScopeId: string;
    readonly environmentId: string;
  };
  readonly target: {
    readonly binding: BindingView;
    readonly releaseApp: {
      readonly id: string;
      readonly environmentId: string;
      readonly name: string;
    } | null;
  };
}

export interface AdoptInput {
  readonly releaseAppId: string;
  readonly hubDeploymentId?: string;
  readonly expectedRevision: number;
  readonly dryRun: boolean;
  readonly confirmed: boolean;
}

export interface CreateOperationInput {
  readonly type: OperationType;
  readonly expectedRevision: number;
  readonly parameters: Readonly<Record<string, unknown>>;
}

export interface RetryOperationInput {
  readonly expectedRevision: number;
  readonly reason: string;
}

/** Reason only. The caller cannot submit the result reconcile should find. */
export interface ReconcileOperationInput {
  readonly reason: string;
}

/** Assignment role stored on a binding. It is not the Permission Set key. */
export const PUBLISHER_ASSIGNMENT_ROLES = ['publisher', 'observer'] as const;
export type PublisherAssignmentRole =
  (typeof PUBLISHER_ASSIGNMENT_ROLES)[number];

export interface PublisherAssignmentView {
  readonly assignmentId: string;
  readonly bindingId: string;
  readonly userId: string;
  readonly role: PublisherAssignmentRole;
  readonly grantedBy: string | null;
  readonly grantedAt: string;
  readonly revokedAt: string | null;
  readonly revision: number;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface GrantPublisherInput {
  readonly userId: string;
  readonly role: PublisherAssignmentRole;
}
