import { timingSafeEqual } from 'node:crypto';

import { hubError } from './errors.js';

/** Header carrying the Control service principal. Not a session and not a deployment key. */
export const CONTROL_BRIDGE_KEY_HEADER = 'x-identity-hub-control-bridge-key';

/** Optional scope header. The key grants only `registry.read`. */
export const CONTROL_BRIDGE_SCOPE_HEADER =
  'x-identity-hub-control-bridge-scope';

export const CONTROL_BRIDGE_SCOPE = 'registry.read';

export const CONTROL_BRIDGE_KEY_ENV = 'IDENTITY_HUB_CONTROL_BRIDGE_KEY';

export const CONTROL_BRIDGE_SERVICE_ID = 'control-bridge';

export function readControlBridgeKey(
  env: NodeJS.ProcessEnv = process.env,
): string {
  return env[CONTROL_BRIDGE_KEY_ENV]?.trim() ?? '';
}

export type ControlBridgeDenial = {
  readonly ok: false;
  readonly status: 'UNAUTHENTICATED' | 'PERMISSION_DENIED';
  readonly reason: string;
  readonly message: string;
};

export type ControlBridgeDecision =
  | { readonly ok: true; readonly scope: typeof CONTROL_BRIDGE_SCOPE }
  | ControlBridgeDenial;

/**
 * Accepts the bridge key only for `registry.read`. A missing key, a mismatch,
 * and an unconfigured hub all deny. A different scope denies even when the
 * key matches.
 */
export function decideControlBridge(input: {
  readonly configuredKey: string;
  readonly presentedKey: string | undefined;
  readonly presentedScope: string | undefined;
}): ControlBridgeDecision {
  const configured = input.configuredKey.trim();
  const presented = input.presentedKey?.trim() ?? '';
  if (!configured || !presented || !keysMatch(configured, presented)) {
    return {
      ok: false,
      status: 'UNAUTHENTICATED',
      reason: 'IDENTITY_HUB_CONTROL_BRIDGE_DENIED',
      message:
        'ControlBridge requires x-identity-hub-control-bridge-key. A session or deployment key is not accepted.',
    };
  }
  const scope = input.presentedScope?.trim() || CONTROL_BRIDGE_SCOPE;
  if (scope !== CONTROL_BRIDGE_SCOPE) {
    return {
      ok: false,
      status: 'PERMISSION_DENIED',
      reason: 'IDENTITY_HUB_CONTROL_BRIDGE_SCOPE_DENIED',
      message: 'This ControlBridge credential only grants registry.read.',
    };
  }
  return { ok: true, scope: CONTROL_BRIDGE_SCOPE };
}

function keysMatch(expected: string, presented: string): boolean {
  const left = Buffer.from(expected);
  const right = Buffer.from(presented);
  if (left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}

export const CONTROL_BRIDGE_SCOPE_REGISTRY_READ: typeof CONTROL_BRIDGE_SCOPE =
  CONTROL_BRIDGE_SCOPE;

export interface ControlBridgePrincipal {
  readonly serviceId: string;
  readonly scopes: readonly string[];
}

export interface ControlBridgeAuthenticator {
  authenticate(presentedKey: string | undefined): ControlBridgePrincipal | null;
}

/** Key from IDENTITY_HUB_CONTROL_BRIDGE_KEY. Scope is only registry.read. */
export function controlBridgeAuthenticatorFromEnv(
  env: NodeJS.ProcessEnv = process.env,
): ControlBridgeAuthenticator {
  const configuredKey = readControlBridgeKey(env);
  return {
    authenticate(presentedKey) {
      const decision = decideControlBridge({
        configuredKey,
        presentedKey,
        presentedScope: undefined,
      });
      if (!decision.ok) return null;
      return {
        serviceId: CONTROL_BRIDGE_SERVICE_ID,
        scopes: [CONTROL_BRIDGE_SCOPE],
      };
    },
  };
}

export function assertControlBridgeScope(
  principal: ControlBridgePrincipal,
  scope: string,
): void {
  if (!principal.scopes.includes(scope)) {
    throw hubError(
      'PERMISSION_DENIED',
      'CONTROL_BRIDGE_SCOPE_DENIED',
      'This ControlBridge credential only grants registry.read.',
    );
  }
}
