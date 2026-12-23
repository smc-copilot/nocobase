import { portalError } from '../../errors.js';

const TIMEOUT_MS = 15_000;
const BUSINESS_KEY = /^wkg_[A-Za-z0-9_-]+$/u;
const REQUEST_ID = /^[A-Za-z0-9._:-]{1,128}$/u;

export interface GatewayEnsureResult {
  readonly created: boolean;
  readonly businessKey: string;
  readonly requestId: string;
  readonly employeeNo: string;
  readonly email: string;
}

export interface GatewayModelsResult {
  readonly requestId: string;
  readonly employeeNo: string;
  readonly email: string;
  readonly confirmedDefaults: number;
  readonly libraryReady: boolean;
}

export interface GatewayPending {
  readonly pending: true;
  readonly requestId: string | null;
  readonly code: string;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

const SAFE_CODE = /^[A-Z][A-Z0-9_]{0,63}$/u;
const SECRET_FIELD = /key|token|secret|password|authorization/iu;

function gatewayCode(
  record: Record<string, unknown>,
  fallback: string,
): string {
  return typeof record.code === 'string' && SAFE_CODE.test(record.code)
    ? record.code
    : fallback;
}

function gatewayRequestId(record: Record<string, unknown>): string | null {
  return typeof record.request_id === 'string' &&
    REQUEST_ID.test(record.request_id)
    ? record.request_id
    : null;
}

function gatewayMetadata(
  status: number,
  record: Record<string, unknown>,
): Record<string, unknown> {
  const metadata: Record<string, unknown> = {
    upstreamStatus: status,
    upstreamCode: gatewayCode(record, 'UNKNOWN'),
  };
  const requestId = gatewayRequestId(record);
  if (requestId) metadata.upstreamRequestId = requestId;
  for (const [name, value] of Object.entries(record)) {
    if (
      name === 'code' ||
      name === 'request_id' ||
      SECRET_FIELD.test(name) ||
      (typeof value !== 'string' &&
        typeof value !== 'number' &&
        typeof value !== 'boolean')
    ) {
      continue;
    }
    metadata[name] = value;
  }
  return metadata;
}

function gatewayFailure(
  status: number,
  record: Record<string, unknown>,
  fallback: string,
  portalStatus: 'ABORTED' | 'FAILED_PRECONDITION' | 'UNAVAILABLE',
): ReturnType<typeof portalError> {
  const code = gatewayCode(record, fallback);
  const requestId = gatewayRequestId(record);
  const suffix = requestId ? ` (request_id ${requestId})` : '';
  return portalError(
    portalStatus,
    code,
    `WeKnora gateway returned HTTP ${status} ${code}${suffix}.`,
    gatewayMetadata(status, record),
  );
}

export class WeKnoraGatewayClient {
  public constructor(
    private readonly env: () => Readonly<Record<string, string | undefined>>,
    private readonly fetchImpl: typeof fetch,
  ) {}

  public configured(): boolean {
    return Boolean(this.baseUrl() && this.apiKey());
  }

  public baseUrl(): string | null {
    const raw = this.env().WK_GATEWAY_BASE_URL?.trim().replace(/\/+$/u, '');
    return raw || null;
  }

  private apiKey(): string | null {
    const raw = this.env().WK_GATEWAY_API_KEY?.trim();
    return raw || null;
  }

  public async ensure(input: {
    readonly employeeNo: string;
    readonly email: string;
  }): Promise<GatewayEnsureResult | GatewayPending> {
    const payload = await this.post('/api/v1/admin/employees/ensure', {
      employee_no: input.employeeNo,
      email: input.email,
    });
    if (payload.pending) return payload;
    const body = payload.body;
    if (
      body.complete !== true ||
      body.code !== 'USER_READY' ||
      body.employee_no !== input.employeeNo ||
      body.email !== input.email ||
      typeof body.created !== 'boolean' ||
      typeof body.business_key !== 'string' ||
      !BUSINESS_KEY.test(body.business_key) ||
      typeof body.request_id !== 'string' ||
      !REQUEST_ID.test(body.request_id)
    ) {
      throw portalError(
        'UNAVAILABLE',
        'GATEWAY_PROTOCOL',
        'The gateway ensure response was not accepted.',
      );
    }
    return {
      created: body.created,
      businessKey: body.business_key,
      requestId: body.request_id,
      employeeNo: input.employeeNo,
      email: input.email,
    };
  }

  public async models(input: {
    readonly employeeNo: string;
    readonly email: string;
    readonly modelApiKey: string;
  }): Promise<GatewayModelsResult | GatewayPending> {
    const payload = await this.post('/api/v1/admin/employees/models', {
      employee_no: input.employeeNo,
      email: input.email,
      model_api_key: input.modelApiKey,
    });
    if (payload.pending) return payload;
    const body = payload.body;
    if (
      body.complete !== true ||
      body.code !== 'MODELS_READY' ||
      body.employee_no !== input.employeeNo ||
      body.email !== input.email ||
      body.confirmed_defaults !== 4 ||
      body.library_ready !== true ||
      typeof body.request_id !== 'string' ||
      !REQUEST_ID.test(body.request_id)
    ) {
      throw portalError(
        'UNAVAILABLE',
        'GATEWAY_PROTOCOL',
        'The gateway models response was not accepted.',
      );
    }
    return {
      requestId: body.request_id,
      employeeNo: input.employeeNo,
      email: input.email,
      confirmedDefaults: 4,
      libraryReady: true,
    };
  }

  private async post(
    path: '/api/v1/admin/employees/ensure' | '/api/v1/admin/employees/models',
    body: Record<string, string>,
  ): Promise<
    GatewayPending | { pending: false; body: Record<string, unknown> }
  > {
    const base = this.baseUrl();
    const key = this.apiKey();
    if (!base || !key) {
      throw portalError(
        'FAILED_PRECONDITION',
        'GATEWAY_UNCONFIGURED',
        'The WeKnora gateway is not configured.',
      );
    }
    let parsed: URL;
    try {
      parsed = new URL(path, `${base}/`);
    } catch {
      throw portalError(
        'FAILED_PRECONDITION',
        'GATEWAY_UNCONFIGURED',
        'The WeKnora gateway URL is invalid.',
      );
    }
    if (parsed.protocol !== 'https:') {
      throw portalError(
        'FAILED_PRECONDITION',
        'GATEWAY_UNCONFIGURED',
        'The WeKnora gateway URL must use HTTPS.',
      );
    }
    let response: Response;
    try {
      response = await this.fetchImpl(parsed, {
        method: 'POST',
        headers: {
          accept: 'application/json',
          authorization: `Bearer ${key}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify(body),
        redirect: 'manual',
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch {
      throw portalError(
        'UNAVAILABLE',
        'REMOTE_UNKNOWN',
        'The WeKnora gateway request did not complete.',
      );
    }
    if (response.status >= 300 && response.status < 400) {
      throw portalError(
        'UNAVAILABLE',
        'GATEWAY_PROTOCOL',
        'The WeKnora gateway redirected the request.',
      );
    }
    let payload: unknown;
    try {
      payload = await response.json();
    } catch {
      throw portalError(
        'UNAVAILABLE',
        'REMOTE_UNKNOWN',
        'The WeKnora gateway returned invalid JSON.',
      );
    }
    const record = asRecord(payload) ?? {};
    if (response.status === 202) {
      return {
        pending: true,
        requestId:
          typeof record.request_id === 'string' ? record.request_id : null,
        code: typeof record.code === 'string' ? record.code : 'IN_PROGRESS',
      };
    }
    if (response.status === 409) {
      throw gatewayFailure(409, record, 'RECONCILE_REQUIRED', 'ABORTED');
    }
    if (response.status === 401 || response.status === 403) {
      throw gatewayFailure(
        response.status,
        record,
        'GATEWAY_FORBIDDEN',
        'FAILED_PRECONDITION',
      );
    }
    if (response.status < 200 || response.status >= 300) {
      throw gatewayFailure(
        response.status,
        record,
        'REMOTE_UNKNOWN',
        'UNAVAILABLE',
      );
    }
    return { pending: false, body: record };
  }
}
