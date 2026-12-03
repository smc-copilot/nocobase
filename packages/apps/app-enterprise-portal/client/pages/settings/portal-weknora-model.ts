export const WEKNORA_CAPABILITY_CATEGORIES = [
  'network',
  'version',
  'platformCredential',
  'userManagement',
  'spaceOperations',
  'rbacEnforcement',
  'modelsAgents',
  'sharing',
] as const;

export type WeKnoraCapabilityCategory =
  (typeof WEKNORA_CAPABILITY_CATEGORIES)[number];

export type WeKnoraCheckVerdict =
  | 'passed'
  | 'failed'
  | 'unknown'
  | 'notConfigured'
  | 'pendingExecutionVerification'
  | 'unavailable';

export interface WeKnoraApplication {
  readonly appCode: string;
  readonly name: string;
  readonly appType: string;
  readonly casdoorAppKey: string | null;
  readonly enabled: boolean;
  readonly adopted: boolean;
  readonly managementEnabled: boolean;
  readonly writeFrozen: boolean;
  readonly freezeReason: string | null;
  readonly deploymentKey: string | null;
  readonly expectedVersion: string | null;
  readonly lastCheckedAt: string | null;
}

export interface WeKnoraAvailableRefs {
  readonly platformApiKeyRefs: readonly string[];
  readonly systemAdminCredentialRefs: readonly string[];
  readonly tenantOperatorCredentialRefs: readonly string[];
  readonly sourceTenantKeyRefs: readonly string[];
}

export interface WeKnoraInstanceConfig {
  readonly appCode: string;
  readonly instanceId: string | null;
  readonly deploymentKey: string | null;
  readonly apiBaseUrl: string | null;
  readonly expectedVersion: string;
  readonly managementEnabled: boolean;
  readonly platformApiKeyRef: string | null;
  readonly systemAdminCredentialRef: string | null;
  readonly tenantOperatorCredentialRefs: readonly string[];
  readonly sourceTenantKeyRefs: readonly string[];
  readonly accountControlMode: 'observe' | 'managedExclusive';
  readonly revision: number | null;
  readonly writeFrozen: boolean;
  readonly freezeReason: string | null;
  readonly catalogAppType: string;
  readonly casdoorAppKey: string | null;
  readonly availableCredentialRefs: WeKnoraAvailableRefs;
}

export interface WeKnoraCapabilityCheck {
  readonly category: WeKnoraCapabilityCategory;
  readonly verdict: WeKnoraCheckVerdict;
  readonly summary: string;
  readonly observedVersion?: string | null;
  readonly writeAccess?: WeKnoraCheckVerdict;
  readonly rbacEnforced?: boolean | null;
}

export interface WeKnoraCapabilityReport {
  readonly checkedAt: string;
  readonly expectedVersion: string;
  readonly checks: readonly WeKnoraCapabilityCheck[];
  readonly evidence: Readonly<Record<string, unknown>>;
}

export interface WeKnoraConfigDraft {
  readonly deploymentKey: string;
  readonly apiBaseUrl: string;
  readonly expectedVersion: string;
  readonly managementEnabled: boolean;
  readonly platformApiKeyRef: string;
  readonly systemAdminCredentialRef: string;
  readonly tenantOperatorCredentialRef: string;
}

export const emptyWeKnoraDraft: WeKnoraConfigDraft = {
  deploymentKey: '',
  apiBaseUrl: '',
  expectedVersion: 'v0.9.0',
  managementEnabled: false,
  platformApiKeyRef: '',
  systemAdminCredentialRef: '',
  tenantOperatorCredentialRef: '',
};

export function weknoraApplicationsPath(): string {
  return 'enterpriseAppPortal/weknora/applications';
}

export function weknoraInstanceConfigPath(appCode: string): string {
  return `${weknoraApplicationsPath()}/${encodeURIComponent(appCode)}/instanceConfig`;
}

export function weknoraTestConnectionPath(appCode: string): string {
  return `${weknoraApplicationsPath()}/${encodeURIComponent(appCode)}/testConnection`;
}

export function weknoraCapabilitiesPath(appCode: string): string {
  return `${weknoraApplicationsPath()}/${encodeURIComponent(appCode)}/capabilities`;
}

export function draftFromConfig(
  config: WeKnoraInstanceConfig | undefined,
): WeKnoraConfigDraft {
  if (!config) return emptyWeKnoraDraft;
  return {
    deploymentKey: config.deploymentKey ?? '',
    apiBaseUrl: config.apiBaseUrl ?? '',
    expectedVersion: config.expectedVersion || 'v0.9.0',
    managementEnabled: config.managementEnabled,
    platformApiKeyRef: config.platformApiKeyRef ?? '',
    systemAdminCredentialRef: config.systemAdminCredentialRef ?? '',
    tenantOperatorCredentialRef: config.tenantOperatorCredentialRefs[0] ?? '',
  };
}

export function buildInstanceConfigBody(
  draft: WeKnoraConfigDraft,
  revision: number | null,
): Record<string, unknown> {
  const body: Record<string, unknown> = {
    deploymentKey: draft.deploymentKey.trim(),
    apiBaseUrl: draft.apiBaseUrl.trim(),
    expectedVersion: draft.expectedVersion.trim() || 'v0.9.0',
    managementEnabled: draft.managementEnabled,
    platformApiKeyRef: draft.platformApiKeyRef.trim() || null,
    systemAdminCredentialRef: draft.systemAdminCredentialRef.trim() || null,
    tenantOperatorCredentialRefs: draft.tenantOperatorCredentialRef.trim()
      ? [draft.tenantOperatorCredentialRef.trim()]
      : [],
    sourceTenantKeyRefs: [],
    accountControlMode: 'observe',
  };
  if (revision !== null) body.revision = revision;
  return body;
}

export function capabilityLabelKey(
  category: WeKnoraCapabilityCategory,
): string {
  return `settings.portalWeknoraCheck.${category}`;
}

export function verdictLabelKey(verdict: WeKnoraCheckVerdict): string {
  return `settings.portalWeknoraVerdict.${verdict}`;
}

export function hasOverallHealthyFlag(payload: unknown): boolean {
  if (!payload || typeof payload !== 'object') return false;
  const record = payload as Record<string, unknown>;
  return (
    record.healthy === true ||
    record.ok === true ||
    record.overallHealthy === true ||
    record.status === 'healthy'
  );
}

export function readApplications(payload: unknown): WeKnoraApplication[] {
  const data = asRecord(payload)?.data;
  if (!Array.isArray(data)) return [];
  return data.flatMap((row) => {
    const record = asRecord(row);
    if (!record || typeof record.appCode !== 'string') return [];
    return [
      {
        appCode: record.appCode,
        name: typeof record.name === 'string' ? record.name : record.appCode,
        appType:
          typeof record.appType === 'string' ? record.appType : 'weknora',
        casdoorAppKey:
          typeof record.casdoorAppKey === 'string'
            ? record.casdoorAppKey
            : null,
        enabled: record.enabled !== false,
        adopted: record.adopted === true,
        managementEnabled: record.managementEnabled === true,
        writeFrozen: record.writeFrozen === true,
        freezeReason:
          typeof record.freezeReason === 'string' ? record.freezeReason : null,
        deploymentKey:
          typeof record.deploymentKey === 'string'
            ? record.deploymentKey
            : null,
        expectedVersion:
          typeof record.expectedVersion === 'string'
            ? record.expectedVersion
            : null,
        lastCheckedAt:
          typeof record.lastCheckedAt === 'string'
            ? record.lastCheckedAt
            : null,
      },
    ];
  });
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}
