import {
  LEGACY_WEKNORA_PORTAL_MODEL_KEY_ENV,
  WEKNORA_API_PLATFORM_KEY_ENV,
} from '../../config.js';
import { portalError } from '../../errors.js';
import type { ResolvedWeKnoraRuntime } from './runtime-config.js';

export type WeKnoraPrincipalKind =
  'platformKey' | 'systemAdminSession' | 'tenantOperator';

export type WeKnoraResolvedPrincipal =
  | {
      readonly kind: 'platformKey';
      readonly ref: string;
      readonly token: string;
    }
  | {
      readonly kind: 'systemAdminSession';
      readonly ref: string;
      readonly email: string;
      readonly password: string;
    }
  | {
      readonly kind: 'tenantOperator';
      readonly ref: string;
      readonly email?: string;
      readonly password?: string;
      readonly token?: string;
      readonly spaceIds: readonly string[];
    };

export interface WeKnoraAvailableCredentialRefs {
  readonly platformApiKeyRefs: readonly string[];
  readonly systemAdminCredentialRefs: readonly string[];
  readonly tenantOperatorCredentialRefs: readonly string[];
  readonly sourceTenantKeyRefs: readonly string[];
}

export function availableCredentialRefs(
  runtime: ResolvedWeKnoraRuntime,
): WeKnoraAvailableCredentialRefs {
  return {
    platformApiKeyRefs: runtime.platformApiKeyRefs,
    systemAdminCredentialRefs: runtime.systemAdminCredentialRefs.map(
      (entry) => entry.name,
    ),
    tenantOperatorCredentialRefs: runtime.tenantOperatorCredentialRefs.map(
      (entry) => entry.name,
    ),
    sourceTenantKeyRefs: runtime.sourceTenantKeyRefs.map((entry) => entry.name),
  };
}

export function assertApprovedPlatformKeyRef(
  runtime: ResolvedWeKnoraRuntime,
  ref: string | null | undefined,
): string | null {
  const name = ref?.trim() || '';
  if (!name) return null;
  if (!runtime.platformApiKeyRefs.includes(name)) {
    throw portalError(
      'INVALID_ARGUMENT',
      'WEKNORA_CREDENTIAL_REF_NOT_ALLOWED',
      'The platform API key reference is not in the approved runtime list.',
    );
  }
  return name;
}

export function assertApprovedSystemAdminRef(
  runtime: ResolvedWeKnoraRuntime,
  ref: string | null | undefined,
): string | null {
  const name = ref?.trim() || '';
  if (!name) return null;
  if (!runtime.systemAdminCredentialRefs.some((entry) => entry.name === name)) {
    throw portalError(
      'INVALID_ARGUMENT',
      'WEKNORA_CREDENTIAL_REF_NOT_ALLOWED',
      'The system-admin credential reference is not in the approved runtime list.',
    );
  }
  return name;
}

export function assertApprovedTenantOperatorRefs(
  runtime: ResolvedWeKnoraRuntime,
  refs: readonly string[] | null | undefined,
): readonly string[] {
  const names = unique(refs ?? []);
  const allowed = new Set(
    runtime.tenantOperatorCredentialRefs.map((entry) => entry.name),
  );
  for (const name of names) {
    if (!allowed.has(name)) {
      throw portalError(
        'INVALID_ARGUMENT',
        'WEKNORA_CREDENTIAL_REF_NOT_ALLOWED',
        'A tenant operator credential reference is not in the approved runtime list.',
      );
    }
  }
  return names;
}

export function assertApprovedSourceTenantKeyRefs(
  runtime: ResolvedWeKnoraRuntime,
  refs: readonly string[] | null | undefined,
): readonly string[] {
  const names = unique(refs ?? []);
  const allowed = new Set(
    runtime.sourceTenantKeyRefs.map((entry) => entry.name),
  );
  for (const name of names) {
    if (!allowed.has(name)) {
      throw portalError(
        'INVALID_ARGUMENT',
        'WEKNORA_CREDENTIAL_REF_NOT_ALLOWED',
        'A source tenant key reference is not in the approved runtime list.',
      );
    }
  }
  return names;
}

/**
 * Member-init model writes, detail reads, default settings, and reconcile use
 * this ref. Empty stored refs and the former WEKNORA_PORTAL_MODEL_KEY alias
 * resolve to WEKNORA_API_PLATFORM_KEY so that env-only and unselected instances
 * pick up the already configured Portal platform key.
 */
export function effectiveMemberInitPlatformApiKeyRef(
  storedRef: string | null | undefined,
): string {
  const ref = storedRef?.trim() || '';
  if (!ref || ref === LEGACY_WEKNORA_PORTAL_MODEL_KEY_ENV) {
    return WEKNORA_API_PLATFORM_KEY_ENV;
  }
  return ref;
}

function platformKeyRefApproved(
  runtime: ResolvedWeKnoraRuntime,
  ref: string,
): boolean {
  return (
    ref === WEKNORA_API_PLATFORM_KEY_ENV ||
    runtime.platformApiKeyRefs.includes(ref)
  );
}

export function resolvePlatformKey(
  runtime: ResolvedWeKnoraRuntime,
  env: Readonly<Record<string, string | undefined>>,
  ref: string,
): WeKnoraResolvedPrincipal {
  if (!platformKeyRefApproved(runtime, ref)) {
    throw portalError(
      'FAILED_PRECONDITION',
      'WEKNORA_CREDENTIAL_UNAVAILABLE',
      'The platform API key reference is not approved.',
    );
  }
  const token = env[ref]?.trim();
  if (!token) {
    throw portalError(
      'FAILED_PRECONDITION',
      'WEKNORA_CREDENTIAL_UNAVAILABLE',
      'The platform API key environment variable is empty.',
    );
  }
  return { kind: 'platformKey', ref, token };
}

export function resolveSystemAdmin(
  runtime: ResolvedWeKnoraRuntime,
  env: Readonly<Record<string, string | undefined>>,
  ref: string,
): WeKnoraResolvedPrincipal {
  const declared = runtime.systemAdminCredentialRefs.find(
    (entry) => entry.name === ref,
  );
  if (!declared) {
    throw portalError(
      'FAILED_PRECONDITION',
      'WEKNORA_CREDENTIAL_UNAVAILABLE',
      'The system-admin credential reference is not approved.',
    );
  }
  const email = env[declared.emailEnv]?.trim();
  const password = env[declared.passwordEnv]?.trim();
  if (!email || !password) {
    throw portalError(
      'FAILED_PRECONDITION',
      'WEKNORA_CREDENTIAL_UNAVAILABLE',
      'The system-admin email or password environment variable is empty.',
    );
  }
  return { kind: 'systemAdminSession', ref, email, password };
}

export function resolveTenantOperator(
  runtime: ResolvedWeKnoraRuntime,
  env: Readonly<Record<string, string | undefined>>,
  ref: string,
): WeKnoraResolvedPrincipal {
  const declared = runtime.tenantOperatorCredentialRefs.find(
    (entry) => entry.name === ref,
  );
  if (!declared) {
    throw portalError(
      'FAILED_PRECONDITION',
      'WEKNORA_CREDENTIAL_UNAVAILABLE',
      'The tenant operator credential reference is not approved.',
    );
  }
  const email = declared.emailEnv ? env[declared.emailEnv]?.trim() : undefined;
  const password = declared.passwordEnv
    ? env[declared.passwordEnv]?.trim()
    : undefined;
  const token = declared.tokenEnv ? env[declared.tokenEnv]?.trim() : undefined;
  if (!token && !(email && password)) {
    throw portalError(
      'FAILED_PRECONDITION',
      'WEKNORA_CREDENTIAL_UNAVAILABLE',
      'The tenant operator credential environment variables are empty.',
    );
  }
  return {
    kind: 'tenantOperator',
    ref,
    email,
    password,
    token,
    spaceIds: declared.spaceIds ?? [],
  };
}

export type CredentialResolveResult =
  | { readonly ok: true; readonly principal: WeKnoraResolvedPrincipal }
  | {
      readonly ok: false;
      readonly reasonCode: string;
      readonly summary: string;
    };

export function tryResolvePlatformKey(
  runtime: ResolvedWeKnoraRuntime,
  env: Readonly<Record<string, string | undefined>>,
  ref: string,
): CredentialResolveResult {
  return wrapResolve(() => resolvePlatformKey(runtime, env, ref));
}

export function tryResolveSystemAdmin(
  runtime: ResolvedWeKnoraRuntime,
  env: Readonly<Record<string, string | undefined>>,
  ref: string,
): CredentialResolveResult {
  return wrapResolve(() => resolveSystemAdmin(runtime, env, ref));
}

export function tryResolveTenantOperator(
  runtime: ResolvedWeKnoraRuntime,
  env: Readonly<Record<string, string | undefined>>,
  ref: string,
): CredentialResolveResult {
  return wrapResolve(() => resolveTenantOperator(runtime, env, ref));
}

function wrapResolve(
  resolve: () => WeKnoraResolvedPrincipal,
): CredentialResolveResult {
  try {
    return { ok: true, principal: resolve() };
  } catch (error) {
    const rawReason =
      error && typeof error === 'object' && 'reason' in error
        ? Reflect.get(error, 'reason')
        : undefined;
    const reason =
      typeof rawReason === 'string'
        ? rawReason
        : 'WEKNORA_CREDENTIAL_UNAVAILABLE';
    return {
      ok: false,
      reasonCode: reason,
      summary: 'The credential reference could not be resolved.',
    };
  }
}

export function secretValuesOf(
  principal: WeKnoraResolvedPrincipal,
): readonly string[] {
  if (principal.kind === 'platformKey') return [principal.token];
  if (principal.kind === 'systemAdminSession') {
    return [principal.email, principal.password];
  }
  return [principal.email, principal.password, principal.token].filter(
    (value): value is string => Boolean(value),
  );
}

function unique(values: readonly string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const value of values) {
    const text = value.trim();
    if (!text || seen.has(text)) continue;
    seen.add(text);
    result.push(text);
  }
  return result;
}
