/**
 * Maps a Releases result onto the Hub runtime snapshot. The Hub keeps
 * `currentReleaseId` only when this snapshot says the release change is
 * healthy. A failed deploy does not ask the Hub to replace it.
 */

export const RUNTIME_STATUSES = [
  'unknown',
  'queued',
  'starting',
  'running',
  'stopped',
  'failed',
  'waiting',
  'degraded',
] as const;

export type RuntimeStatus = (typeof RUNTIME_STATUSES)[number];

export const OPERATION_OUTCOMES = [
  'succeeded',
  'failed',
  'cancelled',
  'needsReview',
] as const;

export type OperationOutcome = (typeof OPERATION_OUTCOMES)[number];

const SECRET_KEY =
  /password|secret|token|credential|authorization|privatekey|apikey|bridgekey/iu;

const HOST_STEPS = new Set([
  'confirmed',
  'runtime',
  'release',
  'cancelled',
  'needs-review',
]);

export interface RuntimeWritebackDraft {
  readonly appId: string;
  readonly bindingId: string;
  readonly hubDeploymentId: string;
  readonly operationId: string;
  readonly operationRevision: number;
  readonly operationType: string;
  readonly operationOutcome: OperationOutcome;
  readonly runtimeStatus: RuntimeStatus;
  readonly releaseId: string | null;
  readonly releasesDeploymentId: string | null;
  readonly hostId: string | null;
  readonly version: string | null;
  /** Digest copied from the Releases observation. Null when that read omitted it. */
  readonly artifactDigest: string | null;
  readonly observedAt: string;
  readonly applyCurrentRelease: boolean;
  readonly errorCode: string | null;
  readonly errorMessage: string | null;
  readonly eventType: string;
}

export interface RuntimeWritebackPayload extends RuntimeWritebackDraft {
  readonly eventSequence: number;
}

export interface HostResultInput {
  readonly type: string;
  readonly outcome: OperationOutcome;
  readonly reason: string | null;
  readonly runtimeState: string | null;
  readonly intendedReleaseId: string | null;
  readonly observedReleaseId: string | null;
  readonly previousReleaseId: string | null;
}

export interface HostResult {
  readonly runtimeStatus: RuntimeStatus;
  readonly releaseId: string | null;
  readonly applyCurrentRelease: boolean;
  readonly operationOutcome: OperationOutcome;
  readonly eventType: string;
}

/** True when the operation reached a host result worth reporting to the Hub. */
export function shouldWriteBack(
  state: string,
  step: string,
  reason: string | null,
): boolean {
  if (reason === 'ILLEGAL_TRANSITION' || reason === 'PERMISSION_DENIED') {
    return false;
  }
  if (
    state !== 'succeeded' &&
    state !== 'failed' &&
    state !== 'cancelled' &&
    state !== 'needsReview'
  ) {
    return false;
  }
  return HOST_STEPS.has(step);
}

/**
 * PRD 10.4. `applyCurrentRelease` is true only for a healthy deploy, upgrade,
 * or rollback. Stop, start, failure, and an unknown host leave the current
 * release alone.
 */
export function mapHostResult(input: HostResultInput): HostResult {
  const capacity =
    input.reason === 'HOST_CAPACITY' || input.runtimeState === 'waiting';
  if (capacity) {
    return result({
      runtimeStatus: 'waiting',
      releaseId: input.previousReleaseId ?? input.observedReleaseId,
      applyCurrentRelease: false,
      operationOutcome:
        input.outcome === 'needsReview' ? 'needsReview' : 'failed',
    });
  }
  if (
    input.outcome === 'needsReview' ||
    input.runtimeState === 'unknown' ||
    (input.runtimeState == null &&
      input.outcome !== 'failed' &&
      input.outcome !== 'cancelled' &&
      input.outcome !== 'succeeded')
  ) {
    return result({
      runtimeStatus: 'unknown',
      releaseId: input.previousReleaseId,
      applyCurrentRelease: false,
      operationOutcome: 'needsReview',
    });
  }
  if (input.outcome === 'cancelled') {
    return result({
      runtimeStatus: normalizeRuntime(input.runtimeState) ?? 'unknown',
      releaseId: input.observedReleaseId ?? input.previousReleaseId,
      applyCurrentRelease: false,
      operationOutcome: 'cancelled',
    });
  }
  if (input.type === 'stop' && input.outcome === 'succeeded') {
    return result({
      runtimeStatus: 'stopped',
      releaseId: input.previousReleaseId ?? input.observedReleaseId,
      applyCurrentRelease: false,
      operationOutcome: 'succeeded',
    });
  }
  if (
    (input.type === 'start' || input.type === 'restart') &&
    input.outcome === 'succeeded'
  ) {
    return result({
      runtimeStatus: 'running',
      releaseId:
        input.previousReleaseId ??
        input.observedReleaseId ??
        input.intendedReleaseId,
      applyCurrentRelease: false,
      operationOutcome: 'succeeded',
    });
  }
  const releaseChange =
    input.type === 'deploy' ||
    input.type === 'upgrade' ||
    input.type === 'rollback';
  if (releaseChange && input.outcome === 'succeeded') {
    const healthy =
      input.runtimeState === 'running' || input.runtimeState === 'starting';
    if (!healthy) {
      return result({
        runtimeStatus: input.runtimeState === 'failed' ? 'failed' : 'unknown',
        releaseId: input.previousReleaseId,
        applyCurrentRelease: false,
        operationOutcome:
          input.runtimeState === 'failed' ? 'failed' : 'needsReview',
      });
    }
    return result({
      runtimeStatus: 'running',
      releaseId: input.intendedReleaseId ?? input.observedReleaseId,
      applyCurrentRelease: true,
      operationOutcome: 'succeeded',
    });
  }
  if (input.outcome === 'failed') {
    const oldStillRunning =
      input.runtimeState === 'running' || input.runtimeState === 'starting';
    if (oldStillRunning) {
      return result({
        runtimeStatus: 'running',
        releaseId: input.observedReleaseId ?? input.previousReleaseId,
        applyCurrentRelease: false,
        operationOutcome: 'failed',
      });
    }
    return result({
      runtimeStatus: 'failed',
      releaseId: null,
      applyCurrentRelease: false,
      operationOutcome: 'failed',
    });
  }
  return result({
    runtimeStatus: normalizeRuntime(input.runtimeState) ?? 'unknown',
    releaseId: input.previousReleaseId,
    applyCurrentRelease: false,
    operationOutcome: input.outcome,
  });
}

/** Drops secret-like keys and bearer tokens before a snapshot is stored. */
export function redactWriteback<T>(value: T): T {
  return redact(value) as T;
}

/** Hash input. Sequence and observation time are delivery facts, not identity. */
export function writebackIdentity(
  draft: RuntimeWritebackDraft,
): Record<string, unknown> {
  return {
    appId: draft.appId,
    applyCurrentRelease: draft.applyCurrentRelease,
    bindingId: draft.bindingId,
    errorCode: draft.errorCode,
    eventType: draft.eventType,
    artifactDigest: draft.artifactDigest,
    hostId: draft.hostId,
    hubDeploymentId: draft.hubDeploymentId,
    operationId: draft.operationId,
    operationOutcome: draft.operationOutcome,
    operationRevision: draft.operationRevision,
    operationType: draft.operationType,
    releaseId: draft.releaseId,
    releasesDeploymentId: draft.releasesDeploymentId,
    runtimeStatus: draft.runtimeStatus,
    version: draft.version,
  };
}

export function sanitizeErrorMessage(value: string | null): string | null {
  if (!value) return null;
  const stripped = value
    .replace(/bearer\s+[a-z0-9._~+/-]+/giu, 'bearer [redacted]')
    .replace(/[A-Za-z0-9+/]{32,}={0,2}/gu, '[redacted]');
  return stripped.length > 500 ? `${stripped.slice(0, 500)}` : stripped;
}

/** Non-empty observation text. Blank and missing values are absent. */
export function observedText(value: string | null | undefined): string | null {
  const text = value?.trim() ?? '';
  return text.length > 0 ? text : null;
}

/**
 * Host id taken from a Releases or Host runtime snapshot.
 * An environment driver id is not an argument and is never filled in here.
 */
export function authoritativeHostId(
  observed: { readonly hostId?: string | null } | null | undefined,
): string | null {
  return observedText(observed?.hostId);
}

/**
 * A confirmed success needs a real host id. A release change also needs the
 * version, digest, and release the observation reported, and that release
 * has to be the one this attempt asked for when the attempt named one.
 */
export function observationSupportsSuccess(
  type: string,
  observed: {
    readonly hostId?: string | null;
    readonly version?: string | null;
    readonly releaseId?: string | null;
    readonly artifactDigest?: string | null;
  } | null,
  intendedReleaseId: string | null,
): boolean {
  if (!authoritativeHostId(observed)) return false;
  if (type !== 'deploy' && type !== 'upgrade' && type !== 'rollback') {
    return true;
  }
  const releaseId = observedText(observed?.releaseId);
  const version = observedText(observed?.version);
  const digest = observedText(observed?.artifactDigest);
  if (!releaseId || !version || !digest) return false;
  if (intendedReleaseId && releaseId !== intendedReleaseId) return false;
  return true;
}

function result(input: Omit<HostResult, 'eventType'>): HostResult {
  return { ...input, eventType: eventTypeOf(input) };
}

function eventTypeOf(input: Omit<HostResult, 'eventType'>): string {
  if (input.operationOutcome === 'succeeded') return 'runtime.success';
  if (input.runtimeStatus === 'waiting') return 'runtime.waiting';
  if (input.runtimeStatus === 'unknown') return 'runtime.unknown';
  if (input.operationOutcome === 'cancelled') return 'runtime.cancelled';
  if (input.operationOutcome === 'failed') return 'runtime.failed';
  return `runtime.${input.operationOutcome}`;
}

function normalizeRuntime(state: string | null): RuntimeStatus | null {
  if (!state) return null;
  if (state === 'dormant') return 'stopped';
  if (state === 'deploying') return 'starting';
  if ((RUNTIME_STATUSES as readonly string[]).includes(state)) {
    return state as RuntimeStatus;
  }
  return null;
}

function redact(value: unknown): unknown {
  if (Array.isArray(value)) return value.map((item) => redact(item));
  if (value && typeof value === 'object') {
    const output: Record<string, unknown> = {};
    for (const [key, child] of Object.entries(value)) {
      if (SECRET_KEY.test(key)) continue;
      output[key] =
        key === 'errorMessage'
          ? sanitizeErrorMessage(typeof child === 'string' ? child : null)
          : redact(child);
    }
    return output;
  }
  return value;
}
