import { clientError } from '../errors.js';
import { DEPLOYMENT_KEY_HEADER, hubApiUrl } from './resolve-client.js';

export interface HubPolicySync {
  readonly deploymentId: string;
  readonly latest: HubPolicySnapshot | null;
  readonly delivery: {
    readonly status: string;
    readonly acknowledgedRevision: number | null;
  } | null;
}

export interface HubPolicySnapshot {
  readonly policyId: string;
  readonly appId: string;
  readonly deploymentId: string;
  readonly policyRevision: number;
  readonly manifestVersion: number;
  readonly policyDigest: string;
  readonly payload: {
    readonly roles: readonly { readonly roleKey: string }[];
    readonly assignments: readonly {
      readonly roleKey: string;
      readonly subjectType: string;
      readonly subjectId: string;
      readonly status: string;
    }[];
  };
}

export async function fetchPolicySync(
  input: {
    readonly identityHubUrl: string;
    readonly deploymentKey: string;
    readonly deploymentId: string;
  },
  fetchImpl: typeof fetch,
): Promise<HubPolicySync> {
  const url = hubApiUrl(
    input.identityHubUrl,
    `/identityHub/deployments/${encodeURIComponent(input.deploymentId)}/sync`,
  );
  const response = await hubGet(url, input.deploymentKey, fetchImpl);
  const data = dataOf(response.body);
  if (!isRecord(data) || typeof data.deploymentId !== 'string') {
    throw clientError(
      'FAILED_PRECONDITION',
      'IDENTITY_CLIENT_HUB_RESPONSE',
      'Identity Hub did not return a policy sync payload.',
    );
  }
  return {
    deploymentId: data.deploymentId,
    latest: parsePolicy(data.latest),
    delivery: isRecord(data.delivery)
      ? {
          status: stringOf(data.delivery.status),
          acknowledgedRevision: numberOf(data.delivery.acknowledgedRevision),
        }
      : null,
  };
}

export async function acknowledgePolicy(
  input: {
    readonly identityHubUrl: string;
    readonly deploymentKey: string;
    readonly deploymentId: string;
    readonly policyRevision: number;
    readonly policyDigest: string;
    readonly status: 'acknowledged' | 'failed';
    readonly error?: string | null;
  },
  fetchImpl: typeof fetch,
): Promise<void> {
  const url = hubApiUrl(input.identityHubUrl, '/identityHub/projections/ack');
  let response: Response;
  try {
    response = await fetchImpl(url, {
      method: 'POST',
      headers: {
        accept: 'application/json',
        'content-type': 'application/json',
        [DEPLOYMENT_KEY_HEADER]: input.deploymentKey,
      },
      body: JSON.stringify({
        deploymentId: input.deploymentId,
        policyRevision: input.policyRevision,
        policyDigest: input.policyDigest,
        status: input.status,
        error: input.error ?? null,
      }),
    });
  } catch {
    throw clientError(
      'UNAVAILABLE',
      'IDENTITY_CLIENT_HUB_UNAVAILABLE',
      'Identity Hub could not be reached.',
    );
  }
  if (!response.ok) {
    const body = await readBody(response);
    throw clientError(
      response.status >= 500 ? 'UNAVAILABLE' : 'FAILED_PRECONDITION',
      reasonOf(body) ?? 'IDENTITY_CLIENT_HUB_REJECTED',
      'Identity Hub refused the policy acknowledgement.',
    );
  }
}

async function hubGet(
  url: string,
  deploymentKey: string,
  fetchImpl: typeof fetch,
): Promise<{ readonly body: unknown; readonly ok: boolean }> {
  let response: Response;
  try {
    response = await fetchImpl(url, {
      method: 'GET',
      headers: {
        accept: 'application/json',
        [DEPLOYMENT_KEY_HEADER]: deploymentKey,
      },
    });
  } catch {
    throw clientError(
      'UNAVAILABLE',
      'IDENTITY_CLIENT_HUB_UNAVAILABLE',
      'Identity Hub could not be reached.',
    );
  }
  const body = await readBody(response);
  if (!response.ok) {
    throw clientError(
      response.status >= 500 ? 'UNAVAILABLE' : 'FAILED_PRECONDITION',
      reasonOf(body) ?? 'IDENTITY_CLIENT_HUB_REJECTED',
      'Identity Hub refused the policy sync request.',
    );
  }
  return { body, ok: true };
}

function parsePolicy(value: unknown): HubPolicySnapshot | null {
  if (!isRecord(value)) return null;
  const payload = isRecord(value.payload) ? value.payload : {};
  const roles = Array.isArray(payload.roles) ? payload.roles : [];
  const assignments = Array.isArray(payload.assignments)
    ? payload.assignments
    : [];
  return {
    policyId: stringOf(value.policyId),
    appId: stringOf(value.appId),
    deploymentId: stringOf(value.deploymentId),
    policyRevision: numberOf(value.policyRevision) ?? 0,
    manifestVersion: numberOf(value.manifestVersion) ?? 0,
    policyDigest: stringOf(value.policyDigest),
    payload: {
      roles: roles
        .filter(isRecord)
        .map((role) => ({ roleKey: stringOf(role.roleKey) })),
      assignments: assignments.filter(isRecord).map((row) => ({
        roleKey: stringOf(row.roleKey),
        subjectType: stringOf(row.subjectType),
        subjectId: stringOf(row.subjectId),
        status: stringOf(row.status),
      })),
    },
  };
}

function dataOf(body: unknown): unknown {
  return isRecord(body) ? body.data : undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function stringOf(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function numberOf(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function reasonOf(body: unknown): string | undefined {
  if (!isRecord(body)) return undefined;
  const error = isRecord(body.error) ? body.error : body;
  return typeof error.reason === 'string' ? error.reason : undefined;
}

async function readBody(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return null;
  }
}
