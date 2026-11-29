import { deploymentError } from '../errors.js';
import {
  CONTROL_BRIDGE_KEY_HEADER,
  HUB_BRIDGE_KEY_ENV,
  HUB_URL_ENV,
  type HubAppView,
  type HubRegistryPort,
} from './ports.js';

export interface HubRegistryClientOptions {
  readonly baseUrl: string;
  readonly key: string;
  readonly fetch?: typeof fetch;
}

/**
 * Control-side client for `GET /api/identityHub/controlBridge/apps/:appId`.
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
    const url = new URL(
      `/api/identityHub/controlBridge/apps/${encodeURIComponent(appId)}`,
      this.options.baseUrl,
    );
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
        'The Identity Hub ControlBridge did not respond.',
      );
    }
    if (response.status === 404) return null;
    if (response.status === 401 || response.status === 403) {
      throw deploymentError(
        'PERMISSION_DENIED',
        'HUB_BRIDGE_REJECTED',
        'The Identity Hub refused the ControlBridge credential.',
      );
    }
    if (!response.ok) {
      throw deploymentError(
        'UNAVAILABLE',
        'HUB_BRIDGE_UNAVAILABLE',
        'The Identity Hub ControlBridge returned an unexpected status.',
      );
    }
    const body: unknown = await response.json();
    const data = readApp(body);
    if (!data) {
      throw deploymentError(
        'UNAVAILABLE',
        'HUB_BRIDGE_UNAVAILABLE',
        'The Identity Hub ControlBridge returned an unreadable application.',
      );
    }
    return data;
  }
}

export function hubRegistryFromEnv(
  env: NodeJS.ProcessEnv = process.env,
  fetchImpl?: typeof fetch,
): HubRegistryPort {
  const baseUrl = env[HUB_URL_ENV]?.trim() ?? '';
  const key = env[HUB_BRIDGE_KEY_ENV]?.trim() ?? '';
  if (baseUrl.length === 0 || key.length === 0) {
    return unconfiguredHubRegistry();
  }
  return new HttpHubRegistry({
    baseUrl,
    key,
    ...(fetchImpl ? { fetch: fetchImpl } : {}),
  });
}

export function unconfiguredHubRegistry(): HubRegistryPort {
  return {
    configured: false,
    async readApp() {
      throw deploymentError(
        'FAILED_PRECONDITION',
        'HUB_BRIDGE_NOT_CONFIGURED',
        'The Identity Hub ControlBridge is not configured.',
      );
    },
  };
}

function readApp(body: unknown): HubAppView | null {
  if (!body || typeof body !== 'object') return null;
  const data = (body as { data?: unknown }).data;
  if (!data || typeof data !== 'object') return null;
  const record = data as Record<string, unknown>;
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
  };
}
