import { portalError } from '../../errors.js';
import type {
  WeKnoraPrincipalKind,
  WeKnoraResolvedPrincipal,
} from './credentials.js';
import type {
  WeKnoraHttpMethod,
  WeKnoraHttpResult,
  WeKnoraOutboundGate,
} from './http-client.js';
import { extractNativeLoginToken } from './native-contracts.js';
import { redactText } from './redact.js';
import type { WeKnoraInstanceRecord } from './instance-store.js';

export interface InitWriteGuard {
  beginRemoteWrite(instance: WeKnoraInstanceRecord): { release: () => void };
}

/**
 * Initialization-only WeKnora client. Reuses D1 URL, credential, redirect,
 * and write-guard rules. Unlike WeKnoraManagementClient it allows PUT and
 * keeps raw secrets that the server must persist (space API keys). Check
 * traffic must keep using WeKnoraManagementClient.
 */
const WRITE_PATHS = [
  '/system/admin/users/create',
  '/system/admin/users/status',
  '/tenants',
  '/models',
  '/agents',
  '/organizations',
  '/shares',
  '/api-keys',
  '/kv/default-settings',
];

interface RequestOptions {
  readonly method: WeKnoraHttpMethod;
  readonly path: string;
  readonly query?: Readonly<Record<string, string | undefined>>;
  readonly json?: unknown;
  readonly tenantId?: string;
  readonly allowNotFound?: boolean;
  readonly captureLoginToken?: boolean;
}

export class WeKnoraInitClient {
  private sessionToken: string | undefined;
  private readonly kind: WeKnoraPrincipalKind;
  private readonly expectedOrigin: URL;
  private readonly gate: WeKnoraOutboundGate | undefined;
  private readonly writeGuard: InitWriteGuard | undefined;
  private readonly instance: WeKnoraInstanceRecord | undefined;

  public constructor(
    private readonly baseUrl: string,
    private readonly principal: WeKnoraResolvedPrincipal,
    private readonly fetchImpl: typeof fetch,
    private readonly timeoutMs: number,
    options: {
      readonly gate?: WeKnoraOutboundGate;
      readonly writeGuard?: InitWriteGuard;
      readonly instance?: WeKnoraInstanceRecord;
    } = {},
  ) {
    this.kind = principal.kind;
    this.gate = options.gate;
    this.writeGuard = options.writeGuard;
    this.instance = options.instance;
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

  public isWritePath(path: string): boolean {
    const normalized = normalizeApiPath(path);
    return WRITE_PATHS.some(
      (entry) =>
        normalized === entry ||
        normalized.startsWith(`${entry}/`) ||
        normalized.includes('/shares') ||
        normalized.includes('/debug') ||
        normalized.includes('/api-keys') ||
        normalized.endsWith('/invite') ||
        normalized.endsWith('/create') ||
        normalized.endsWith('/default-settings'),
    );
  }

  public async get(
    path: string,
    query?: Readonly<Record<string, string | undefined>>,
    tenantId?: string,
  ): Promise<WeKnoraHttpResult> {
    return this.request({ method: 'GET', path, query, tenantId });
  }

  public async post(
    path: string,
    json?: unknown,
    tenantId?: string,
  ): Promise<WeKnoraHttpResult> {
    return this.request({ method: 'POST', path, json, tenantId });
  }

  public async put(
    path: string,
    json?: unknown,
    tenantId?: string,
  ): Promise<WeKnoraHttpResult> {
    return this.request({ method: 'PUT', path, json, tenantId });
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
    const write = options.method !== 'GET' && this.isWritePath(options.path);
    let lease: { release: () => void } | undefined;
    if (write) {
      if (!this.writeGuard || !this.instance) {
        throw portalError(
          'FAILED_PRECONDITION',
          'WK_WRITE_BLOCKED',
          'WeKnora initialization writes require an instance write guard.',
        );
      }
      lease = this.writeGuard.beginRemoteWrite(this.instance);
    }
    try {
      const headers: Record<string, string> = { accept: 'application/json' };
      if (options.json !== undefined) {
        headers['content-type'] = 'application/json';
      }
      const sendsCredentials = this.applyAuth(headers, options.path);
      if (options.tenantId) headers['X-Tenant-ID'] = options.tenantId;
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
        this.sessionToken = extractNativeLoginToken(response.status, raw);
      }
      if (options.allowNotFound && response.status === 404) {
        return { status: 404, headers: headerMap(response), body: null };
      }
      return {
        status: response.status,
        headers: headerMap(response),
        body: raw,
      };
    } finally {
      lease?.release();
    }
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
