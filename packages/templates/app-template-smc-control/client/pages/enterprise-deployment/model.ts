export interface DeploymentBinding {
  readonly bindingId: string;
  readonly logicalAppId: string;
  readonly environmentId: string;
  readonly releaseAppId: string | null;
  readonly hostScopeId: string;
  readonly hubDeploymentId: string | null;
  readonly hubEnvironment: string | null;
  readonly status: string;
  readonly lifecycleRevision: number;
  readonly updatedAt: string;
}

export interface DeploymentOperation {
  readonly operationId: string;
  readonly type: string;
  readonly state: string;
  readonly step: string;
  readonly attempt: number;
  readonly actorId: string | null;
  readonly createdAt: string;
  readonly externalRefs: Readonly<Record<string, unknown>>;
  readonly error: {
    readonly reason: string;
    readonly retryable?: boolean;
  } | null;
}

export interface PublisherAssignment {
  readonly assignmentId: string;
  readonly userId: string;
  readonly role: string;
  readonly grantedAt: string;
}

export type RuntimeLabel =
  | 'unknown'
  | 'queued'
  | 'starting'
  | 'running'
  | 'stopped'
  | 'failed'
  | 'waiting'
  | 'degraded';

/** Display status from the latest operation. The server remains the authority. */
export function runtimeFromOperation(
  operation: DeploymentOperation | undefined,
): RuntimeLabel {
  if (!operation) return 'unknown';
  if (operation.state === 'needsReview' || operation.state === 'cancelled') {
    return 'unknown';
  }
  if (operation.state === 'waitingApproval') return 'waiting';
  if (operation.state === 'pending' || operation.state === 'running') {
    return 'starting';
  }
  if (operation.state === 'failed') return 'failed';
  if (operation.state === 'succeeded' && operation.type === 'stop') {
    return 'stopped';
  }
  if (operation.state === 'succeeded') return 'running';
  return 'unknown';
}

export function textRef(
  refs: Readonly<Record<string, unknown>>,
  key: string,
): string | null {
  const value = refs[key];
  return typeof value === 'string' && value.length > 0 ? value : null;
}

/** Read a text control from FormData without Object stringification. */
export function formField(form: FormData, name: string, fallback = ''): string {
  const value = form.get(name);
  return typeof value === 'string' ? value : fallback;
}
