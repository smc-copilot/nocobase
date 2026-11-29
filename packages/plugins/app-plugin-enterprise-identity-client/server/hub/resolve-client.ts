import { clientError } from '../errors.js';

export const DEPLOYMENT_KEY_HEADER = 'x-identity-hub-deployment-key';

export interface HubResolvedPerson {
  readonly personId: string;
  readonly personRevision: number;
  readonly membershipRevision: number;
  readonly deploymentId: string;
  readonly appId: string;
  readonly displayName: string;
  readonly email: string | null;
}

/**
 * Calls Identity Hub Resolve. A non-2xx response refuses the login.
 * This client does not import the Hub package.
 */
export async function resolvePerson(
  input: {
    readonly identityHubUrl: string;
    readonly deploymentKey: string;
    readonly issuer: string;
    readonly subject: string;
  },
  fetchImpl: typeof fetch,
): Promise<HubResolvedPerson> {
  const url = hubApiUrl(input.identityHubUrl, '/identityHub/resolve');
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
        issuer: input.issuer,
        subject: input.subject,
      }),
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
      statusFor(response.status),
      reasonOf(body) ?? 'IDENTITY_CLIENT_HUB_REJECTED',
      'Identity Hub refused this sign-in.',
    );
  }
  const data = isRecord(body) ? body.data : undefined;
  if (!isRecord(data) || typeof data.personId !== 'string' || !data.personId) {
    throw clientError(
      'FAILED_PRECONDITION',
      'IDENTITY_CLIENT_HUB_RESPONSE',
      'Identity Hub did not return a person.',
    );
  }
  const personRevision = numberOf(data.personRevision ?? data.version);
  const membershipRevision = numberOf(data.membershipRevision);
  if (personRevision === undefined || membershipRevision === undefined) {
    throw clientError(
      'FAILED_PRECONDITION',
      'IDENTITY_CLIENT_HUB_RESPONSE',
      'Identity Hub did not return person and membership revisions.',
    );
  }
  return {
    personId: data.personId,
    personRevision,
    membershipRevision,
    deploymentId: stringOf(data.deploymentId),
    appId: stringOf(data.appId),
    displayName: stringOf(data.displayName) || data.personId,
    email:
      typeof data.email === 'string' && data.email.trim()
        ? data.email.trim()
        : null,
  };
}

export interface HubMembershipStatus {
  readonly personId: string;
  readonly personStatus: string;
  readonly membershipStatus: string;
  readonly personVersion: number;
  readonly membershipRevision: number;
}

/**
 * Batch status for poll reconciliation. A transport failure throws.
 * A disabled person or inactive membership is data, not an error.
 */
export async function fetchMembershipStatus(
  input: {
    readonly identityHubUrl: string;
    readonly deploymentKey: string;
    readonly personIds: readonly string[];
  },
  fetchImpl: typeof fetch,
): Promise<readonly HubMembershipStatus[]> {
  const url = hubApiUrl(input.identityHubUrl, '/identityHub/membership-status');
  let response: Response;
  try {
    response = await fetchImpl(url, {
      method: 'POST',
      headers: {
        accept: 'application/json',
        'content-type': 'application/json',
        [DEPLOYMENT_KEY_HEADER]: input.deploymentKey,
      },
      body: JSON.stringify({ personIds: input.personIds }),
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
      statusFor(response.status),
      reasonOf(body) ?? 'IDENTITY_CLIENT_HUB_REJECTED',
      'Identity Hub refused the membership status request.',
    );
  }
  const data = isRecord(body) ? body.data : undefined;
  if (!Array.isArray(data)) {
    throw clientError(
      'FAILED_PRECONDITION',
      'IDENTITY_CLIENT_HUB_RESPONSE',
      'Identity Hub did not return membership status.',
    );
  }
  return data.map((item) => {
    const row = isRecord(item) ? item : {};
    return {
      personId: stringOf(row.personId),
      personStatus: stringOf(row.personStatus) || 'unknown',
      membershipStatus: stringOf(row.membershipStatus) || 'none',
      personVersion: numberOf(row.personVersion) ?? 0,
      membershipRevision: numberOf(row.membershipRevision) ?? 0,
    };
  });
}

/** Accepts a hub origin (`.../main`) or an API root (`.../main/api`). */
export function hubApiUrl(identityHubUrl: string, path: string): string {
  const trimmed = identityHubUrl.replace(/\/+$/u, '');
  const root = /\/api$/u.test(trimmed) ? trimmed : `${trimmed}/api`;
  return `${root}${path.startsWith('/') ? path : `/${path}`}`;
}

export async function hubReachable(
  identityHubUrl: string,
  fetchImpl: typeof fetch,
): Promise<boolean> {
  try {
    const response = await fetchImpl(identityHubUrl, {
      method: 'GET',
      signal: AbortSignal.timeout(2000),
    });
    return response.status > 0;
  } catch {
    return false;
  }
}

async function readBody(response: Response): Promise<unknown> {
  const text = await response.text();
  if (!text) return undefined;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

function statusFor(
  status: number,
):
  | 'UNAUTHENTICATED'
  | 'PERMISSION_DENIED'
  | 'NOT_FOUND'
  | 'FAILED_PRECONDITION'
  | 'UNAVAILABLE' {
  if (status === 401) return 'UNAUTHENTICATED';
  if (status === 403) return 'PERMISSION_DENIED';
  if (status === 404) return 'NOT_FOUND';
  if (status >= 400 && status < 500) return 'FAILED_PRECONDITION';
  return 'UNAVAILABLE';
}

function reasonOf(body: unknown): string | undefined {
  if (!isRecord(body)) return undefined;
  const error = isRecord(body.error) ? body.error : body;
  const reason = error.reason;
  return typeof reason === 'string' && /^[A-Z0-9_]+$/u.test(reason)
    ? reason
    : undefined;
}

function numberOf(value: unknown): number | undefined {
  const number = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(number) ? number : undefined;
}

function stringOf(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
