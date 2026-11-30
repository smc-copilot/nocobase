import { timingSafeEqual } from 'node:crypto';

import { hubError } from './errors.js';

/** Header carrying the Control service principal. Not a session and not a deployment key. */
export const CONTROL_BRIDGE_KEY_HEADER = 'x-identity-hub-control-bridge-key';

/**
 * Optional scope header. It can only narrow a request to a scope the presented
 * key already grants. It cannot grant a scope by itself.
 */
export const CONTROL_BRIDGE_SCOPE_HEADER =
  'x-identity-hub-control-bridge-scope';

export const CONTROL_BRIDGE_SCOPE = 'registry.read';

export const CONTROL_BRIDGE_SCOPE_ADMISSION_EVALUATE = 'admission.evaluate';

export const CONTROL_BRIDGE_SCOPE_DEPLOYMENT_WRITEBACK = 'deployment.writeback';

export type ControlBridgeScope =
  | typeof CONTROL_BRIDGE_SCOPE
  | typeof CONTROL_BRIDGE_SCOPE_ADMISSION_EVALUATE
  | typeof CONTROL_BRIDGE_SCOPE_DEPLOYMENT_WRITEBACK;

const CONTROL_BRIDGE_SCOPES: readonly ControlBridgeScope[] = [
  CONTROL_BRIDGE_SCOPE,
  CONTROL_BRIDGE_SCOPE_ADMISSION_EVALUATE,
  CONTROL_BRIDGE_SCOPE_DEPLOYMENT_WRITEBACK,
];

/** Legacy credential. It grants `registry.read` only. */
export const CONTROL_BRIDGE_KEY_ENV = 'IDENTITY_HUB_CONTROL_BRIDGE_KEY';

export const CONTROL_BRIDGE_REGISTRY_READ_KEY_ENV =
  'IDENTITY_HUB_CONTROL_BRIDGE_REGISTRY_READ_KEY';

export const CONTROL_BRIDGE_ADMISSION_EVALUATE_KEY_ENV =
  'IDENTITY_HUB_CONTROL_BRIDGE_ADMISSION_EVALUATE_KEY';

export const CONTROL_BRIDGE_DEPLOYMENT_WRITEBACK_KEY_ENV =
  'IDENTITY_HUB_CONTROL_BRIDGE_DEPLOYMENT_WRITEBACK_KEY';

export const CONTROL_BRIDGE_SERVICE_ID = 'control-bridge';

export interface ControlBridgeKeys {
  /** Dedicated `registry.read` credential. Does not grant other scopes. */
  readonly registryRead: string;
  /** Dedicated `admission.evaluate` credential. Does not grant other scopes. */
  readonly admissionEvaluate: string;
  /** Dedicated `deployment.writeback` credential. Does not grant other scopes. */
  readonly deploymentWriteback: string;
  /**
   * Legacy `IDENTITY_HUB_CONTROL_BRIDGE_KEY`. This field grants
   * `registry.read` only. It does not grant admission or writeback.
   */
  readonly legacyRegistryRead: string;
}

/**
 * Each env var grants only its own scope. The legacy key is `registry.read`
 * and does not fill admission or writeback when those variables are unset.
 */
export function controlBridgeKeysFromEnv(
  env: NodeJS.ProcessEnv = process.env,
): ControlBridgeKeys {
  return {
    registryRead: env[CONTROL_BRIDGE_REGISTRY_READ_KEY_ENV]?.trim() ?? '',
    admissionEvaluate:
      env[CONTROL_BRIDGE_ADMISSION_EVALUATE_KEY_ENV]?.trim() ?? '',
    deploymentWriteback:
      env[CONTROL_BRIDGE_DEPLOYMENT_WRITEBACK_KEY_ENV]?.trim() ?? '',
    legacyRegistryRead: env[CONTROL_BRIDGE_KEY_ENV]?.trim() ?? '',
  };
}

/** @deprecated Use `controlBridgeKeysFromEnv`. The legacy value is registry.read only. */
export function readControlBridgeKey(
  env: NodeJS.ProcessEnv = process.env,
): string {
  const keys = controlBridgeKeysFromEnv(env);
  return keys.registryRead || keys.legacyRegistryRead;
}

export type ControlBridgeDenial = {
  readonly ok: false;
  readonly status: 'UNAUTHENTICATED' | 'PERMISSION_DENIED';
  readonly reason: string;
  readonly message: string;
};

export type ControlBridgeDecision =
  | { readonly ok: true; readonly scope: ControlBridgeScope }
  | ControlBridgeDenial;

/**
 * The scope is the scope of the key that matched. A header can select among
 * the scopes that one key actually grants. It cannot add a scope.
 * An omitted header grants the scope only when exactly one configured key matches.
 */
export function decideControlBridge(input: {
  readonly keys: ControlBridgeKeys;
  readonly presentedKey: string | undefined;
  readonly presentedScope: string | undefined;
}): ControlBridgeDecision {
  const presented = input.presentedKey?.trim() ?? '';
  if (!presented) return unauthenticated();
  const matched = scopesForKey(input.keys, presented);
  if (matched.length === 0) return unauthenticated();
  const requested = input.presentedScope?.trim() ?? '';
  if (requested) {
    if (!isControlBridgeScope(requested) || !matched.includes(requested)) {
      return scopeDenied();
    }
    return { ok: true, scope: requested };
  }
  if (matched.length !== 1) return scopeDenied();
  return { ok: true, scope: matched[0] };
}

function scopesForKey(
  keys: ControlBridgeKeys,
  presented: string,
): ControlBridgeScope[] {
  const matched: ControlBridgeScope[] = [];
  const add = (scope: ControlBridgeScope) => {
    if (!matched.includes(scope)) matched.push(scope);
  };
  if (keys.registryRead && keysMatch(keys.registryRead, presented)) {
    add(CONTROL_BRIDGE_SCOPE);
  }
  if (keys.admissionEvaluate && keysMatch(keys.admissionEvaluate, presented)) {
    add(CONTROL_BRIDGE_SCOPE_ADMISSION_EVALUATE);
  }
  if (
    keys.deploymentWriteback &&
    keysMatch(keys.deploymentWriteback, presented)
  ) {
    add(CONTROL_BRIDGE_SCOPE_DEPLOYMENT_WRITEBACK);
  }
  // The legacy variable adds registry.read only. It never adds the other scopes.
  if (
    keys.legacyRegistryRead &&
    keysMatch(keys.legacyRegistryRead, presented)
  ) {
    add(CONTROL_BRIDGE_SCOPE);
  }
  return matched;
}

function unauthenticated(): ControlBridgeDenial {
  return {
    ok: false,
    status: 'UNAUTHENTICATED',
    reason: 'IDENTITY_HUB_CONTROL_BRIDGE_DENIED',
    message:
      'ControlBridge requires x-identity-hub-control-bridge-key. A session or deployment key is not accepted.',
  };
}

function scopeDenied(): ControlBridgeDenial {
  return {
    ok: false,
    status: 'PERMISSION_DENIED',
    reason: 'IDENTITY_HUB_CONTROL_BRIDGE_SCOPE_DENIED',
    message:
      'This ControlBridge credential does not grant the requested scope.',
  };
}

function isControlBridgeScope(scope: string): scope is ControlBridgeScope {
  return (CONTROL_BRIDGE_SCOPES as readonly string[]).includes(scope);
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
  authenticate(
    presentedKey: string | undefined,
    presentedScope?: string,
  ): ControlBridgePrincipal | null;
  /**
   * Same check as `authenticate`, keeping the denial status. Routes use it
   * so a wrong scope is 403 and a wrong key is 401.
   */
  decide?(
    presentedKey: string | undefined,
    presentedScope: string | undefined,
  ): ControlBridgeDecision;
}

/** Keys from the scoped env vars. The legacy key grants registry.read only. */
export function controlBridgeAuthenticatorFromEnv(
  env: NodeJS.ProcessEnv = process.env,
): ControlBridgeAuthenticator {
  const keys = controlBridgeKeysFromEnv(env);
  return {
    authenticate(presentedKey, presentedScope) {
      const decision = decideControlBridge({
        keys,
        presentedKey,
        presentedScope,
      });
      if (!decision.ok) return null;
      return {
        serviceId: CONTROL_BRIDGE_SERVICE_ID,
        scopes: [decision.scope],
      };
    },
    decide(presentedKey, presentedScope) {
      return decideControlBridge({ keys, presentedKey, presentedScope });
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
      'This ControlBridge credential does not grant the requested scope.',
    );
  }
}
