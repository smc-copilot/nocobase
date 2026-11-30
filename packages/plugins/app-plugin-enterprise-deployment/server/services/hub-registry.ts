import { deploymentError } from '../errors.js';
import {
  CONTROL_BRIDGE_KEY_HEADER,
  HUB_URL_ENV,
  admissionKeyFromEnv,
  type AdmissionDecisionSnapshot,
  type EvaluateAdmissionRequest,
  type HubAppView,
  type HubDeploymentView,
  type HubRegistryPort,
  registryReadKeyFromEnv,
  writebackKeyFromEnv,
} from './ports.js';
import type { RuntimeWritebackPayload } from './runtime-snapshot.js';

export interface HubRegistryClientOptions {
  readonly baseUrl: string;
  readonly key: string;
  /** `admission.evaluate` credential. Falls back is applied by the caller. */
  readonly admissionKey?: string;
  /** `deployment.writeback` credential. No fallback to the registry key. */
  readonly writebackKey?: string;
  readonly fetch?: typeof fetch;
}

interface BridgeSubject {
  readonly noun: 'application' | 'deployment' | 'admission';
  readonly id: string;
  readonly metadataKey: 'appId' | 'deploymentId';
}

/**
 * Control-side client for Identity Hub ControlBridge reads.
 * Sends the bridge key and a trace id. It does not forward cookies or a
 * deployment key.
 */
export class HttpHubRegistry implements HubRegistryPort {
  public readonly configured = true;
  private readonly fetchImpl: typeof fetch;

  public constructor(private readonly options: HubRegistryClientOptions) {
    this.fetchImpl = options.fetch ?? fetch;
  }

  public async readApp(
    appId: string,
    traceId: string,
  ): Promise<HubAppView | null> {
    const subject = applicationSubject(appId);
    const body = await this.readBody(
      `/api/identityHub/controlBridge/apps/${encodeURIComponent(appId)}`,
      traceId,
      subject,
    );
    if (body === null) return null;
    const data = readApp(body);
    if (!data) throw unreadable(subject);
    return data;
  }

  public async readDeployment(
    deploymentId: string,
    traceId: string,
  ): Promise<HubDeploymentView | null> {
    const subject = deploymentSubject(deploymentId);
    const body = await this.readBody(
      `/api/identityHub/controlBridge/deployments/${encodeURIComponent(deploymentId)}`,
      traceId,
      subject,
    );
    if (body === null) return null;
    const data = readDeployment(body);
    if (!data) throw unreadable(subject);
    return data;
  }

  public async evaluateAdmission(
    input: EvaluateAdmissionRequest,
    traceId: string,
  ): Promise<AdmissionDecisionSnapshot> {
    const key = this.options.admissionKey?.trim() ?? '';
    if (!key) {
      throw deploymentError(
        'UNAVAILABLE',
        'HUB_BRIDGE_UNAVAILABLE',
        'The Identity Hub admission credential is not configured.',
      );
    }
    const url = new URL(
      '/api/identityHub/admission/evaluate',
      this.options.baseUrl,
    );
    let response: Response;
    try {
      response = await this.fetchImpl(url, {
        method: 'POST',
        headers: {
          accept: 'application/json',
          'content-type': 'application/json',
          [CONTROL_BRIDGE_KEY_HEADER]: key,
          'x-identity-hub-control-bridge-scope': 'admission.evaluate',
          'x-request-id': traceId,
        },
        body: JSON.stringify(input),
        signal: AbortSignal.timeout(10_000),
      });
    } catch {
      throw deploymentError(
        'UNAVAILABLE',
        'HUB_BRIDGE_UNAVAILABLE',
        'The Identity Hub ControlBridge did not respond while evaluating admission.',
      );
    }
    if (!response.ok) {
      const hubReason = await readHubReason(response);
      if (hubReason === 'IDENTITY_HUB_ADMISSION_DECISION_REUSE') {
        throw deploymentError(
          'FAILED_PRECONDITION',
          'ADMISSION_REJECTED',
          'The Identity Hub refused to reuse an admission decision.',
          { hubReason },
        );
      }
      throw bridgeHttpError(
        {
          noun: 'admission',
          id: input.deploymentId,
          metadataKey: 'deploymentId',
        },
        response.status,
        hubReason,
      );
    }
    let body: unknown;
    try {
      body = await response.json();
    } catch {
      throw deploymentError(
        'UNAVAILABLE',
        'HUB_BRIDGE_UNAVAILABLE',
        'The Identity Hub ControlBridge returned an unreadable admission decision.',
      );
    }
    const decision = readDecision(body);
    if (!decision) {
      throw deploymentError(
        'UNAVAILABLE',
        'HUB_BRIDGE_UNAVAILABLE',
        'The Identity Hub ControlBridge returned an unreadable admission decision.',
      );
    }
    return decision;
  }

  public async writeRuntime(
    payload: RuntimeWritebackPayload,
    traceId: string,
  ): Promise<void> {
    const key = this.options.writebackKey?.trim() ?? '';
    if (!key) {
      throw deploymentError(
        'FAILED_PRECONDITION',
        'HUB_BRIDGE_NOT_CONFIGURED',
        'The Identity Hub writeback credential is not configured.',
      );
    }
    const deploymentId = payload.hubDeploymentId;
    const url = new URL(
      `/api/identityHub/controlBridge/deployments/${encodeURIComponent(deploymentId)}/runtime`,
      this.options.baseUrl,
    );
    let response: Response;
    try {
      response = await this.fetchImpl(url, {
        method: 'PUT',
        headers: {
          accept: 'application/json',
          'content-type': 'application/json',
          [CONTROL_BRIDGE_KEY_HEADER]: key,
          'x-identity-hub-control-bridge-scope': 'deployment.writeback',
          'x-request-id': traceId,
        },
        body: JSON.stringify(wirePayload(payload)),
        signal: AbortSignal.timeout(10_000),
      });
    } catch {
      throw deploymentError(
        'UNAVAILABLE',
        'HUB_BRIDGE_UNAVAILABLE',
        'The Identity Hub ControlBridge did not respond while writing runtime.',
        { deploymentId },
      );
    }
    if (response.ok) return;
    const hubReason = await readHubReason(response);
    if (hubReason === 'RUNTIME_EVENT_STALE') {
      throw deploymentError(
        'ABORTED',
        'RUNTIME_EVENT_STALE',
        'The Identity Hub rejected a stale runtime event.',
        { deploymentId },
      );
    }
    if (response.status === 404) {
      throw deploymentError(
        'NOT_FOUND',
        'IDENTITY_HUB_DEPLOYMENT_NOT_FOUND',
        'The Identity Hub deployment was not found.',
        { deploymentId },
      );
    }
    if (response.status === 400) {
      throw deploymentError(
        'FAILED_PRECONDITION',
        hubReason ?? 'HUB_WRITEBACK_REJECTED',
        'The Identity Hub rejected the runtime snapshot.',
        { deploymentId, ...(hubReason ? { hubReason } : {}) },
      );
    }
    throw bridgeHttpError(
      { noun: 'deployment', id: deploymentId, metadataKey: 'deploymentId' },
      response.status,
      hubReason,
    );
  }

  private async readBody(
    path: string,
    traceId: string,
    subject: BridgeSubject,
  ): Promise<unknown> {
    const url = new URL(path, this.options.baseUrl);
    let response: Response;
    try {
      response = await this.fetchImpl(url, {
        method: 'GET',
        headers: {
          accept: 'application/json',
          [CONTROL_BRIDGE_KEY_HEADER]: this.options.key,
          'x-identity-hub-control-bridge-scope': 'registry.read',
          'x-request-id': traceId,
        },
        signal: AbortSignal.timeout(10_000),
      });
    } catch {
      throw deploymentError(
        'UNAVAILABLE',
        'HUB_BRIDGE_UNAVAILABLE',
        `The Identity Hub ControlBridge did not respond while reading ${subject.noun} "${subject.id}".`,
        { [subject.metadataKey]: subject.id },
      );
    }
    if (response.status === 404) return null;
    if (!response.ok) {
      throw bridgeHttpError(
        subject,
        response.status,
        await readHubReason(response),
      );
    }
    try {
      return await response.json();
    } catch {
      throw unreadable(subject);
    }
  }
}

export function hubRegistryFromEnv(
  env: NodeJS.ProcessEnv = process.env,
  fetchImpl?: typeof fetch,
): HubRegistryPort {
  const baseUrl = env[HUB_URL_ENV]?.trim() ?? '';
  const key = registryReadKeyFromEnv(env);
  const admissionKey = admissionKeyFromEnv(env);
  const writebackKey = writebackKeyFromEnv(env);
  if (baseUrl.length === 0 || key.length === 0) {
    return unconfiguredHubRegistry();
  }
  return new HttpHubRegistry({
    baseUrl,
    key,
    ...(admissionKey ? { admissionKey } : {}),
    ...(writebackKey ? { writebackKey } : {}),
    ...(fetchImpl ? { fetch: fetchImpl } : {}),
  });
}

export function unconfiguredHubRegistry(): HubRegistryPort {
  return {
    configured: false,
    async readApp() {
      throw notConfigured();
    },
    async readDeployment() {
      throw notConfigured();
    },
    async evaluateAdmission() {
      throw notConfigured();
    },
    async writeRuntime() {
      throw notConfigured();
    },
  };
}

function wirePayload(
  payload: RuntimeWritebackPayload,
): Record<string, unknown> {
  return {
    appId: payload.appId,
    bindingId: payload.bindingId,
    operationId: payload.operationId,
    operationRevision: payload.operationRevision,
    eventSequence: payload.eventSequence,
    runtimeStatus: payload.runtimeStatus,
    releaseId: payload.releaseId,
    releasesDeploymentId: payload.releasesDeploymentId,
    hostId: payload.hostId,
    version: payload.version,
    observedAt: payload.observedAt,
    operationOutcome: payload.operationOutcome,
    operationType: payload.operationType,
    applyCurrentRelease: payload.applyCurrentRelease,
    errorCode: payload.errorCode,
    errorMessage: payload.errorMessage,
  };
}

function notConfigured() {
  return deploymentError(
    'FAILED_PRECONDITION',
    'HUB_BRIDGE_NOT_CONFIGURED',
    'The Identity Hub ControlBridge is not configured.',
  );
}

function applicationSubject(appId: string): BridgeSubject {
  return { noun: 'application', id: appId, metadataKey: 'appId' };
}

function deploymentSubject(deploymentId: string): BridgeSubject {
  return {
    noun: 'deployment',
    id: deploymentId,
    metadataKey: 'deploymentId',
  };
}

function bridgeHttpError(
  subject: BridgeSubject,
  httpStatus: number,
  hubReason: string | undefined,
) {
  const refused = httpStatus === 401 || httpStatus === 403;
  const message = refused
    ? `The Identity Hub refused the ControlBridge credential for ${subject.noun} "${subject.id}".`
    : `The Identity Hub ControlBridge returned HTTP ${httpStatus} for ${subject.noun} "${subject.id}".`;
  return deploymentError(
    refused ? 'PERMISSION_DENIED' : 'UNAVAILABLE',
    refused ? 'HUB_BRIDGE_REJECTED' : 'HUB_BRIDGE_UNAVAILABLE',
    hubReason ? `${message} Hub reason: ${hubReason}.` : message,
    {
      [subject.metadataKey]: subject.id,
      httpStatus,
      ...(hubReason ? { hubReason } : {}),
    },
  );
}

function unreadable(subject: BridgeSubject) {
  return deploymentError(
    'UNAVAILABLE',
    'HUB_BRIDGE_UNAVAILABLE',
    `The Identity Hub ControlBridge returned an unreadable ${subject.noun} for "${subject.id}".`,
    { [subject.metadataKey]: subject.id },
  );
}

async function readHubReason(response: Response): Promise<string | undefined> {
  try {
    const body: unknown = await response.json();
    if (!body || typeof body !== 'object') return undefined;
    const error = (body as { error?: unknown }).error;
    const record =
      error && typeof error === 'object' && !Array.isArray(error)
        ? error
        : body;
    const reason = (record as { reason?: unknown }).reason;
    return typeof reason === 'string' && /^[A-Z0-9_]+$/u.test(reason)
      ? reason
      : undefined;
  } catch {
    return undefined;
  }
}

function readApp(body: unknown): HubAppView | null {
  const record = dataRecord(body);
  if (!record) return null;
  if (typeof record.appId !== 'string' || typeof record.status !== 'string') {
    return null;
  }
  return {
    appId: record.appId,
    status: record.status,
    displayName:
      typeof record.displayName === 'string'
        ? record.displayName
        : record.appId,
    releaseEligible: record.releaseEligible === true,
  };
}

function readDeployment(body: unknown): HubDeploymentView | null {
  const record = dataRecord(body);
  if (!record) return null;
  if (
    typeof record.deploymentId !== 'string' ||
    typeof record.appId !== 'string' ||
    typeof record.environment !== 'string' ||
    typeof record.status !== 'string'
  ) {
    return null;
  }
  return {
    deploymentId: record.deploymentId,
    appId: record.appId,
    environment: record.environment,
    status: record.status,
    releaseEligible: record.releaseEligible === true,
    allowedHosts: stringList(record.allowedHosts),
    allowedArtifactSources: stringList(record.allowedArtifactSources),
    ...(typeof record.identityMode === 'string'
      ? { identityMode: record.identityMode }
      : {}),
    ...(typeof record.configProfile === 'string'
      ? { configProfile: record.configProfile }
      : {}),
    ...('currentReleaseId' in record
      ? {
          currentReleaseId:
            typeof record.currentReleaseId === 'string'
              ? record.currentReleaseId
              : null,
        }
      : {}),
  };
}

function readDecision(body: unknown): AdmissionDecisionSnapshot | null {
  const record = dataRecord(body);
  if (!record) return null;
  if (
    typeof record.decisionId !== 'string' ||
    typeof record.deploymentId !== 'string'
  ) {
    return null;
  }
  if (record.outcome !== 'approved' && record.outcome !== 'rejected') {
    return null;
  }
  return {
    decisionId: record.decisionId,
    deploymentId: record.deploymentId,
    operationId: stringOrNull(record.operationId),
    bindingId: stringOrNull(record.bindingId),
    releaseId: stringOrNull(record.releaseId),
    artifactDigest: stringOrNull(record.artifactDigest),
    policyHash: stringOrNull(record.policyHash),
    leaseGeneration: integerOrNull(record.leaseGeneration),
    outcome: record.outcome,
    expiresAt: stringOrNull(record.expiresAt),
    reason: stringOrNull(record.reason),
    checks: readChecks(record.checks),
  };
}

function readChecks(value: unknown): AdmissionDecisionSnapshot['checks'] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    if (!item || typeof item !== 'object') return [];
    const record = item as Record<string, unknown>;
    if (typeof record.name !== 'string' || typeof record.pass !== 'boolean') {
      return [];
    }
    return [{ name: record.name, pass: record.pass }];
  });
}

function stringOrNull(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

function integerOrNull(value: unknown): number | null {
  if (typeof value === 'number' && Number.isInteger(value)) return value;
  if (typeof value === 'string' && /^-?\d+$/u.test(value)) return Number(value);
  return null;
}

function dataRecord(body: unknown): Record<string, unknown> | null {
  if (!body || typeof body !== 'object') return null;
  const data = (body as { data?: unknown }).data;
  if (!data || typeof data !== 'object') return null;
  return data as Record<string, unknown>;
}

function stringList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === 'string');
}
