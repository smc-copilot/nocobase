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
        `The Identity Hub ControlBridge did not respond while reading application "${appId}".`,
        { appId },
      );
    }
    if (response.status === 404) return null;
    if (!response.ok) {
      throw bridgeHttpError(
        appId,
        response.status,
        await readHubReason(response),
      );
    }
    let body: unknown;
    try {
      body = await response.json();
    } catch {
      throw unreadableApplication(appId);
    }
    const data = readApp(body);
    if (!data) throw unreadableApplication(appId);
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

function bridgeHttpError(
  appId: string,
  httpStatus: number,
  hubReason: string | undefined,
) {
  const refused = httpStatus === 401 || httpStatus === 403;
  const message = refused
    ? `The Identity Hub refused the ControlBridge credential for application "${appId}".`
    : `The Identity Hub ControlBridge returned HTTP ${httpStatus} for application "${appId}".`;
  return deploymentError(
    refused ? 'PERMISSION_DENIED' : 'UNAVAILABLE',
    refused ? 'HUB_BRIDGE_REJECTED' : 'HUB_BRIDGE_UNAVAILABLE',
    hubReason ? `${message} Hub reason: ${hubReason}.` : message,
    {
      appId,
      httpStatus,
      ...(hubReason ? { hubReason } : {}),
    },
  );
}

function unreadableApplication(appId: string) {
  return deploymentError(
    'UNAVAILABLE',
    'HUB_BRIDGE_UNAVAILABLE',
    `The Identity Hub ControlBridge returned an unreadable application for "${appId}".`,
    { appId },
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
