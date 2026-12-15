import { portalError } from '../../errors.js';
import { extractNativeLoginToken } from './native-contracts.js';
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

export type WeKnoraHttpMethod = 'GET' | 'POST' | 'PUT';

export interface WeKnoraOutboundRequest {
  readonly url: URL;
  readonly method: WeKnoraHttpMethod;
  readonly path: string;
  readonly sendsCredentials: boolean;
  readonly tenantId?: string;
  readonly principalKind: WeKnoraPrincipalKind;
  readonly credentialRef: string;
}

export interface WeKnoraOutboundGate {
  beforeRequest(request: WeKnoraOutboundRequest): Promise<void> | void;
}

interface RequestOptions {
  readonly method: 'GET' | 'POST';
  readonly path: string;
  readonly query?: Readonly<Record<string, string | undefined>>;
  readonly json?: unknown;
  readonly tenantId?: string;
  readonly allowNotFound?: boolean;
  readonly captureLoginToken?: boolean;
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
 * Platform keys use X-API-Key. User sessions use Bearer access tokens stored
 * only in this instance. Redirects are not followed. Credentials are never
 * forwarded to another host.
 */
export class WeKnoraManagementClient {
  private sessionToken: string | undefined;
  private readonly kind: WeKnoraPrincipalKind;
  private readonly expectedOrigin: URL;
  private readonly gate: WeKnoraOutboundGate | undefined;

  public constructor(
    private readonly baseUrl: string,
    private readonly principal: WeKnoraResolvedPrincipal,
    private readonly fetchImpl: typeof fetch,
    private readonly timeoutMs: number,
    options: { readonly gate?: WeKnoraOutboundGate } = {},
  ) {
    this.kind = principal.kind;
    this.gate = options.gate;
    this.expectedOrigin = new URL(
      this.baseUrl.endsWith('/') ? this.baseUrl : `${this.baseUrl}/`,
    );
  }

  public principalKind(): WeKnoraPrincipalKind {
    return this.kind;
  }

  public credentialRef(): string {
    return this.principal.ref;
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
    return this.loginWithPassword(
      this.principal.email,
      this.principal.password,
    );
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
    return this.loginWithPassword(
      this.principal.email,
      this.principal.password,
    );
  }

  public isWritePath(path: string): boolean {
    const normalized = normalizeApiPath(path);
    return WRITE_PATHS.some(
      (entry) =>
        normalized === entry ||
        normalized.startsWith(`${entry}/`) ||
        normalized.includes('/shares') ||
        normalized.includes('/debug') ||
        normalized.endsWith('/invite') ||
        normalized.endsWith('/create'),
    );
  }

  private async loginWithPassword(
    email: string,
    password: string,
  ): Promise<boolean> {
    const result = await this.request({
      method: 'POST',
      path: '/auth/login',
      json: { email, password },
      captureLoginToken: true,
    });
    return (
      Boolean(this.sessionToken) && result.status >= 200 && result.status < 300
    );
  }

  private async request(options: RequestOptions): Promise<WeKnoraHttpResult> {
    if (options.method !== 'GET' && this.isWritePath(options.path)) {
      throw portalError(
        'FAILED_PRECONDITION',
        'WEKNORA_WRITE_NOT_ALLOWED_IN_CHECK',
        'Connection checks must not create or modify business resources.',
      );
    }
    const headers: Record<string, string> = { accept: 'application/json' };
    if (options.json !== undefined)
      headers['content-type'] = 'application/json';
    const sendsCredentials = this.applyAuth(headers, options.path);
    if (options.tenantId) {
      headers['X-Tenant-ID'] = options.tenantId;
    }
    const url = this.resolve(options.path, options.query);
    if (this.gate) {
      await this.gate.beforeRequest({
        url,
        method: options.method,
        path: options.path,
        sendsCredentials:
          sendsCredentials ||
          options.path.replace(/^\/+/u, '') === 'auth/login',
        tenantId: options.tenantId,
        principalKind: this.kind,
        credentialRef: this.principal.ref,
      });
    }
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
    const raw = await this.readRawBody(response);
    if (options.captureLoginToken) {
      const token = extractNativeLoginToken(response.status, raw);
      this.sessionToken = token;
    }
    if (options.allowNotFound && response.status === 404) {
      return { status: 404, headers: headerMap(response), body: null };
    }
    return {
      status: response.status,
      headers: headerMap(response),
      body: redactUnknown(raw),
    };
  }

  private applyAuth(headers: Record<string, string>, path: string): boolean {
    const normalized = normalizeApiPath(path);
    if (normalized === '/auth/login') return false;
    if (this.kind === 'platformKey' && this.principal.kind === 'platformKey') {
      if (this.principal.token) {
        headers['X-API-Key'] = this.principal.token;
        return true;
      }
      return false;
    }
    if (this.sessionToken) {
      headers.authorization = `Bearer ${this.sessionToken}`;
      return true;
    }
    return false;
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

  private async readRawBody(response: Response): Promise<unknown> {
    const text = await response.text();
    if (!text) return null;
    try {
      return JSON.parse(text) as unknown;
    } catch {
      return text;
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

function normalizeApiPath(path: string): string {
  return `/${path.replace(/^\/+/u, '').replace(/\/+$/u, '')}`;
}
