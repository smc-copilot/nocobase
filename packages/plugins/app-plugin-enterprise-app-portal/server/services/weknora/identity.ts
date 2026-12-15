import { createHash } from 'node:crypto';

import type { ResolvedWeKnoraRuntime } from './runtime-config.js';

export const CAPABILITY_TTL_MS: number = 15 * 60_000;

export type WeKnoraCatalogState =
  'current' | 'typeDrifted' | 'mappingDrifted' | 'missing' | 'unadopted';

export type WeKnoraConfirmationMethod =
  'administratorRegistration' | 'administratorSameDeployment';

export interface WeKnoraConfirmedIdentity {
  readonly appType: string;
  readonly casdoorAppKey: string | null;
  readonly deploymentKey: string;
  readonly normalizedTarget: string;
  readonly fingerprint: string;
  readonly confirmationMethod: WeKnoraConfirmationMethod;
  readonly confirmedAt: string;
  readonly confirmedBy: string | null;
  readonly reason: string | null;
  readonly evidenceSummary: string | null;
  readonly platformApiKeyRef: string | null;
  readonly systemAdminCredentialRef: string | null;
  readonly tenantOperatorCredentialRefs: readonly string[];
  readonly sourceTenantKeyRefs: readonly string[];
  readonly probeTenantId: string | null;
}

export interface WeKnoraCandidateIdentity {
  readonly appType: string | null;
  readonly casdoorAppKey: string | null;
  readonly deploymentKey: string;
  readonly normalizedTarget: string;
  readonly fingerprint: string;
  readonly platformApiKeyRef: string | null;
  readonly systemAdminCredentialRef: string | null;
  readonly tenantOperatorCredentialRefs: readonly string[];
  readonly sourceTenantKeyRefs: readonly string[];
  readonly probeTenantId: string | null;
}

export interface WeKnoraIdentityView {
  readonly fingerprint: string;
  readonly appType: string | null;
  readonly casdoorAppKey: string | null;
  readonly deploymentKey: string | null;
  readonly normalizedTarget: string | null;
  readonly confirmationMethod: WeKnoraConfirmationMethod | null;
  readonly confirmedAt: string | null;
  readonly confirmationReason: string | null;
  readonly evidenceSummary: string | null;
}

export interface WeKnoraFreezeEvaluation {
  readonly writeFrozen: boolean;
  readonly freezeReason: string | null;
  readonly catalogState: WeKnoraCatalogState;
  readonly identityNeedsConfirmation: boolean;
}

export function stableFingerprint(value: unknown): string {
  return createHash('sha256').update(canonicalJson(value)).digest('hex');
}

export function identityFingerprint(parts: {
  readonly appType: string | null;
  readonly casdoorAppKey: string | null;
  readonly deploymentKey: string;
  readonly normalizedTarget: string;
  readonly platformApiKeyRef: string | null;
  readonly systemAdminCredentialRef: string | null;
  readonly tenantOperatorCredentialRefs: readonly string[];
  readonly sourceTenantKeyRefs: readonly string[];
  readonly probeTenantId: string | null;
  readonly operatorSpaceIds: readonly string[];
  readonly sourceSpaceIds: readonly string[];
}): string {
  return stableFingerprint({
    appType: parts.appType,
    casdoorAppKey: parts.casdoorAppKey,
    deploymentKey: parts.deploymentKey,
    normalizedTarget: parts.normalizedTarget,
    platformApiKeyRef: parts.platformApiKeyRef,
    systemAdminCredentialRef: parts.systemAdminCredentialRef,
    tenantOperatorCredentialRefs: [...parts.tenantOperatorCredentialRefs],
    sourceTenantKeyRefs: [...parts.sourceTenantKeyRefs],
    probeTenantId: parts.probeTenantId,
    operatorSpaceIds: [...parts.operatorSpaceIds],
    sourceSpaceIds: [...parts.sourceSpaceIds],
  });
}

export function policyFingerprint(runtime: ResolvedWeKnoraRuntime): string {
  return stableFingerprint({
    apiHostAllowlist: [...runtime.apiHostAllowlist].sort(),
    apiAllowHttp: runtime.apiAllowHttp,
    apiAllowPrivateDns: runtime.apiAllowPrivateDns,
    platformApiKeyRefs: [...runtime.platformApiKeyRefs].sort(),
    systemAdminCredentialRefs: runtime.systemAdminCredentialRefs.map(
      (entry) => entry.name,
    ),
    tenantOperatorCredentialRefs: runtime.tenantOperatorCredentialRefs.map(
      (entry) => ({
        name: entry.name,
        spaceIds: [...(entry.spaceIds ?? [])],
      }),
    ),
    sourceTenantKeyRefs: runtime.sourceTenantKeyRefs.map((entry) => ({
      name: entry.name,
      spaceId: entry.spaceId,
    })),
  });
}

/**
 * Server-only comparison mark. Never returned in API responses, logs, or
 * audits. Uses SHA-256 over the full secret material, not a public password
 * hash.
 */
export function credentialMaterialMark(secrets: readonly string[]): string {
  const material = secrets.filter((value) => value.length > 0).sort();
  return stableFingerprint({ kind: 'weknora-credential-material', material });
}

export function occupiedTargetsOf(instance: {
  readonly apiBaseUrl: string;
  readonly confirmedNormalizedTarget: string | null;
}): readonly string[] {
  const occupied = new Set<string>();
  if (instance.apiBaseUrl) occupied.add(instance.apiBaseUrl);
  if (instance.confirmedNormalizedTarget) {
    occupied.add(instance.confirmedNormalizedTarget);
  }
  return [...occupied];
}

export function evaluateFreeze(input: {
  readonly catalogAppType: string | null | undefined;
  readonly catalogCasdoorAppKey: string | null | undefined;
  readonly catalogMissing: boolean;
  readonly confirmed: WeKnoraConfirmedIdentity | null;
  readonly candidate: WeKnoraCandidateIdentity;
  readonly identityNeedsConfirmation: boolean;
  readonly persistedWriteFrozen: boolean;
  readonly persistedFreezeReason: string | null;
}): WeKnoraFreezeEvaluation {
  if (input.catalogMissing) {
    return frozen('missing', 'CATALOG_MISSING', true);
  }
  if (input.catalogAppType !== 'weknora') {
    return frozen('typeDrifted', 'APP_TYPE_DRIFT', true);
  }
  if (input.identityNeedsConfirmation || !input.confirmed) {
    return frozen(
      catalogStateFromCandidate(input),
      input.persistedFreezeReason ?? 'IDENTITY_CONFIRMATION_REQUIRED',
      true,
    );
  }
  if (input.confirmed.appType !== 'weknora') {
    return frozen('typeDrifted', 'APP_TYPE_DRIFT', true);
  }
  if (
    (input.catalogCasdoorAppKey ?? null) !==
    (input.confirmed.casdoorAppKey ?? null)
  ) {
    return frozen('mappingDrifted', 'CASDOOR_MAPPING_DRIFT', true);
  }
  if (input.candidate.normalizedTarget !== input.confirmed.normalizedTarget) {
    return frozen(
      catalogStateFromCandidate(input),
      'DEPLOYMENT_IDENTITY_DRIFT',
      true,
    );
  }
  if (input.candidate.fingerprint !== input.confirmed.fingerprint) {
    return frozen(
      catalogStateFromCandidate(input),
      'DEPLOYMENT_IDENTITY_DRIFT',
      true,
    );
  }
  if (input.persistedWriteFrozen) {
    return {
      writeFrozen: true,
      freezeReason: input.persistedFreezeReason,
      catalogState: catalogStateFromCandidate(input),
      identityNeedsConfirmation: false,
    };
  }
  return {
    writeFrozen: false,
    freezeReason: null,
    catalogState: 'current',
    identityNeedsConfirmation: false,
  };
}

export function toIdentityView(
  identity:
    WeKnoraConfirmedIdentity | WeKnoraCandidateIdentity | null | undefined,
): WeKnoraIdentityView | null {
  if (!identity) return null;
  const confirmed = 'confirmationMethod' in identity ? identity : undefined;
  return {
    fingerprint: identity.fingerprint,
    appType: identity.appType,
    casdoorAppKey: identity.casdoorAppKey,
    deploymentKey: identity.deploymentKey,
    normalizedTarget: identity.normalizedTarget,
    confirmationMethod: confirmed?.confirmationMethod ?? null,
    confirmedAt: confirmed?.confirmedAt ?? null,
    confirmationReason: confirmed?.reason ?? null,
    evidenceSummary: confirmed?.evidenceSummary ?? null,
  };
}

export function parseConfirmedIdentity(
  value: unknown,
): WeKnoraConfirmedIdentity | null {
  const record =
    value && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : undefined;
  if (!record) return null;
  if (
    typeof record.fingerprint !== 'string' ||
    typeof record.normalizedTarget !== 'string' ||
    typeof record.deploymentKey !== 'string' ||
    typeof record.appType !== 'string'
  ) {
    return null;
  }
  return {
    appType: record.appType,
    casdoorAppKey:
      typeof record.casdoorAppKey === 'string' ? record.casdoorAppKey : null,
    deploymentKey: record.deploymentKey,
    normalizedTarget: record.normalizedTarget,
    fingerprint: record.fingerprint,
    confirmationMethod:
      record.confirmationMethod === 'administratorSameDeployment'
        ? 'administratorSameDeployment'
        : 'administratorRegistration',
    confirmedAt:
      typeof record.confirmedAt === 'string'
        ? record.confirmedAt
        : new Date(0).toISOString(),
    confirmedBy:
      typeof record.confirmedBy === 'string' ? record.confirmedBy : null,
    reason: typeof record.reason === 'string' ? record.reason : null,
    evidenceSummary:
      typeof record.evidenceSummary === 'string'
        ? record.evidenceSummary
        : null,
    platformApiKeyRef:
      typeof record.platformApiKeyRef === 'string'
        ? record.platformApiKeyRef
        : null,
    systemAdminCredentialRef:
      typeof record.systemAdminCredentialRef === 'string'
        ? record.systemAdminCredentialRef
        : null,
    tenantOperatorCredentialRefs: stringArray(
      record.tenantOperatorCredentialRefs,
    ),
    sourceTenantKeyRefs: stringArray(record.sourceTenantKeyRefs),
    probeTenantId:
      typeof record.probeTenantId === 'string' ? record.probeTenantId : null,
  };
}

function catalogStateFromCandidate(input: {
  readonly catalogAppType: string | null | undefined;
  readonly catalogCasdoorAppKey: string | null | undefined;
  readonly confirmed: WeKnoraConfirmedIdentity | null;
}): WeKnoraCatalogState {
  if (input.catalogAppType !== 'weknora') return 'typeDrifted';
  if (
    input.confirmed &&
    (input.catalogCasdoorAppKey ?? null) !==
      (input.confirmed.casdoorAppKey ?? null)
  ) {
    return 'mappingDrifted';
  }
  return 'current';
}

function frozen(
  catalogState: WeKnoraCatalogState,
  freezeReason: string,
  identityNeedsConfirmation: boolean,
): WeKnoraFreezeEvaluation {
  return {
    writeFrozen: true,
    freezeReason,
    catalogState,
    identityNeedsConfirmation,
  };
}

function stringArray(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((entry): entry is string => typeof entry === 'string')
    : [];
}

function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((entry) => canonicalJson(entry)).join(',')}]`;
  }
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record).sort();
  return `{${keys
    .map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`)
    .join(',')}}`;
}
