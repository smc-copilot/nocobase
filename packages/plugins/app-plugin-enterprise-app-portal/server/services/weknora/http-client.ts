import { portalError } from '../../errors.js';
import { redactText, redactUnknown } from './redact.js';
import type {
  WeKnoraPrincipalKind,
  WeKnoraResolvedPrincipal,
} from './credentials.js';

export interface WeKnoraHttpResult {
  readonly status: number;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: unknown;
}

interface RequestOptions {
  readonly method: 'GET' | 'POST';
  readonly path: string;
  readonly query?: Readonly<Record<string, string | undefined>>;
  readonly json?: unknown;
  readonly tenantId?: string;
  readonly allowNotFound?: boolean;
}

const WRITE_PATHS = [
  '/system/admin/users/create',
  '/system/admin/users/status',
  '/tenants',
  '/models',
  '/agents',
  '/organizations',
  '/shares',
];

/**
 * Server-side WeKnora management client for one principal.
 * Platform key, system-admin session, and tenant operator identities are
 * never mixed on the same instance. Redirects are not followed. Credentials
 * are never forwarded to another host.
 */
export class WeKnoraManagementClient {
  private sessionToken: string | undefined;
  private readonly kind: WeKnoraPrincipalKind;
  private readonly expectedOrigin: URL;

  public constructor(
    private readonly baseUrl: string,
    private readonly principal: WeKnoraResolvedPrincipal,
    private readonly fetchImpl: typeof fetch,
    private readonly timeoutMs: number,
  ) {
    this.kind = principal.kind;
    this.expectedOrigin = new URL(
      this.baseUrl.endsWith('/') ? this.baseUrl : `${this.baseUrl}/`,
    );
  }

  public principalKind(): WeKnoraPrincipalKind {
    return this.kind;
  }

  public async get(
    path: string,
    query?: Readonly<Record<string, string | undefined>>,
    tenantId?: string,
  ): Promise<WeKnoraHttpResult> {
    return this.request({ method: 'GET', path, query, tenantId });
  }

  public async loginSystemAdmin(): Promise<boolean> {
    if (this.principal.kind !== 'systemAdminSession') {
      throw portalError(
        'FAILED_PRECONDITION',
        'WEKNORA_PRINCIPAL_MISMATCH',
        'System-admin login requires a system-admin session principal.',
      );
    }
    const result = await this.request({
      method: 'POST',
      path: '/auth/login',
      json: {
        email: this.principal.email,
        password: this.principal.password,
      },
    });
    const token = readToken(result.body);
    if (!token) return false;
    this.sessionToken = token;
    return true;
  }

  public async loginTenantOperator(): Promise<boolean> {
    if (this.principal.kind !== 'tenantOperator') {
      throw portalError(
        'FAILED_PRECONDITION',
        'WEKNORA_PRINCIPAL_MISMATCH',
        'Tenant-operator login requires a tenant operator principal.',
      );
    }
    if (this.principal.token) {
      this.sessionToken = this.principal.token;
      return true;
    }
    if (!this.principal.email || !this.principal.password) return false;
    const result = await this.request({
      method: 'POST',
      path: '/auth/login',
      json: {
        email: this.principal.email,
        password: this.principal.password,
      },
    });
    const token = readToken(result.body);
    if (!token) return false;
    this.sessionToken = token;
    return true;
  }

  public isWritePath(path: string): boolean {
    const normalized = normalizeApiPath(path);
    return WRITE_PATHS.some(
      (entry) =>
        normalized === entry ||
        normalized.startsWith(`${entry}/`) ||
        normalized.includes('/shares') ||
        normalized.endsWith('/invite') ||
        normalized.endsWith('/create'),
    );
  }

  private async request(options: RequestOptions): Promise<WeKnoraHttpResult> {
    if (options.method !== 'GET' && this.isWritePath(options.path)) {
      throw portalError(
        'FAILED_PRECONDITION',
        'WEKNORA_WRITE_NOT_ALLOWED_IN_CHECK',
        'Connection checks must not create users, spaces, models, or shares.',
      );
    }
    const headers: Record<string, string> = { accept: 'application/json' };
    if (options.json !== undefined)
      headers['content-type'] = 'application/json';
    this.applyAuth(headers, options.path);
    if (options.tenantId && this.kind === 'platformKey') {
      headers['X-Tenant-ID'] = options.tenantId;
    } else if (options.tenantId && this.kind !== 'platformKey') {
      headers['X-Tenant-ID'] = options.tenantId;
    }
    const url = this.resolve(options.path, options.query);
    let response: Response;
    try {
      response = await this.fetchImpl(url.toString(), {
        method: options.method,
        headers,
        redirect: 'manual',
        signal: AbortSignal.timeout(this.timeoutMs),
        ...(options.json !== undefined
          ? { body: JSON.stringify(options.json) }
          : {}),
      });
    } catch (error) {
      throw this.transportError(error);
    }
    if (response.status >= 300 && response.status < 400) {
      throw portalError(
        'PERMISSION_DENIED',
        'WEKNORA_API_URL_NOT_ALLOWED',
        'WeKnora redirected the request. Redirects are not followed.',
      );
    }
    const payload = await this.readBody(response);
    if (options.allowNotFound && response.status === 404) {
      return { status: 404, headers: headerMap(response), body: null };
    }
    return {
      status: response.status,
      headers: headerMap(response),
      body: payload,
    };
  }

  private applyAuth(headers: Record<string, string>, path: string): void {
    const normalized = normalizeApiPath(path);
    if (normalized === '/auth/login') return;
    if (this.kind === 'platformKey' && this.principal.kind === 'platformKey') {
      if (this.principal.token) {
        headers.authorization = `Bearer ${this.principal.token}`;
      }
      return;
    }
    if (this.sessionToken) {
      headers.authorization = `Bearer ${this.sessionToken}`;
    }
  }

  private resolve(
    path: string,
    query: Readonly<Record<string, string | undefined>> | undefined,
  ): URL {
    const base = this.baseUrl.endsWith('/') ? this.baseUrl : `${this.baseUrl}/`;
    const url = new URL(`api/v1/${path.replace(/^\//u, '')}`, base);
    if (query) {
      for (const [key, value] of Object.entries(query)) {
        if (value !== undefined) url.searchParams.set(key, value);
      }
    }
    if (url.host !== this.expectedOrigin.host) {
      throw portalError(
        'PERMISSION_DENIED',
        'WEKNORA_API_URL_NOT_ALLOWED',
        'WeKnora requests cannot leave the approved management host.',
      );
    }
    return url;
  }

  private async readBody(response: Response): Promise<unknown> {
    const text = await response.text();
    if (!text) return null;
    try {
      return redactUnknown(JSON.parse(text));
    } catch {
      return redactText(text);
    }
  }

  private transportError(error: unknown): Error {
    const message =
      error instanceof Error
        ? redactText(error.message)
        : 'The WeKnora API request failed.';
    if (error instanceof Error && error.name === 'TimeoutError') {
      return portalError(
        'UNAVAILABLE',
        'WEKNORA_API_TIMEOUT',
        'The WeKnora API request timed out. Timeout does not mean the request was not executed.',
      );
    }
    return portalError(
      'UNAVAILABLE',
      'WEKNORA_INSTANCE_UNAVAILABLE',
      message.includes('fetch') || message.includes('network')
        ? 'The WeKnora API request failed.'
        : 'The WeKnora API request failed.',
    );
  }
}

function headerMap(response: Response): Record<string, string> {
  const headers: Record<string, string> = {};
  response.headers.forEach((value, key) => {
    headers[key.toLowerCase()] = value;
  });
  return headers;
}

function readToken(body: unknown): string | undefined {
  const record = asRecord(body);
  if (!record) return undefined;
  const nested = asRecord(record.data) ?? record;
  const token =
    readString(nested.token) ??
    readString(nested.access_token) ??
    readString(nested.accessToken);
  return token || undefined;
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function readString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function normalizeApiPath(path: string): string {
  return `/${path.replace(/^\/+/u, '').replace(/\/+$/u, '')}`;
}
