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

export const RETRYABLE_OPERATION_STATES = ['failed', 'needsReview'] as const;

export const ENTERPRISE_DEPLOYMENT_ACTIONS = [
  'view',
  'manage',
  'operate',
] as const;
export type EnterpriseDeploymentAction =
  (typeof ENTERPRISE_DEPLOYMENT_ACTIONS)[number];

export const RESOURCE_TYPE = 'enterpriseDeployment';
export const RESOURCE_ID = 'enterpriseDeployment';

export interface BindingView {
  readonly bindingId: string;
  readonly logicalAppId: string;
  readonly environmentId: string;
  readonly releaseAppId: string | null;
  readonly hostScopeId: string;
  readonly hubDeploymentId: string | null;
  readonly identityMode: IdentityMode;
  readonly identityState: IdentityState;
  readonly configRevision: number;
  readonly lifecycleRevision: number;
  readonly status: BindingStatus;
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
