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

export type WeKnoraCurrentness =
  'current' | 'stale' | 'superseded' | 'historical' | 'absent' | 'error';

export interface WeKnoraApplication {
  readonly appCode: string;
  readonly instanceId: string | null;
  readonly name: string;
  readonly appType: string;
  readonly casdoorAppKey: string | null;
  readonly enabled: boolean;
  readonly adopted: boolean;
  readonly managementEnabled: boolean;
  readonly writeFrozen: boolean;
  readonly freezeReason: string | null;
  readonly catalogState: string | null;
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

export interface WeKnoraIdentityView {
  readonly fingerprint: string;
  readonly appType: string | null;
  readonly casdoorAppKey: string | null;
  readonly deploymentKey: string | null;
  readonly normalizedTarget: string | null;
  readonly confirmationMethod: string | null;
  readonly confirmedAt: string | null;
  readonly confirmationReason: string | null;
  readonly evidenceSummary: string | null;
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
  readonly probeTenantId: string | null;
  readonly revision: number | null;
  readonly writeFrozen: boolean;
  readonly freezeReason: string | null;
  readonly catalogState: string | null;
  readonly catalogAppType: string | null;
  readonly casdoorAppKey: string | null;
  readonly confirmedIdentity: WeKnoraIdentityView | null;
  readonly candidateIdentity: WeKnoraIdentityView | null;
  readonly availableCredentialRefs: WeKnoraAvailableRefs;
}

export interface WeKnoraCapabilitySubItem {
  readonly id: string;
  readonly verdict: WeKnoraCheckVerdict;
  readonly reasonCode: string;
  readonly summary: string;
  readonly readAccess: WeKnoraCheckVerdict;
  readonly writeAccess: WeKnoraCheckVerdict;
}

export interface WeKnoraCapabilityCheck {
  readonly category: WeKnoraCapabilityCategory;
  readonly verdict: WeKnoraCheckVerdict;
  readonly reasonCode?: string;
  readonly summary: string;
  readonly observedVersion?: string | null;
  readonly writeAccess?: WeKnoraCheckVerdict;
  readonly rbacEnforced?: boolean | null;
  readonly principalKind?: string | null;
  readonly credentialRef?: string | null;
  readonly probeTenantId?: string | null;
  readonly subItems?: readonly WeKnoraCapabilitySubItem[];
}

export interface WeKnoraCapabilityReport {
  readonly checkId?: string;
  readonly schemaVersion?: number;
  readonly instanceId?: string;
  readonly appCode?: string;
  readonly configRevision?: number;
  readonly checkedAt: string;
  readonly expectedVersion: string;
  readonly probeTenantId?: string | null;
  readonly checks: readonly WeKnoraCapabilityCheck[];
  readonly evidence: Readonly<Record<string, unknown>>;
  readonly unknownTreatedAsNotPassed?: true;
}

export interface WeKnoraCapabilitiesSnapshot {
  readonly checkId: string | null;
  readonly currentness: WeKnoraCurrentness;
  readonly stale: boolean;
  readonly staleReasons: readonly string[];
  readonly checkedAt: string | null;
  readonly configRevision: number | null;
  readonly currentConfigRevision: number | null;
  readonly probeTenantId: string | null;
  readonly checks: readonly WeKnoraCapabilityCheck[];
}

export interface WeKnoraConfigDraft {
  readonly deploymentKey: string;
  readonly apiBaseUrl: string;
  readonly expectedVersion: string;
  readonly managementEnabled: boolean;
  readonly platformApiKeyRef: string;
  readonly systemAdminCredentialRef: string;
  readonly tenantOperatorCredentialRef: string;
  readonly probeTenantId: string;
}

export const emptyWeKnoraDraft: WeKnoraConfigDraft = {
  deploymentKey: '',
  apiBaseUrl: '',
  expectedVersion: 'v0.9.0',
  managementEnabled: false,
  platformApiKeyRef: '',
  systemAdminCredentialRef: '',
  tenantOperatorCredentialRef: '',
  probeTenantId: '',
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

export function weknoraConfirmIdentityPath(instanceId: string): string {
  return `enterpriseAppPortal/weknora/instances/${encodeURIComponent(instanceId)}/confirmIdentity`;
}

export function weknoraDisableManagementPath(instanceId: string): string {
  return `enterpriseAppPortal/weknora/instances/${encodeURIComponent(instanceId)}/disableManagement`;
}

export function draftFromConfig(
  config: WeKnoraInstanceConfig | undefined | null,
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
    probeTenantId: config.probeTenantId ?? '',
  };
}

export function isDraftDirty(
  draft: WeKnoraConfigDraft,
  config: WeKnoraInstanceConfig | undefined | null,
): boolean {
  const current = draftFromConfig(config);
  return (
    draft.deploymentKey !== current.deploymentKey ||
    draft.apiBaseUrl !== current.apiBaseUrl ||
    draft.expectedVersion !== current.expectedVersion ||
    draft.managementEnabled !== current.managementEnabled ||
    draft.platformApiKeyRef !== current.platformApiKeyRef ||
    draft.systemAdminCredentialRef !== current.systemAdminCredentialRef ||
    draft.tenantOperatorCredentialRef !== current.tenantOperatorCredentialRef ||
    draft.probeTenantId !== current.probeTenantId
  );
}

export function buildInstanceConfigBody(
  draft: WeKnoraConfigDraft,
  saved: WeKnoraInstanceConfig | undefined | null,
): Record<string, unknown> {
  if (!saved?.instanceId) {
    const body: Record<string, unknown> = {
      deploymentKey: draft.deploymentKey.trim(),
      apiBaseUrl: draft.apiBaseUrl.trim(),
      expectedVersion: draft.expectedVersion.trim() || 'v0.9.0',
      managementEnabled: draft.managementEnabled,
      platformApiKeyRef: draft.platformApiKeyRef.trim() || null,
      systemAdminCredentialRef: draft.systemAdminCredentialRef.trim() || null,
      probeTenantId: draft.probeTenantId.trim() || null,
    };
    if (draft.tenantOperatorCredentialRef.trim()) {
      body.tenantOperatorCredentialRefs = [
        draft.tenantOperatorCredentialRef.trim(),
      ];
    }
    return body;
  }
  const current = draftFromConfig(saved);
  const body: Record<string, unknown> = { revision: saved.revision };
  if (draft.deploymentKey !== current.deploymentKey) {
    body.deploymentKey = draft.deploymentKey.trim();
  }
  if (draft.apiBaseUrl !== current.apiBaseUrl) {
    body.apiBaseUrl = draft.apiBaseUrl.trim();
  }
  if (draft.expectedVersion !== current.expectedVersion) {
    body.expectedVersion = draft.expectedVersion.trim() || 'v0.9.0';
  }
  if (draft.managementEnabled !== current.managementEnabled) {
    body.managementEnabled = draft.managementEnabled;
  }
  if (draft.platformApiKeyRef !== current.platformApiKeyRef) {
    body.platformApiKeyRef = draft.platformApiKeyRef.trim() || null;
  }
  if (draft.systemAdminCredentialRef !== current.systemAdminCredentialRef) {
    body.systemAdminCredentialRef =
      draft.systemAdminCredentialRef.trim() || null;
  }
  if (draft.probeTenantId !== current.probeTenantId) {
    body.probeTenantId = draft.probeTenantId.trim() || null;
  }
  if (
    draft.tenantOperatorCredentialRef !== current.tenantOperatorCredentialRef
  ) {
    const rest = saved.tenantOperatorCredentialRefs.slice(1);
    const first = draft.tenantOperatorCredentialRef.trim();
    body.tenantOperatorCredentialRefs = first ? [first, ...rest] : rest;
  }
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
        instanceId:
          typeof record.instanceId === 'string' ? record.instanceId : null,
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
        catalogState:
          typeof record.catalogState === 'string' ? record.catalogState : null,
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
