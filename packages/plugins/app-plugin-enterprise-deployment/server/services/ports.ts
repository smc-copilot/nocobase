/**
 * Ports the orchestrator uses instead of writing another plugin's tables.
 *
 * `ReleasesPort` is satisfied by `releasesToken` when that plugin is registered.
 * Tests bind a stub. `HubRegistryPort.configured` is false when the Control
 * process has no Hub URL or bridge key; create then records local-only
 * validation and does not call the Hub.
 */

export interface ReleaseEnvironment {
  readonly id: string;
  /** Driver id. Stored on the binding as hostScopeId. */
  readonly driver: string;
}

export interface ReleaseAppSnapshot {
  readonly id: string;
  readonly environmentId: string;
  readonly name: string;
}

export interface ReleasesPort {
  findEnvironment(environmentId: string): Promise<ReleaseEnvironment | null>;
  findReleaseApp(releaseAppId: string): Promise<ReleaseAppSnapshot | null>;
  allocateReleaseApp(input: {
    readonly logicalAppId: string;
    readonly environmentId: string;
    readonly publicBaseUrl: string;
  }): Promise<ReleaseAppSnapshot>;
}

export interface HubAppView {
  readonly appId: string;
  readonly status: string;
  readonly displayName: string;
}

export interface HubRegistryPort {
  /** False when Hub URL or bridge key is unset. Create is then local-only. */
  readonly configured: boolean;
  readApp(appId: string, traceId: string): Promise<HubAppView | null>;
}

export const LOCAL_ONLY_VALIDATION = 'local-only';
export const HUB_VALIDATION = 'hub';

/** Header the Hub ControlBridge expects. Not a session cookie and not a deployment key. */
export const CONTROL_BRIDGE_KEY_HEADER = 'x-identity-hub-control-bridge-key';

export const HUB_URL_ENV = 'ENTERPRISE_DEPLOYMENT_HUB_URL';
export const HUB_BRIDGE_KEY_ENV = 'ENTERPRISE_DEPLOYMENT_HUB_BRIDGE_KEY';

/** Service id recorded on Control operations that called the Hub. */
export const CONTROL_BRIDGE_SERVICE_ID = 'enterprise-deployment';
