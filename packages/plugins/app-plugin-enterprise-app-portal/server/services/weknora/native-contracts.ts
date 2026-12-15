export const WEKNORA_CAPABILITY_SCHEMA_VERSION = 2;

export const NATIVE_REASON = {
  RESPONSE_CONTRACT_MISMATCH: 'RESPONSE_CONTRACT_MISMATCH',
  AUTHENTICATION_FAILED: 'AUTHENTICATION_FAILED',
  ACCESS_DENIED: 'ACCESS_DENIED',
  TENANT_REQUIRED: 'TENANT_REQUIRED',
  TENANT_CONTEXT_MISSING: 'TENANT_CONTEXT_MISSING',
  TENANT_SCOPE_DENIED: 'TENANT_SCOPE_DENIED',
  ENDPOINT_NOT_FOUND: 'ENDPOINT_NOT_FOUND',
  RATE_LIMITED: 'RATE_LIMITED',
  REMOTE_UNAVAILABLE: 'REMOTE_UNAVAILABLE',
  LOGIN_FAILED: 'LOGIN_FAILED',
  PRINCIPAL_UNAVAILABLE: 'PRINCIPAL_UNAVAILABLE',
  CREDENTIAL_NOT_CONFIGURED: 'CREDENTIAL_NOT_CONFIGURED',
  VERSION_MISMATCH: 'VERSION_MISMATCH',
  VERSION_UNKNOWN: 'VERSION_UNKNOWN',
  READ_VERIFIED: 'READ_VERIFIED',
  NETWORK_REACHABLE: 'NETWORK_REACHABLE',
  IDENTITY_UNCONFIRMED: 'IDENTITY_UNCONFIRMED',
  OUTBOUND_BLOCKED: 'OUTBOUND_BLOCKED',
  RBAC_DISABLED: 'RBAC_DISABLED',
  RBAC_UNVERIFIED: 'RBAC_UNVERIFIED',
  RBAC_UNKNOWN: 'RBAC_UNKNOWN',
  CHECK_CONTEXT_SUPERSEDED: 'CHECK_CONTEXT_SUPERSEDED',
} as const;

export type NativeReasonCode =
  (typeof NATIVE_REASON)[keyof typeof NATIVE_REASON];

export interface NativeHttpObservation {
  readonly status: number;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: unknown;
}

export type NativeContractResult<T> =
  | { readonly ok: true; readonly value: T }
  | {
      readonly ok: false;
      readonly reasonCode: NativeReasonCode;
      readonly summary: string;
      readonly httpStatus: number;
    };

const VERSION_PATTERN = /^v?(\d+\.\d+\.\d+)$/iu;

export function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

export function readNonEmptyString(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

/**
 * Native login issues a top-level token only when HTTP succeeds and
 * `success === true`. The raw string is returned; callers must not read a
 * redacted copy.
 */
export function extractNativeLoginToken(
  status: number,
  rawBody: unknown,
): string | undefined {
  if (status < 200 || status >= 300) return undefined;
  const record = asRecord(rawBody);
  if (!record || record.success !== true) return undefined;
  const token = record.token;
  if (typeof token !== 'string' || token.length === 0) return undefined;
  if (token === '[redacted]' || token.startsWith('[redacted')) return undefined;
  return token;
}

export function isHtmlOrNonJsonBody(
  observation: NativeHttpObservation,
): boolean {
  const contentType = observation.headers['content-type'] ?? '';
  if (contentType.toLowerCase().includes('text/html')) return true;
  if (typeof observation.body === 'string') {
    const text = observation.body.trim();
    return text.startsWith('<') || text.length === 0;
  }
  return observation.body === null || observation.body === undefined;
}

export function classifyHttpFailure(
  observation: NativeHttpObservation,
  jsonRequired: boolean,
): NativeContractResult<never> | undefined {
  const { status, body } = observation;
  if (status === 401) {
    return fail(
      status,
      NATIVE_REASON.AUTHENTICATION_FAILED,
      'The WeKnora principal was not authenticated.',
    );
  }
  if (status === 403) {
    return fail(
      status,
      NATIVE_REASON.ACCESS_DENIED,
      'WeKnora denied this operation. HTTP 403 does not prove the credential authenticated.',
    );
  }
  if (status === 409 && isTenantRequired(body)) {
    return fail(
      status,
      NATIVE_REASON.TENANT_REQUIRED,
      'WeKnora required a space context (TENANT_REQUIRED).',
    );
  }
  if (status === 404) {
    return fail(
      status,
      NATIVE_REASON.ENDPOINT_NOT_FOUND,
      'The WeKnora endpoint was not found or is incompatible.',
    );
  }
  if (status === 429) {
    return fail(
      status,
      NATIVE_REASON.RATE_LIMITED,
      'WeKnora rate-limited the request.',
    );
  }
  if (status >= 500 || status === 0) {
    return fail(
      status,
      NATIVE_REASON.REMOTE_UNAVAILABLE,
      'WeKnora was unavailable.',
    );
  }
  if (status < 200 || status >= 300) {
    return fail(
      status,
      NATIVE_REASON.REMOTE_UNAVAILABLE,
      `WeKnora returned HTTP ${status}.`,
    );
  }
  if (jsonRequired && isHtmlOrNonJsonBody(observation)) {
    return fail(
      status,
      NATIVE_REASON.RESPONSE_CONTRACT_MISMATCH,
      'WeKnora returned HTTP 200 without the expected JSON body.',
    );
  }
  return undefined;
}

export function parseTenantsAll(
  observation: NativeHttpObservation,
): NativeContractResult<{ items: unknown[] }> {
  const http = classifyHttpFailure(observation, true);
  if (http) return http;
  const record = asRecord(observation.body);
  const data = asRecord(record?.data);
  if (record?.success !== true || !data || !Array.isArray(data.items)) {
    return fail(
      observation.status,
      NATIVE_REASON.RESPONSE_CONTRACT_MISMATCH,
      'Tenant directory did not match success + data.items[].',
    );
  }
  return { ok: true, value: { items: data.items } };
}

export function parseAdminUsers(
  observation: NativeHttpObservation,
): NativeContractResult<{ users: unknown[] }> {
  const http = classifyHttpFailure(observation, true);
  if (http) return http;
  const record = asRecord(observation.body);
  if (!record || !Array.isArray(record.users)) {
    return fail(
      observation.status,
      NATIVE_REASON.RESPONSE_CONTRACT_MISMATCH,
      'System admin users did not return a users array.',
    );
  }
  return { ok: true, value: { users: record.users } };
}

export function parseAuthMe(
  observation: NativeHttpObservation,
): NativeContractResult<{
  userId: string | undefined;
  isSystemAdmin: boolean;
  canAccessAllTenants: boolean;
  role: string | undefined;
}> {
  const http = classifyHttpFailure(observation, true);
  if (http) return http;
  const record = asRecord(observation.body);
  const data = asRecord(record?.data);
  const user = asRecord(data?.user) ?? asRecord(record?.user) ?? data;
  if (record?.success !== true || !user) {
    return fail(
      observation.status,
      NATIVE_REASON.RESPONSE_CONTRACT_MISMATCH,
      'Auth me did not match success + data.user.',
    );
  }
  const userId = readNonEmptyString(user.id);
  return {
    ok: true,
    value: {
      userId,
      isSystemAdmin: user.is_system_admin === true,
      canAccessAllTenants: user.can_access_all_tenants === true,
      role: readNonEmptyString(user.role),
    },
  };
}

export function parseTenantCurrent(
  observation: NativeHttpObservation,
): NativeContractResult<{ id: unknown }> {
  const http = classifyHttpFailure(observation, true);
  if (http) return http;
  const record = asRecord(observation.body);
  const data = asRecord(record?.data) ?? record;
  if (record?.success !== true || !data || data.id === undefined) {
    return fail(
      observation.status,
      NATIVE_REASON.RESPONSE_CONTRACT_MISMATCH,
      'Current tenant did not match success + data.id.',
    );
  }
  return { ok: true, value: { id: data.id } };
}

export function parseTenantMembers(
  observation: NativeHttpObservation,
): NativeContractResult<{
  members: unknown[];
  total: number | undefined;
  page: number | undefined;
  pageSize: number | undefined;
}> {
  const http = classifyHttpFailure(observation, true);
  if (http) return http;
  const record = asRecord(observation.body);
  const data = asRecord(record?.data);
  const members = data?.members ?? record?.members;
  if (record?.success !== true || !Array.isArray(members)) {
    return fail(
      observation.status,
      NATIVE_REASON.RESPONSE_CONTRACT_MISMATCH,
      'Tenant members did not match success + data.members[].',
    );
  }
  return {
    ok: true,
    value: {
      members,
      total: isNonNegativeInt(data?.total) ? Number(data?.total) : undefined,
      page: isNonNegativeInt(data?.page) ? Number(data?.page) : undefined,
      pageSize: isNonNegativeInt(data?.page_size)
        ? Number(data?.page_size)
        : undefined,
    },
  };
}

export function parseDefaultSettings(
  observation: NativeHttpObservation,
): NativeContractResult<Record<string, unknown>> {
  const http = classifyHttpFailure(observation, true);
  if (http) return http;
  const record = asRecord(observation.body);
  const data = asRecord(record?.data);
  if (record?.success !== true || !data) {
    return fail(
      observation.status,
      NATIVE_REASON.RESPONSE_CONTRACT_MISMATCH,
      'Default settings did not match success + data.',
    );
  }
  return { ok: true, value: data };
}

export function parseSystemInfo(
  observation: NativeHttpObservation,
): NativeContractResult<{ version: string | undefined }> {
  const http = classifyHttpFailure(observation, true);
  if (http) return http;
  const record = asRecord(observation.body);
  const data = asRecord(record?.data);
  if (record?.success !== true || !data) {
    return fail(
      observation.status,
      NATIVE_REASON.RESPONSE_CONTRACT_MISMATCH,
      'System info did not match the native success envelope.',
    );
  }
  const version =
    typeof data.version === 'string' ? data.version.trim() : undefined;
  return { ok: true, value: { version: version || undefined } };
}

export function parseModelList(
  observation: NativeHttpObservation,
): NativeContractResult<{ items: unknown[] }> {
  return parseIdArrayEnvelope(
    observation,
    'Models did not match HTTP 200, success: true, and data[].',
  );
}

export function parseAgentList(
  observation: NativeHttpObservation,
): NativeContractResult<{ items: unknown[] }> {
  return parseIdArrayEnvelope(
    observation,
    'Agents did not match HTTP 200, success: true, and data[].',
  );
}

export function parseOrganizationList(
  observation: NativeHttpObservation,
): NativeContractResult<{
  organizations: unknown[];
  total: number;
}> {
  const http = classifyHttpFailure(observation, true);
  if (http) return http;
  const record = asRecord(observation.body);
  const data = asRecord(record?.data);
  if (record?.success !== true || !data || Array.isArray(record.data)) {
    return fail(
      observation.status,
      NATIVE_REASON.RESPONSE_CONTRACT_MISMATCH,
      'Organizations did not match success + data.organizations[] + data.total.',
    );
  }
  if (!Array.isArray(data.organizations) || !isNonNegativeInt(data.total)) {
    return fail(
      observation.status,
      NATIVE_REASON.RESPONSE_CONTRACT_MISMATCH,
      'Organizations did not match success + data.organizations[] + data.total.',
    );
  }
  if (!elementsHaveStringIds(data.organizations)) {
    return fail(
      observation.status,
      NATIVE_REASON.RESPONSE_CONTRACT_MISMATCH,
      'An organization item was missing a string id.',
    );
  }
  return {
    ok: true,
    value: { organizations: data.organizations, total: Number(data.total) },
  };
}

export function normalizeWeKnoraVersion(raw: string): string | undefined {
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  if (/^(dev|unknown)$/iu.test(trimmed)) return undefined;
  const matched = VERSION_PATTERN.exec(trimmed);
  return matched?.[1];
}

export function compareExpectedVersion(
  observedRaw: string | undefined,
  expectedRaw: string,
): 'passed' | 'failed' | 'unknown' {
  if (!observedRaw?.trim()) return 'unknown';
  const observed = normalizeWeKnoraVersion(observedRaw);
  const expected = normalizeWeKnoraVersion(expectedRaw);
  if (!observed || !expected) return 'unknown';
  return observed === expected ? 'passed' : 'failed';
}

function parseIdArrayEnvelope(
  observation: NativeHttpObservation,
  mismatch: string,
): NativeContractResult<{ items: unknown[] }> {
  const http = classifyHttpFailure(observation, true);
  if (http) return http;
  const record = asRecord(observation.body);
  if (record?.success !== true || !Array.isArray(record.data)) {
    return fail(
      observation.status,
      NATIVE_REASON.RESPONSE_CONTRACT_MISMATCH,
      mismatch,
    );
  }
  if (!elementsHaveStringIds(record.data)) {
    return fail(
      observation.status,
      NATIVE_REASON.RESPONSE_CONTRACT_MISMATCH,
      mismatch,
    );
  }
  return { ok: true, value: { items: record.data } };
}

function elementsHaveStringIds(items: readonly unknown[]): boolean {
  return items.every((entry) => {
    const record = asRecord(entry);
    return Boolean(record && readNonEmptyString(record.id));
  });
}

function isNonNegativeInt(value: unknown): boolean {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0;
}

function isTenantRequired(body: unknown): boolean {
  const record = asRecord(body);
  const code = record?.code ?? record?.error ?? record?.reason;
  if (
    typeof code === 'string' &&
    code.toUpperCase().includes('TENANT_REQUIRED')
  ) {
    return true;
  }
  const text = JSON.stringify(body ?? '');
  return /TENANT_REQUIRED/u.test(text);
}

function fail(
  httpStatus: number,
  reasonCode: NativeReasonCode,
  summary: string,
): NativeContractResult<never> {
  return { ok: false, reasonCode, summary, httpStatus };
}
