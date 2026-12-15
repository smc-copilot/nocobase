import {
  DEFAULT_WEKNORA_MAX_WRITE_TASKS,
  DEFAULT_WEKNORA_REMOTE_TIMEOUT_MS,
  MAX_WEKNORA_REMOTE_TIMEOUT_MS,
  MAX_WEKNORA_WRITE_TASKS_PER_INSTANCE,
  MIN_WEKNORA_REMOTE_TIMEOUT_MS,
  type EnterpriseAppPortalConfig,
  type WeKnoraSourceTenantKeyRef,
  type WeKnoraSystemAdminCredentialRef,
  type WeKnoraTenantOperatorCredentialRef,
} from '../../config.js';

const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,127}$/u;
const REF_NAME = /^[A-Za-z][A-Za-z0-9._-]{0,63}$/u;

export interface ResolvedWeKnoraRuntime {
  readonly apiHostAllowlist: readonly string[];
  readonly apiAllowHttp: boolean;
  readonly apiAllowPrivateDns: boolean;
  readonly remoteTimeoutMs: number;
  readonly maxWriteTasksPerInstance: number;
  readonly platformApiKeyRefs: readonly string[];
  readonly systemAdminCredentialRefs: readonly WeKnoraSystemAdminCredentialRef[];
  readonly tenantOperatorCredentialRefs: readonly WeKnoraTenantOperatorCredentialRef[];
  readonly sourceTenantKeyRefs: readonly WeKnoraSourceTenantKeyRef[];
}

export function weknoraGuardOptionsFrom(config: EnterpriseAppPortalConfig): {
  readonly allowHttp: boolean;
  readonly allowPrivateDns: boolean;
} {
  const weknora = config.weknora ?? {};
  return {
    allowHttp: weknora.apiAllowHttp === true,
    allowPrivateDns: weknora.apiAllowPrivateDns === true,
  };
}

export function resolveWeKnoraRuntime(
  config: EnterpriseAppPortalConfig,
): ResolvedWeKnoraRuntime {
  const weknora = config.weknora ?? {};
  return {
    apiHostAllowlist: uniqueNames(weknora.apiHostAllowlist ?? []),
    apiAllowHttp: weknora.apiAllowHttp === true,
    apiAllowPrivateDns: weknora.apiAllowPrivateDns === true,
    remoteTimeoutMs: clamp(
      weknora.remoteTimeoutMs ?? DEFAULT_WEKNORA_REMOTE_TIMEOUT_MS,
      MIN_WEKNORA_REMOTE_TIMEOUT_MS,
      MAX_WEKNORA_REMOTE_TIMEOUT_MS,
    ),
    maxWriteTasksPerInstance: clamp(
      weknora.maxWriteTasksPerInstance ?? DEFAULT_WEKNORA_MAX_WRITE_TASKS,
      1,
      MAX_WEKNORA_WRITE_TASKS_PER_INSTANCE,
    ),
    platformApiKeyRefs: uniqueNames(weknora.platformApiKeyRefs ?? []).filter(
      (name) => ENV_NAME.test(name),
    ),
    systemAdminCredentialRefs: (weknora.systemAdminCredentialRefs ?? []).filter(
      (entry) =>
        REF_NAME.test(entry.name) &&
        ENV_NAME.test(entry.emailEnv) &&
        ENV_NAME.test(entry.passwordEnv),
    ),
    tenantOperatorCredentialRefs: (
      weknora.tenantOperatorCredentialRefs ?? []
    ).filter(
      (entry) =>
        REF_NAME.test(entry.name) &&
        (entry.tokenEnv ? ENV_NAME.test(entry.tokenEnv) : true) &&
        (entry.emailEnv ? ENV_NAME.test(entry.emailEnv) : true) &&
        (entry.passwordEnv ? ENV_NAME.test(entry.passwordEnv) : true),
    ),
    sourceTenantKeyRefs: (weknora.sourceTenantKeyRefs ?? []).filter(
      (entry) =>
        REF_NAME.test(entry.name) &&
        ENV_NAME.test(entry.apiKeyEnv) &&
        entry.spaceId.trim().length > 0,
    ),
  };
}

export function isApprovedEnvName(name: string): boolean {
  return ENV_NAME.test(name);
}

export function isApprovedRefName(name: string): boolean {
  return REF_NAME.test(name);
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, Math.trunc(value)));
}

function uniqueNames(values: readonly string[]): string[] {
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
