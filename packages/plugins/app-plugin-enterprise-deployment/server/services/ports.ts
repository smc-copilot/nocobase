import type { RuntimeWritebackPayload } from './runtime-snapshot.js';

/**
 * Ports the orchestrator uses instead of writing another plugin's tables.
 *
 * `ReleasesPort` is satisfied by `releasesToken` when that plugin is registered.
 * Tests bind a stub. `HubRegistryPort.configured` is false when the Control
 * process has no Hub URL or registry-read key. Local bindings may then record
 * local-only validation. Enterprise bindings and a required Hub fail closed.
 */

export interface ReleaseEnvironment {
  readonly id: string;
  /** Driver id. Stored on the binding as hostScopeId. */
  readonly driver: string;
}

export interface ReleaseAppSnapshot {
  readonly id: string;
  readonly environmentId: string;
  readonly name: string;
}

export interface ReleasesPort {
  findEnvironment(environmentId: string): Promise<ReleaseEnvironment | null>;
  findReleaseApp(releaseAppId: string): Promise<ReleaseAppSnapshot | null>;
  allocateReleaseApp(input: {
    readonly logicalAppId: string;
    readonly environmentId: string;
    readonly publicBaseUrl: string;
  }): Promise<ReleaseAppSnapshot>;
  /**
   * Lifecycle calls use the acting user. `allocateReleaseApp` stays a system
   * allocation. A port that cannot execute leaves these unset.
   */
  deploy?(input: ReleaseDeployCall): Promise<ReleaseDeploymentSnapshot>;
  rollback?(input: ReleaseRollbackCall): Promise<ReleaseDeploymentSnapshot>;
  start?(input: ReleaseAppCall): Promise<ReleaseRuntimeSnapshot>;
  stop?(input: ReleaseAppCall): Promise<ReleaseRuntimeSnapshot>;
  restart?(input: ReleaseAppCall): Promise<ReleaseRuntimeSnapshot>;
  getDeployment?(
    input: ReleaseDeploymentCall,
  ): Promise<ReleaseDeploymentSnapshot | null>;
  runtimeStatus?(appId: string): Promise<ReleaseRuntimeSnapshot | null>;
  environmentProtected?(environmentId: string): Promise<boolean>;
  /**
   * True when the environment is protected or still carries `requiresApproval`.
   * Those deployments stay in `waitingApproval` until a different person approves.
   */
  environmentRequiresApproval?(environmentId: string): Promise<boolean>;
  createRequest?(input: ReleaseRequestCall): Promise<ReleaseRequestSnapshot>;
  getRequest?(input: {
    readonly userId: string;
    readonly requestId: string;
  }): Promise<ReleaseRequestSnapshot | null>;
  currentReleaseId?(input: ReleaseAppCall): Promise<string | null>;
  /**
   * The deployment the release application is running, when the port can
   * read it. Used as `fromDeploymentId` when the binding has no pointer yet.
   */
  currentDeploymentId?(input: ReleaseAppCall): Promise<string | null>;
}

export interface HubAppView {
  readonly appId: string;
  readonly status: string;
  readonly displayName: string;
  readonly releaseEligible: boolean;
}

/** Deployment facts Control reads before it will bind an enterprise target. */
export interface HubDeploymentView {
  readonly deploymentId: string;
  readonly appId: string;
  readonly environment: string;
  readonly status: string;
  readonly releaseEligible: boolean;
  readonly allowedHosts: readonly string[];
  readonly allowedArtifactSources: readonly string[];
  readonly identityMode?: string;
  readonly configProfile?: string;
  /**
   * Hub's current release, when the deployment read includes it.
   * `null` means the Hub has no current release. Omitted means the read
   * did not say.
   */
  readonly currentReleaseId?: string | null;
}

export interface AdmissionCheckSnapshot {
  readonly name: string;
  readonly pass: boolean;
}

/** Decision the Hub returns from `POST /identityHub/admission/evaluate`. */
export interface AdmissionDecisionSnapshot {
  readonly decisionId: string;
  readonly deploymentId: string;
  readonly operationId: string | null;
  readonly bindingId: string | null;
  readonly releaseId: string | null;
  readonly artifactDigest: string | null;
  readonly policyHash: string | null;
  /**
   * Set when the decision was bound to an executor lease generation.
   * Stage two compares it only when it is present.
   */
  readonly leaseGeneration?: number | null;
  readonly outcome: 'approved' | 'rejected';
  readonly expiresAt: string | null;
  readonly reason: string | null;
  readonly checks: readonly AdmissionCheckSnapshot[];
}

/**
 * Body Control sends to release admission. Evidence refs are assembled on
 * this server. The Hub fails a check when the corresponding fact is missing.
 */
export interface EvaluateAdmissionRequest {
  readonly deploymentId: string;
  readonly operationId: string;
  /** Same attempt as `operationId`. The Hub stores it on the decision. */
  readonly attemptId?: string;
  /**
   * Present once the operation has a lease generation. The Hub stores it
   * and will not treat a decision for another generation as this attempt.
   */
  readonly leaseGeneration?: number;
  readonly bindingId: string;
  readonly targetReleaseId: string;
  readonly policyHash: string;
  readonly versionRelation?: 'initial' | 'upgrade' | 'same' | 'downgrade';
  readonly policy?: {
    readonly repository?: string;
    readonly branch?: string;
    readonly commit?: string;
  };
  readonly artifact?: Record<string, unknown>;
  readonly host?: Record<string, unknown>;
  readonly publisher?: Record<string, unknown>;
  readonly approval?: Record<string, unknown>;
  readonly migration?: Record<string, unknown>;
}

export interface HubRegistryPort {
  /**
   * False when Hub URL or registry-read key is unset. The client methods throw
   * `HUB_BRIDGE_NOT_CONFIGURED` instead of calling the Hub.
   */
  readonly configured: boolean;
  readApp(appId: string, traceId: string): Promise<HubAppView | null>;
  readDeployment(
    deploymentId: string,
    traceId: string,
  ): Promise<HubDeploymentView | null>;
  /**
   * Release admission. Uses the admission key, not the registry-read key.
   * A missing credential or an unreachable Hub fails closed.
   */
  evaluateAdmission?(
    input: EvaluateAdmissionRequest,
    traceId: string,
  ): Promise<AdmissionDecisionSnapshot>;
  /**
   * PUT runtime snapshot. Uses the writeback key, not the registry-read key.
   * A missing credential fails without calling the Hub.
   */
  writeRuntime?(
    payload: RuntimeWritebackPayload,
    traceId: string,
  ): Promise<void>;
}

export interface ReleaseDeployCall {
  readonly userId: string;
  readonly appId: string;
  readonly releaseId: string;
  readonly idempotencyKey: string;
}

export interface ReleaseRollbackCall {
  readonly userId: string;
  readonly appId: string;
  readonly deploymentId: string;
}

export interface ReleaseAppCall {
  readonly userId: string;
  readonly appId: string;
}

export interface ReleaseDeploymentCall extends ReleaseAppCall {
  readonly deploymentId: string;
}

export interface ReleaseRequestCall extends ReleaseAppCall {
  readonly releaseId?: string;
  readonly rollbackToDeploymentId?: string;
}

export interface ReleaseDeploymentSnapshot {
  readonly id: string;
  readonly appId: string;
  readonly releaseId: string;
  readonly status:
    | 'queued'
    | 'deploying'
    | 'cancelling'
    | 'cancelled'
    | 'succeeded'
    | 'failed';
  readonly requestId: string | null;
  readonly error: string | null;
  /**
   * Digest of the artifact that deployment ran. Absent when the release
   * record has no checksum to re-check.
   */
  readonly artifactDigest?: string | null;
  /** Release version from the Releases record. Absent when that read omitted it. */
  readonly version?: string | null;
}

export interface ReleaseRuntimeSnapshot {
  readonly state: string;
  readonly available: boolean;
  /**
   * Runtime id from the Host observation. Null when the Host did not report
   * one. This is never the environment driver (`hostScopeId`).
   */
  readonly hostId?: string | null;
  /** Version the Host or the current release record reported. */
  readonly version?: string | null;
  /** Release the Host or the current deployment is actually running. */
  readonly releaseId?: string | null;
  /** Artifact digest the release record or the host run reported. */
  readonly artifactDigest?: string | null;
}

export interface ReleaseRequestSnapshot {
  readonly id: string;
  readonly appId: string;
  readonly releaseId: string;
  readonly status: string;
  readonly deploymentId: string | null;
  /** Set once an approver decides the request. Absent on a pending request. */
  readonly decidedBy?: string | null;
}

export const LOCAL_ONLY_VALIDATION = 'local-only';
export const HUB_VALIDATION = 'hub';

/** Header the Hub ControlBridge expects. Not a session cookie and not a deployment key. */
export const CONTROL_BRIDGE_KEY_HEADER = 'x-identity-hub-control-bridge-key';

export const HUB_URL_ENV = 'ENTERPRISE_DEPLOYMENT_HUB_URL';
export const HUB_BRIDGE_KEY_ENV = 'ENTERPRISE_DEPLOYMENT_HUB_BRIDGE_KEY';
/** Preferred ControlBridge credential. Falls back to `HUB_BRIDGE_KEY_ENV`. */
export const HUB_REGISTRY_READ_KEY_ENV =
  'ENTERPRISE_DEPLOYMENT_HUB_REGISTRY_READ_KEY';
/**
 * Credential for `admission.evaluate`. Falls back to the legacy bridge key.
 * It does not fall back to the registry-read key. The Hub still accepts that
 * legacy value only when the same secret is configured as the admission key.
 */
export const HUB_ADMISSION_KEY_ENV = 'ENTERPRISE_DEPLOYMENT_HUB_ADMISSION_KEY';
/**
 * Credential for `deployment.writeback`. It does not fall back to the legacy
 * bridge key or the registry-read key.
 */
export const HUB_WRITEBACK_KEY_ENV = 'ENTERPRISE_DEPLOYMENT_HUB_WRITEBACK_KEY';
/** When true, an unconfigured Hub fails closed for every identity mode. */
export const HUB_REQUIRED_ENV = 'ENTERPRISE_DEPLOYMENT_HUB_REQUIRED';
/**
 * JSON object: release environment id → Hub environment
 * (`dev`, `test`, `staging`, or `prod`). Names are not matched loosely.
 */
export const HUB_ENVIRONMENT_MAP_ENV = 'ENTERPRISE_DEPLOYMENT_ENVIRONMENT_MAP';

/** Admission key, then the legacy bridge key. Not the registry-read key. */
export function admissionKeyFromEnv(
  env: NodeJS.ProcessEnv = process.env,
): string {
  return (
    env[HUB_ADMISSION_KEY_ENV]?.trim() || env[HUB_BRIDGE_KEY_ENV]?.trim() || ''
  );
}

/** Writeback key only. No legacy fallback. */
export function writebackKeyFromEnv(
  env: NodeJS.ProcessEnv = process.env,
): string {
  return env[HUB_WRITEBACK_KEY_ENV]?.trim() ?? '';
}

/** Registry read key, then the legacy bridge key. */
export function registryReadKeyFromEnv(
  env: NodeJS.ProcessEnv = process.env,
): string {
  return (
    env[HUB_REGISTRY_READ_KEY_ENV]?.trim() ||
    env[HUB_BRIDGE_KEY_ENV]?.trim() ||
    ''
  );
}

export function hubRequiredFromEnv(
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  const raw = env[HUB_REQUIRED_ENV]?.trim().toLowerCase() ?? '';
  return raw === 'true' || raw === '1';
}

export function environmentMapFromEnv(
  env: NodeJS.ProcessEnv = process.env,
): Readonly<Record<string, string>> {
  const raw = env[HUB_ENVIRONMENT_MAP_ENV]?.trim() ?? '';
  if (raw.length === 0) return {};
  return parseEnvironmentMap(raw);
}

export function parseEnvironmentMap(
  raw: string,
): Readonly<Record<string, string>> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error(
      `${HUB_ENVIRONMENT_MAP_ENV} must be a JSON object mapping release environment ids to Hub environments.`,
    );
  }
  const map = stringRecord(parsed);
  if (!map) {
    throw new Error(
      `${HUB_ENVIRONMENT_MAP_ENV} must be a JSON object mapping release environment ids to Hub environments.`,
    );
  }
  return map;
}

export function stringRecord(
  value: unknown,
): Readonly<Record<string, string>> | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return undefined;
  }
  const map: Record<string, string> = {};
  for (const [key, item] of Object.entries(value)) {
    if (
      key.trim().length === 0 ||
      typeof item !== 'string' ||
      item.trim().length === 0
    ) {
      return undefined;
    }
    map[key] = item.trim();
  }
  return map;
}

/** Service id recorded on Control operations that called the Hub. */
export const CONTROL_BRIDGE_SERVICE_ID = 'enterprise-deployment';
