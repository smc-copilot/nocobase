import { randomUUID } from 'node:crypto';

import {
  WEKNORA_API_PLATFORM_KEY_ENV,
  WEKNORA_EXPECTED_VERSION,
} from '../../config.js';
import type { EnterpriseAppPortalConfig } from '../../config.js';
import { portalError } from '../../errors.js';
import type { AccessAuditLog } from '../access-audit.js';
import type { ApplicationCatalogService } from '../application-catalog.js';
import type { PortalApplicationRecord } from '../application-catalog.js';
import type { DnsLookup } from '../url-guard.js';
import {
  availableCredentialRefs,
  assertApprovedPlatformKeyRef,
  assertApprovedSourceTenantKeyRefs,
  assertApprovedSystemAdminRef,
  assertApprovedTenantOperatorRefs,
  secretValuesOf,
  tryResolvePlatformKey,
  tryResolveSystemAdmin,
  tryResolveTenantOperator,
  type WeKnoraAvailableCredentialRefs,
} from './credentials.js';
import {
  runCapabilityChecks,
  snapshotStatuses,
  type WeKnoraCapabilityCheckItem,
  type WeKnoraCapabilityReport,
  type PrincipalAvailability,
} from './capability-checks.js';
import {
  WeKnoraManagementClient,
  type WeKnoraOutboundGate,
  type WeKnoraOutboundRequest,
} from './http-client.js';
import {
  WeKnoraInstanceStore,
  type WeKnoraCapabilityCheckRecord,
  type WeKnoraInstanceInsert,
  type WeKnoraInstanceRecord,
} from './instance-store.js';
import {
  CAPABILITY_TTL_MS,
  credentialMaterialMark,
  evaluateFreeze,
  identityFingerprint,
  parseConfirmedIdentity,
  policyFingerprint,
  toIdentityView,
  type WeKnoraCandidateIdentity,
  type WeKnoraCatalogState,
  type WeKnoraConfirmedIdentity,
  type WeKnoraIdentityView,
} from './identity.js';
import { WEKNORA_CAPABILITY_SCHEMA_VERSION } from './native-contracts.js';
import { normalizeProbeTenantId } from './probe-tenant.js';
import { assertNoSecrets, redactUnknown } from './redact.js';
import {
  resolveWeKnoraRuntime,
  weknoraGuardOptionsFrom,
  type ResolvedWeKnoraRuntime,
} from './runtime-config.js';
import {
  assertWeKnoraApiBaseUrl,
  formatWeKnoraApiBaseUrl,
  parseWeKnoraManagementUrl,
  type WeKnoraUrlGuardOptions,
} from './url-guard.js';
import { WeKnoraWriteGuard, type WeKnoraWriteLease } from './write-guard.js';

export interface WeKnoraInstanceConfigInput {
  readonly deploymentKey?: string;
  readonly apiBaseUrl?: string;
  readonly expectedVersion?: string | null;
  readonly managementEnabled?: boolean;
  readonly platformApiKeyRef?: string | null;
  readonly systemAdminCredentialRef?: string | null;
  readonly tenantOperatorCredentialRefs?: readonly string[];
  readonly sourceTenantKeyRefs?: readonly string[];
  readonly accountControlMode?: 'observe' | 'managedExclusive';
  readonly probeTenantId?: string | null;
  readonly revision?: number;
  readonly confirmSameDeployment?: boolean;
}

export interface WeKnoraConfirmIdentityInput {
  readonly revision: number;
  readonly expectedIdentityFingerprint: string;
  readonly candidateIdentityFingerprint: string;
  readonly reason: string;
  readonly evidenceSummary: string;
}

export interface WeKnoraDisableManagementInput {
  readonly revision: number;
  readonly reason?: string;
}

export interface WeKnoraApplicationView {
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
  readonly catalogState: WeKnoraCatalogState;
  readonly deploymentKey: string | null;
  readonly expectedVersion: string | null;
  readonly lastCheckedAt: string | null;
}

export interface WeKnoraInstanceConfigView {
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
  readonly catalogState: WeKnoraCatalogState;
  readonly catalogAppType: string | null;
  readonly casdoorAppKey: string | null;
  readonly confirmedIdentity: WeKnoraIdentityView | null;
  readonly candidateIdentity: WeKnoraIdentityView | null;
  readonly availableCredentialRefs: WeKnoraAvailableCredentialRefs;
}

export type WeKnoraCurrentness =
  'current' | 'stale' | 'superseded' | 'historical' | 'absent' | 'error';

export interface WeKnoraCapabilitiesView {
  readonly checkId: string | null;
  readonly schemaVersion: number | null;
  readonly instanceId: string | null;
  readonly appCode: string;
  readonly configRevision: number | null;
  readonly currentConfigRevision: number | null;
  readonly checkedAt: string | null;
  readonly startedAt: string | null;
  readonly finishedAt: string | null;
  readonly currentness: WeKnoraCurrentness;
  readonly stale: boolean;
  readonly staleReasons: readonly string[];
  readonly unknownTreatedAsNotPassed: true;
  readonly expectedVersion: string | null;
  readonly probeTenantId: string | null;
  readonly identityFingerprint: string | null;
  readonly targetFingerprint: string | null;
  readonly policyFingerprint: string | null;
  readonly checks: readonly WeKnoraCapabilityCheckItem[];
  readonly evidence: Readonly<Record<string, unknown>>;
}

export class WeKnoraInstanceService {
  private readonly writes: WeKnoraWriteGuard;

  public constructor(
    private readonly catalog: ApplicationCatalogService,
    private readonly store: WeKnoraInstanceStore,
    private readonly audit: AccessAuditLog,
    private readonly config: () => EnterpriseAppPortalConfig,
    private readonly env: () => Readonly<Record<string, string | undefined>>,
    private readonly lookup: DnsLookup | undefined,
    private readonly fetchImpl: typeof fetch,
  ) {
    this.writes = new WeKnoraWriteGuard(
      () => this.runtime().maxWriteTasksPerInstance,
    );
  }

  public runtime(): ResolvedWeKnoraRuntime {
    return resolveWeKnoraRuntime(this.config());
  }

  public async listApplications(): Promise<readonly WeKnoraApplicationView[]> {
    const catalog = await this.catalog.list();
    const instances = await this.store.list();
    const byCode = new Map(instances.map((row) => [row.appCode, row]));
    const views: WeKnoraApplicationView[] = [];
    const seen = new Set<string>();
    for (const app of catalog) {
      const instance = byCode.get(app.appCode);
      if (app.appType !== 'weknora' && !instance) continue;
      seen.add(app.appCode);
      views.push(await this.toApplicationView(app, instance));
    }
    for (const instance of instances) {
      if (seen.has(instance.appCode)) continue;
      views.push(await this.toApplicationView(undefined, instance));
    }
    return views;
  }

  public async getInstanceConfig(
    appCode: string,
  ): Promise<WeKnoraInstanceConfigView> {
    const app = await this.catalog.getByCode(appCode);
    const instance = await this.store.getByAppCode(appCode);
    if (!app && !instance) {
      throw portalError('NOT_FOUND', 'APP_NOT_FOUND', 'Unknown application.');
    }
    return this.toConfigView(app, instance);
  }

  public async saveInstanceConfig(
    appCode: string,
    input: WeKnoraInstanceConfigInput,
    actorUserId: string,
  ): Promise<WeKnoraInstanceConfigView> {
    if (input.confirmSameDeployment === true) {
      throw portalError(
        'INVALID_ARGUMENT',
        'WEKNORA_CONFIRM_IDENTITY_REQUIRED',
        'Ordinary save cannot confirm identity drift. Use POST /weknora/instances/{instanceId}/confirmIdentity.',
      );
    }
    const current = await this.store.getByAppCode(appCode);
    const app = await this.catalog.getByCode(appCode);
    if (!current) {
      if (!app || app.appType !== 'weknora') {
        throw portalError(
          'FAILED_PRECONDITION',
          'APP_TYPE_NOT_SUPPORTED',
          'WeKnora resource management only adopts catalog records with appType=weknora.',
        );
      }
      const payload = await this.buildCreatePayload(app, input);
      const saved = await this.store.insert(payload);
      await this.audit.record({
        actorUserId,
        appCode,
        action: 'weknora.instance.configure',
        result: 'success',
        metadata: redactUnknown({
          instanceId: saved.id,
          revision: saved.revision,
          deploymentKey: saved.deploymentKey,
          managementEnabled: saved.managementEnabled,
        }) as Record<string, unknown>,
      });
      return this.toConfigView(app, saved);
    }
    const payload = await this.buildUpdatePayload(app, current, input);
    const saved = await this.store.update(
      appCode,
      requireRevision(input.revision),
      payload,
    );
    await this.audit.record({
      actorUserId,
      appCode,
      action: 'weknora.instance.configure',
      result: 'success',
      metadata: redactUnknown({
        instanceId: saved.id,
        revision: saved.revision,
        deploymentKey: saved.deploymentKey,
        managementEnabled: saved.managementEnabled,
        writeFrozen: saved.writeFrozen,
        freezeReason: saved.freezeReason,
      }) as Record<string, unknown>,
    });
    return this.toConfigView(app, saved);
  }

  public async confirmIdentity(
    instanceId: string,
    input: WeKnoraConfirmIdentityInput,
    actorUserId: string,
  ): Promise<WeKnoraInstanceConfigView> {
    const current = await this.requireInstanceById(instanceId);
    const app = await this.catalog.getByCode(current.appCode);
    if (!app || app.appType !== 'weknora') {
      throw portalError(
        'FAILED_PRECONDITION',
        'APP_TYPE_NOT_SUPPORTED',
        'Identity confirmation requires a current WeKnora catalog record.',
      );
    }
    if (current.revision !== input.revision) {
      throw staleIdentityError();
    }
    const candidate = this.candidateOf(app, current);
    const confirmed = current.confirmedIdentity;
    if (
      candidate.fingerprint !== input.candidateIdentityFingerprint ||
      (confirmed?.fingerprint ?? '') !== input.expectedIdentityFingerprint
    ) {
      throw staleIdentityError();
    }
    if (current.deploymentKey !== candidate.deploymentKey) {
      throw portalError(
        'FAILED_PRECONDITION',
        'WEKNORA_DEPLOYMENT_KEY_IMMUTABLE',
        'An adopted deployment key cannot be inherited in place. Adopt a separate catalog instance.',
      );
    }
    const now = new Date().toISOString();
    const nextConfirmed: WeKnoraConfirmedIdentity = {
      ...candidate,
      appType: 'weknora',
      confirmationMethod: 'administratorSameDeployment',
      confirmedAt: now,
      confirmedBy: actorUserId,
      reason: input.reason,
      evidenceSummary: input.evidenceSummary,
    };
    const saved = await this.store.update(current.appCode, current.revision, {
      ...recordToInsert(current),
      catalogAppTypeSnapshot: app.appType,
      casdoorAppKeySnapshot: app.casdoorAppKey,
      confirmedIdentity: nextConfirmed,
      confirmedNormalizedTarget: candidate.normalizedTarget,
      identityNeedsConfirmation: false,
      writeFrozen: false,
      freezeReason: null,
    });
    await this.audit.record({
      actorUserId,
      appCode: current.appCode,
      action: 'weknora.instance.confirmIdentity',
      result: 'success',
      metadata: redactUnknown({
        instanceId,
        from: confirmed?.fingerprint,
        to: nextConfirmed.fingerprint,
        reason: input.reason,
        evidenceSummary: input.evidenceSummary,
        confirmationMethod: 'administratorSameDeployment',
        revision: saved.revision,
      }) as Record<string, unknown>,
    });
    return this.toConfigView(app, saved);
  }

  public async disableManagement(
    instanceId: string,
    input: WeKnoraDisableManagementInput,
    actorUserId: string,
  ): Promise<{
    readonly changed: boolean;
    readonly revision: number;
    readonly managementEnabled: false;
    readonly writeFrozen: boolean;
    readonly freezeReason: string | null;
  }> {
    const current = await this.requireInstanceById(instanceId);
    if (current.revision !== input.revision) {
      throw portalError(
        'ABORTED',
        'STALE_PREVIEW',
        'The WeKnora instance configuration was updated by another request. Reload and save again.',
      );
    }
    if (!current.managementEnabled) {
      return {
        changed: false,
        revision: current.revision,
        managementEnabled: false,
        writeFrozen: current.writeFrozen,
        freezeReason: current.freezeReason,
      };
    }
    const saved = await this.store.update(current.appCode, current.revision, {
      ...recordToInsert(current),
      managementEnabled: false,
    });
    await this.audit.record({
      actorUserId,
      appCode: current.appCode,
      action: 'weknora.instance.disableManagement',
      result: 'success',
      metadata: redactUnknown({
        instanceId,
        revision: saved.revision,
        reason: input.reason ?? null,
      }) as Record<string, unknown>,
    });
    return {
      changed: true,
      revision: saved.revision,
      managementEnabled: false,
      writeFrozen: saved.writeFrozen,
      freezeReason: saved.freezeReason,
    };
  }

  public async testConnection(
    appCode: string,
    revision?: number,
  ): Promise<WeKnoraCapabilityReport> {
    const instance = await this.store.getByAppCode(appCode);
    if (!instance) {
      throw portalError(
        'FAILED_PRECONDITION',
        'WEKNORA_INSTANCE_NOT_CONFIGURED',
        'Adopt this WeKnora catalog application before testing the connection.',
      );
    }
    if (revision !== undefined && revision !== instance.revision) {
      throw portalError(
        'ABORTED',
        'STALE_PREVIEW',
        'The WeKnora instance configuration changed. Reload the saved revision before checking.',
      );
    }
    const checkId = randomUUID();
    const startedAt = new Date();
    const app = await this.catalog.getByCode(instance.appCode);
    const candidate = this.candidateOf(app, instance);
    const principalRefs = {
      platformApiKeyRef: instance.platformApiKeyRef,
      systemAdminCredentialRef: instance.systemAdminCredentialRef,
      tenantOperatorCredentialRefs: instance.tenantOperatorCredentialRefs,
    };
    await this.store.insertCapabilityCheck({
      id: checkId,
      instanceId: instance.id,
      schemaVersion: WEKNORA_CAPABILITY_SCHEMA_VERSION,
      configRevision: instance.revision,
      startedAt,
      finishedAt: startedAt,
      probeTenantId: instance.probeTenantId,
      expectedVersion: instance.expectedVersion,
      identityFingerprint:
        instance.confirmedIdentity?.fingerprint ?? candidate.fingerprint,
      targetFingerprint: candidate.normalizedTarget,
      policyFingerprint: policyFingerprint(this.runtime()),
      credentialMaterialMark: this.materialMark(instance),
      principalRefs,
      checkPayload: [],
      sanitizedEvidence: {},
      networkStatus: 'unknown',
      versionStatus: 'unknown',
      platformCredentialStatus: 'unknown',
      userManagementStatus: 'unknown',
      spaceOperationsStatus: 'unknown',
      rbacEnforcementStatus: 'unknown',
      modelsAgentsStatus: 'unknown',
      sharingStatus: 'unknown',
    });
    const report = await this.runChecks(instance, checkId, startedAt);
    const statuses = snapshotStatuses(report);
    await this.store.updateCapabilityCheck(checkId, {
      finishedAt: new Date(report.finishedAt),
      checkPayload: report.checks,
      sanitizedEvidence: report.evidence,
      ...statuses,
    });
    this.assertNoSecretLeak(report, instance);
    return report;
  }

  public async getCapabilities(
    appCode: string,
    checkId?: string,
  ): Promise<WeKnoraCapabilitiesView> {
    const instance = await this.store.getByAppCode(appCode);
    if (!instance) {
      return absentCapabilities(appCode);
    }
    const app = await this.catalog.getByCode(appCode);
    const records = await this.store.listCapabilityChecks(instance.id);
    if (checkId) {
      const record = await this.store.getCapabilityCheck(checkId);
      if (!record || record.instanceId !== instance.id) {
        throw portalError(
          'NOT_FOUND',
          'WEKNORA_CHECK_NOT_FOUND',
          'The capability check was not found for this instance.',
        );
      }
      return this.capabilitiesFromRecord(
        app,
        instance,
        record,
        checkId,
        records,
      );
    }
    if (records.length === 0) {
      return {
        ...absentCapabilities(appCode),
        instanceId: instance.id,
        currentConfigRevision: instance.revision,
      };
    }
    const current = this.selectCurrentRecord(app, instance, records);
    return this.capabilitiesFromRecord(
      app,
      instance,
      current ?? records[0],
      current ? current.id : records[0].id,
      records,
      current ? undefined : 'configChanged',
    );
  }

  public assertRemoteWriteAllowed(
    instance: WeKnoraInstanceRecord,
    app?: PortalApplicationRecord,
  ): void {
    const frozen = this.freezeOf(app, instance);
    this.writes.assertRemoteWriteAllowed({
      ...instance,
      writeFrozen: frozen.writeFrozen,
      freezeReason: frozen.freezeReason,
    });
  }

  public async assertRemoteWriteAllowedFor(appCode: string): Promise<void> {
    const app = await this.catalog.getByCode(appCode);
    const instance = await this.requireInstance(appCode);
    this.assertRemoteWriteAllowed(instance, app);
  }

  public beginRemoteWrite(instance: WeKnoraInstanceRecord): WeKnoraWriteLease {
    return this.writes.beginRemoteWrite(instance);
  }

  public async getInstanceById(
    instanceId: string,
  ): Promise<WeKnoraInstanceRecord | undefined> {
    return this.store.getById(instanceId);
  }

  public assertInstanceWriteAllowed(instance: WeKnoraInstanceRecord): void {
    this.writes.assertRemoteWriteAllowed(instance);
  }

  public async requireInstance(
    appCode: string,
  ): Promise<WeKnoraInstanceRecord> {
    const instance = await this.store.getByAppCode(appCode);
    if (!instance) {
      throw portalError(
        'NOT_FOUND',
        'WEKNORA_INSTANCE_NOT_FOUND',
        'This WeKnora application has no management instance.',
      );
    }
    return instance;
  }

  private async requireInstanceById(
    instanceId: string,
  ): Promise<WeKnoraInstanceRecord> {
    const instance = await this.store.getById(instanceId);
    if (!instance) {
      throw portalError(
        'NOT_FOUND',
        'WEKNORA_INSTANCE_NOT_FOUND',
        'This WeKnora application has no management instance.',
      );
    }
    return instance;
  }

  private async buildCreatePayload(
    app: PortalApplicationRecord,
    input: WeKnoraInstanceConfigInput,
  ): Promise<WeKnoraInstanceInsert> {
    const deploymentKey = input.deploymentKey?.trim();
    const apiBaseUrlRaw = input.apiBaseUrl?.trim();
    if (!deploymentKey || deploymentKey.length > 128) {
      throw portalError(
        'INVALID_ARGUMENT',
        'INVALID_DEPLOYMENT_KEY',
        'deploymentKey is required and must be at most 128 characters.',
      );
    }
    if (!apiBaseUrlRaw) {
      throw portalError(
        'INVALID_ARGUMENT',
        'WEKNORA_API_URL_NOT_ALLOWED',
        'apiBaseUrl is required when adopting a WeKnora instance.',
      );
    }
    if (typeof input.managementEnabled !== 'boolean') {
      throw portalError(
        'INVALID_ARGUMENT',
        'INVALID_INPUT',
        'managementEnabled is required when adopting a WeKnora instance.',
      );
    }
    if (input.revision !== undefined) {
      throw portalError(
        'INVALID_ARGUMENT',
        'STALE_PREVIEW',
        'revision is not used when adopting a WeKnora instance.',
      );
    }
    const runtime = this.runtime();
    const url = await assertWeKnoraApiBaseUrl(
      apiBaseUrlRaw,
      runtime.apiHostAllowlist,
      this.guardOptions(),
    );
    const apiBaseUrl = formatWeKnoraApiBaseUrl(url);
    const probeTenantId = hasOwn(input, 'probeTenantId')
      ? normalizeProbeTenantId(input.probeTenantId)
      : null;
    const refs = this.approvedRefs(runtime, input, {
      platformApiKeyRef: null,
      systemAdminCredentialRef: null,
      tenantOperatorCredentialRefs: [],
      sourceTenantKeyRefs: [],
    });
    const candidate = this.candidateFromParts({
      app,
      deploymentKey,
      apiBaseUrl,
      ...refs,
      probeTenantId,
    });
    const confirmed: WeKnoraConfirmedIdentity = {
      ...candidate,
      appType: 'weknora',
      confirmationMethod: 'administratorRegistration',
      confirmedAt: new Date().toISOString(),
      confirmedBy: null,
      reason: 'Administrator registered this WeKnora instance.',
      evidenceSummary: 'Initial catalog adoption.',
    };
    return {
      appCode: app.appCode,
      deploymentKey,
      apiBaseUrl,
      expectedVersion:
        input.expectedVersion?.trim() || WEKNORA_EXPECTED_VERSION,
      managementEnabled: input.managementEnabled === true,
      ...refs,
      accountControlMode: input.accountControlMode ?? 'observe',
      probeTenantId,
      catalogAppTypeSnapshot: app.appType,
      casdoorAppKeySnapshot: app.casdoorAppKey,
      confirmedIdentity: confirmed,
      confirmedNormalizedTarget: apiBaseUrl,
      identityNeedsConfirmation: false,
      writeFrozen: false,
      freezeReason: null,
    };
  }

  private async buildUpdatePayload(
    app: PortalApplicationRecord | undefined,
    current: WeKnoraInstanceRecord,
    input: WeKnoraInstanceConfigInput,
  ): Promise<WeKnoraInstanceInsert> {
    if (hasOwn(input, 'deploymentKey')) {
      const nextKey = input.deploymentKey?.trim() ?? '';
      if (nextKey !== current.deploymentKey) {
        throw portalError(
          'INVALID_ARGUMENT',
          'WEKNORA_DEPLOYMENT_KEY_IMMUTABLE',
          'An adopted WeKnora deployment key cannot be changed. Adopt a separate instance instead.',
        );
      }
    }
    const runtime = this.runtime();
    let apiBaseUrl = current.apiBaseUrl;
    if (hasOwn(input, 'apiBaseUrl')) {
      const raw = input.apiBaseUrl?.trim() ?? '';
      const url = await assertWeKnoraApiBaseUrl(
        raw,
        runtime.apiHostAllowlist,
        this.guardOptions(),
      );
      apiBaseUrl = formatWeKnoraApiBaseUrl(url);
    }
    const refs = this.approvedRefs(runtime, input, current);
    const probeTenantId = hasOwn(input, 'probeTenantId')
      ? normalizeProbeTenantId(input.probeTenantId)
      : current.probeTenantId;
    const expectedVersion = hasOwn(input, 'expectedVersion')
      ? input.expectedVersion?.trim() || WEKNORA_EXPECTED_VERSION
      : current.expectedVersion;
    const managementEnabled = hasOwn(input, 'managementEnabled')
      ? input.managementEnabled === true
      : current.managementEnabled;
    const accountControlMode = hasOwn(input, 'accountControlMode')
      ? (input.accountControlMode ?? 'observe')
      : current.accountControlMode;
    const candidate = this.candidateFromParts({
      app,
      deploymentKey: current.deploymentKey,
      apiBaseUrl,
      ...refs,
      probeTenantId,
    });
    const freeze = evaluateFreeze({
      catalogMissing: !app,
      catalogAppType: app?.appType,
      catalogCasdoorAppKey: app?.casdoorAppKey,
      confirmed: current.confirmedIdentity,
      candidate,
      identityNeedsConfirmation: current.identityNeedsConfirmation,
      persistedWriteFrozen: current.writeFrozen,
      persistedFreezeReason: current.freezeReason,
    });
    return {
      appCode: current.appCode,
      deploymentKey: current.deploymentKey,
      apiBaseUrl,
      expectedVersion,
      managementEnabled,
      ...refs,
      accountControlMode,
      probeTenantId,
      catalogAppTypeSnapshot: current.catalogAppTypeSnapshot,
      casdoorAppKeySnapshot: current.casdoorAppKeySnapshot,
      confirmedIdentity: current.confirmedIdentity,
      confirmedNormalizedTarget: current.confirmedNormalizedTarget,
      identityNeedsConfirmation: freeze.identityNeedsConfirmation,
      writeFrozen: freeze.writeFrozen,
      freezeReason: freeze.freezeReason,
    };
  }

  private approvedRefs(
    runtime: ResolvedWeKnoraRuntime,
    input: WeKnoraInstanceConfigInput,
    current: {
      readonly platformApiKeyRef: string | null;
      readonly systemAdminCredentialRef: string | null;
      readonly tenantOperatorCredentialRefs: readonly string[];
      readonly sourceTenantKeyRefs: readonly string[];
    },
  ) {
    if (input.tenantOperatorCredentialRefs === null) {
      throw portalError(
        'INVALID_ARGUMENT',
        'INVALID_INPUT',
        'tenantOperatorCredentialRefs null is ambiguous. Omit the field to keep it or send [] to clear it.',
      );
    }
    if (input.sourceTenantKeyRefs === null) {
      throw portalError(
        'INVALID_ARGUMENT',
        'INVALID_INPUT',
        'sourceTenantKeyRefs null is ambiguous. Omit the field to keep it or send [] to clear it.',
      );
    }
    return {
      platformApiKeyRef: hasOwn(input, 'platformApiKeyRef')
        ? assertApprovedPlatformKeyRef(runtime, input.platformApiKeyRef)
        : current.platformApiKeyRef,
      systemAdminCredentialRef: hasOwn(input, 'systemAdminCredentialRef')
        ? assertApprovedSystemAdminRef(runtime, input.systemAdminCredentialRef)
        : current.systemAdminCredentialRef,
      tenantOperatorCredentialRefs: hasOwn(
        input,
        'tenantOperatorCredentialRefs',
      )
        ? assertApprovedTenantOperatorRefs(
            runtime,
            input.tenantOperatorCredentialRefs,
          )
        : current.tenantOperatorCredentialRefs,
      sourceTenantKeyRefs: hasOwn(input, 'sourceTenantKeyRefs')
        ? assertApprovedSourceTenantKeyRefs(runtime, input.sourceTenantKeyRefs)
        : current.sourceTenantKeyRefs,
    };
  }

  private async runChecks(
    instance: WeKnoraInstanceRecord,
    checkId: string,
    startedAt: Date,
  ): Promise<WeKnoraCapabilityReport> {
    const runtime = this.runtime();
    const env = this.env();
    const timeout = runtime.remoteTimeoutMs;
    const fetchImpl = this.fetchImpl;
    const app = await this.catalog.getByCode(instance.appCode);
    const freeze = this.freezeOf(app, instance);
    const allowCredentialedRequests = !freeze.writeFrozen;
    const gate: WeKnoraOutboundGate = {
      beforeRequest: async (request) =>
        this.assertOutbound(instance, request, allowCredentialedRequests),
    };
    const clientOptions = { gate };
    const anonymous = new WeKnoraManagementClient(
      instance.apiBaseUrl,
      { kind: 'platformKey', ref: 'anonymous', token: '' },
      fetchImpl,
      timeout,
      clientOptions,
    );
    const platform = resolveAvailability(WEKNORA_API_PLATFORM_KEY_ENV, () =>
      tryResolvePlatformKey(env),
    );
    const systemAdmin = resolveAvailability(
      instance.systemAdminCredentialRef,
      (ref) => tryResolveSystemAdmin(runtime, env, ref),
    );
    const operatorRef = instance.tenantOperatorCredentialRefs[0];
    const tenantOperator = resolveAvailability(operatorRef, (ref) =>
      tryResolveTenantOperator(runtime, env, ref),
    );
    const platformKey =
      platform.available && platform.principal
        ? new WeKnoraManagementClient(
            instance.apiBaseUrl,
            platform.principal,
            fetchImpl,
            timeout,
            clientOptions,
          )
        : undefined;
    const systemAdminClient =
      systemAdmin.available && systemAdmin.principal
        ? new WeKnoraManagementClient(
            instance.apiBaseUrl,
            systemAdmin.principal,
            fetchImpl,
            timeout,
            clientOptions,
          )
        : undefined;
    const tenantOperatorClient =
      tenantOperator.available && tenantOperator.principal
        ? new WeKnoraManagementClient(
            instance.apiBaseUrl,
            tenantOperator.principal,
            fetchImpl,
            timeout,
            clientOptions,
          )
        : undefined;
    const operatorSpaceIds =
      tenantOperator.principal &&
      tenantOperator.principal.kind === 'tenantOperator'
        ? tenantOperator.principal.spaceIds
        : [];
    const candidate = this.candidateOf(app, instance);
    const report = await runCapabilityChecks({
      checkId,
      instanceId: instance.id,
      appCode: instance.appCode,
      configRevision: instance.revision,
      expectedVersion: instance.expectedVersion || WEKNORA_EXPECTED_VERSION,
      probeTenantId: instance.probeTenantId,
      identityFingerprint:
        instance.confirmedIdentity?.fingerprint ?? candidate.fingerprint,
      targetFingerprint: candidate.normalizedTarget,
      policyFingerprint: policyFingerprint(runtime),
      operatorSpaceIds,
      allowCredentialedRequests,
      platform: toPrincipalAvailability(platform),
      systemAdmin: toPrincipalAvailability(systemAdmin),
      tenantOperator: toPrincipalAvailability(tenantOperator),
      clients: {
        anonymous,
        platformKey,
        systemAdmin: systemAdminClient,
        tenantOperator: tenantOperatorClient,
      },
    });
    return { ...report, startedAt: startedAt.toISOString() };
  }

  private async assertOutbound(
    pinned: WeKnoraInstanceRecord,
    request: WeKnoraOutboundRequest,
    allowCredentialed: boolean,
  ): Promise<void> {
    const current = await this.store.getById(pinned.id);
    if (!current) {
      throw portalError(
        'FAILED_PRECONDITION',
        'WEKNORA_INSTANCE_NOT_FOUND',
        'The WeKnora instance was removed during the check.',
      );
    }
    if (current.revision !== pinned.revision) {
      throw portalError(
        'FAILED_PRECONDITION',
        'WEKNORA_CHECK_CONTEXT_SUPERSEDED',
        'The instance configuration changed during the check. Remaining requests were stopped.',
      );
    }
    const runtime = this.runtime();
    await assertWeKnoraApiBaseUrl(
      current.apiBaseUrl,
      runtime.apiHostAllowlist,
      this.guardOptions(),
    );
    const expected = parseWeKnoraManagementUrl(current.apiBaseUrl);
    if (request.url.host !== expected.host) {
      throw portalError(
        'PERMISSION_DENIED',
        'WEKNORA_API_URL_NOT_ALLOWED',
        'WeKnora requests cannot leave the approved management host.',
      );
    }
    if (!request.sendsCredentials) return;
    if (!allowCredentialed || current.writeFrozen) {
      throw portalError(
        'FAILED_PRECONDITION',
        'WEKNORA_IDENTITY_UNCONFIRMED',
        'Stored credentials are not sent to an unconfirmed WeKnora target.',
      );
    }
    if (request.credentialRef && request.credentialRef !== 'anonymous') {
      if (request.principalKind === 'platformKey') {
        // Stored platformApiKeyRef is a settings dropdown name only; it
        // does not choose which env supplies the platform key.
        if (request.credentialRef !== WEKNORA_API_PLATFORM_KEY_ENV) {
          throw portalError(
            'FAILED_PRECONDITION',
            'WEKNORA_CREDENTIAL_REF_NOT_ALLOWED',
            'The platform API key is read only from WEKNORA_API_PLATFORM_KEY.',
          );
        }
      } else {
        const refs = [
          current.systemAdminCredentialRef,
          ...current.tenantOperatorCredentialRefs,
        ];
        if (!refs.includes(request.credentialRef)) {
          throw portalError(
            'FAILED_PRECONDITION',
            'WEKNORA_CREDENTIAL_REF_NOT_ALLOWED',
            'The credential reference is no longer approved for this instance.',
          );
        }
      }
    }
    if (request.tenantId && request.principalKind === 'tenantOperator') {
      const declared = runtime.tenantOperatorCredentialRefs.find(
        (entry) => entry.name === request.credentialRef,
      );
      const spaceIds = declared?.spaceIds ?? [];
      if (spaceIds.length > 0 && !spaceIds.includes(request.tenantId)) {
        throw portalError(
          'FAILED_PRECONDITION',
          'WEKNORA_TENANT_SCOPE_DENIED',
          'The request space is outside the approved operator reference.',
        );
      }
    }
  }

  private selectCurrentRecord(
    app: PortalApplicationRecord | undefined,
    instance: WeKnoraInstanceRecord,
    records: readonly WeKnoraCapabilityCheckRecord[],
  ): WeKnoraCapabilityCheckRecord | undefined {
    const matching = records.filter((record) =>
      this.recordMatchesCurrent(app, instance, record),
    );
    return matching[0];
  }

  private recordMatchesCurrent(
    app: PortalApplicationRecord | undefined,
    instance: WeKnoraInstanceRecord,
    record: WeKnoraCapabilityCheckRecord,
  ): boolean {
    if (record.schemaVersion == null || record.configRevision == null) {
      return false;
    }
    if (record.configRevision !== instance.revision) return false;
    const candidate = this.candidateOf(app, instance);
    if (
      record.identityFingerprint &&
      instance.confirmedIdentity &&
      record.identityFingerprint !== instance.confirmedIdentity.fingerprint
    ) {
      return false;
    }
    if (
      record.targetFingerprint &&
      record.targetFingerprint !== candidate.normalizedTarget
    ) {
      return false;
    }
    if (
      record.probeTenantId !== undefined &&
      (record.probeTenantId ?? null) !== (instance.probeTenantId ?? null)
    ) {
      return false;
    }
    if (
      record.policyFingerprint &&
      record.policyFingerprint !== policyFingerprint(this.runtime())
    ) {
      return false;
    }
    if (
      record.credentialMaterialMark &&
      record.credentialMaterialMark !== this.materialMark(instance)
    ) {
      return false;
    }
    return true;
  }

  private capabilitiesFromRecord(
    app: PortalApplicationRecord | undefined,
    instance: WeKnoraInstanceRecord,
    record: WeKnoraCapabilityCheckRecord,
    checkId: string,
    records: readonly WeKnoraCapabilityCheckRecord[],
    forcedReason?: string,
  ): WeKnoraCapabilitiesView {
    const { currentness, stale, staleReasons } = this.currentnessOf(
      app,
      instance,
      record,
      records,
      forcedReason,
    );
    return {
      checkId,
      schemaVersion: record.schemaVersion,
      instanceId: instance.id,
      appCode: instance.appCode,
      configRevision: record.configRevision,
      currentConfigRevision: instance.revision,
      checkedAt: record.checkedAt.toISOString(),
      startedAt: record.startedAt?.toISOString() ?? null,
      finishedAt: record.finishedAt?.toISOString() ?? null,
      currentness,
      stale,
      staleReasons,
      unknownTreatedAsNotPassed: true,
      expectedVersion: record.expectedVersion,
      probeTenantId: record.probeTenantId,
      identityFingerprint: record.identityFingerprint,
      targetFingerprint: record.targetFingerprint,
      policyFingerprint: record.policyFingerprint,
      checks: this.checksFromSnapshot(record),
      evidence: record.sanitizedEvidence,
    };
  }

  private currentnessOf(
    app: PortalApplicationRecord | undefined,
    instance: WeKnoraInstanceRecord,
    record: WeKnoraCapabilityCheckRecord,
    records: readonly WeKnoraCapabilityCheckRecord[],
    forcedReason?: string,
  ): {
    currentness: WeKnoraCurrentness;
    stale: boolean;
    staleReasons: string[];
  } {
    const reasons: string[] = [];
    if (forcedReason) reasons.push(forcedReason);
    if (record.schemaVersion == null || record.configRevision == null) {
      reasons.push('contextMissing');
      return { currentness: 'historical', stale: true, staleReasons: reasons };
    }
    if (record.configRevision !== instance.revision) {
      reasons.push('configChanged');
    }
    const freeze = this.freezeOf(app, instance);
    if (freeze.writeFrozen) reasons.push('identityOrPolicyChanged');
    if (
      record.policyFingerprint &&
      record.policyFingerprint !== policyFingerprint(this.runtime())
    ) {
      reasons.push('identityOrPolicyChanged');
    }
    if (
      record.credentialMaterialMark &&
      record.credentialMaterialMark !== this.materialMark(instance)
    ) {
      reasons.push('credentialMaterialChanged');
    }
    const age = Date.now() - (record.finishedAt ?? record.checkedAt).getTime();
    if (age > CAPABILITY_TTL_MS) reasons.push('ttlExpired');
    const matches = this.recordMatchesCurrent(app, instance, record);
    if (!matches && !reasons.includes('configChanged')) {
      reasons.push('configChanged');
    }
    const laterStarted = records.some((other) => {
      if (other.id === record.id) return false;
      if (!this.recordMatchesCurrent(app, instance, other)) return false;
      const otherStart = (other.startedAt ?? other.checkedAt).getTime();
      const thisStart = (record.startedAt ?? record.checkedAt).getTime();
      return otherStart > thisStart;
    });
    if (laterStarted) reasons.push('superseded');
    if (reasons.includes('contextMissing')) {
      return { currentness: 'historical', stale: true, staleReasons: reasons };
    }
    if (laterStarted && record.configRevision === instance.revision) {
      return {
        currentness: 'superseded',
        stale: true,
        staleReasons: reasons,
      };
    }
    if (
      matches &&
      !reasons.includes('ttlExpired') &&
      !reasons.includes('identityOrPolicyChanged') &&
      !reasons.includes('credentialMaterialChanged') &&
      !reasons.includes('configChanged')
    ) {
      return { currentness: 'current', stale: false, staleReasons: [] };
    }
    if (record.configRevision === instance.revision && !matches) {
      return {
        currentness: 'superseded',
        stale: true,
        staleReasons: reasons.length > 0 ? reasons : ['superseded'],
      };
    }
    return { currentness: 'stale', stale: true, staleReasons: reasons };
  }

  private checksFromSnapshot(
    latest: WeKnoraCapabilityCheckRecord,
  ): readonly WeKnoraCapabilityCheckItem[] {
    if (latest.checkPayload && latest.checkPayload.length > 0) {
      return latest.checkPayload;
    }
    return [
      snapshotItem('network', latest.networkStatus),
      snapshotItem('version', latest.versionStatus),
      snapshotItem('platformCredential', latest.platformCredentialStatus),
      snapshotItem('userManagement', latest.userManagementStatus),
      snapshotItem('spaceOperations', latest.spaceOperationsStatus),
      {
        ...snapshotItem('rbacEnforcement', latest.rbacEnforcementStatus),
        rbacEnforced: latest.rbacEnforcementStatus === 'failed' ? false : null,
      },
      snapshotItem('modelsAgents', latest.modelsAgentsStatus),
      snapshotItem('sharing', latest.sharingStatus),
    ];
  }

  private freezeOf(
    app: PortalApplicationRecord | undefined,
    instance: WeKnoraInstanceRecord,
  ) {
    return evaluateFreeze({
      catalogMissing: !app,
      catalogAppType: app?.appType ?? instance.catalogAppTypeSnapshot,
      catalogCasdoorAppKey:
        app?.casdoorAppKey ?? instance.casdoorAppKeySnapshot,
      confirmed: instance.confirmedIdentity,
      candidate: this.candidateOf(app, instance),
      identityNeedsConfirmation: instance.identityNeedsConfirmation,
      persistedWriteFrozen: instance.writeFrozen,
      persistedFreezeReason: instance.freezeReason,
    });
  }

  private candidateOf(
    app: PortalApplicationRecord | undefined,
    instance: WeKnoraInstanceRecord,
  ): WeKnoraCandidateIdentity {
    return this.candidateFromParts({
      app,
      deploymentKey: instance.deploymentKey,
      apiBaseUrl: instance.apiBaseUrl,
      platformApiKeyRef: instance.platformApiKeyRef,
      systemAdminCredentialRef: instance.systemAdminCredentialRef,
      tenantOperatorCredentialRefs: instance.tenantOperatorCredentialRefs,
      sourceTenantKeyRefs: instance.sourceTenantKeyRefs,
      probeTenantId: instance.probeTenantId,
    });
  }

  private candidateFromParts(parts: {
    readonly app: PortalApplicationRecord | undefined;
    readonly deploymentKey: string;
    readonly apiBaseUrl: string;
    readonly platformApiKeyRef: string | null;
    readonly systemAdminCredentialRef: string | null;
    readonly tenantOperatorCredentialRefs: readonly string[];
    readonly sourceTenantKeyRefs: readonly string[];
    readonly probeTenantId: string | null;
  }): WeKnoraCandidateIdentity {
    const runtime = this.runtime();
    const operatorSpaceIds = parts.tenantOperatorCredentialRefs.flatMap(
      (name) =>
        runtime.tenantOperatorCredentialRefs.find(
          (entry) => entry.name === name,
        )?.spaceIds ?? [],
    );
    const sourceSpaceIds = parts.sourceTenantKeyRefs.flatMap((name) => {
      const declared = runtime.sourceTenantKeyRefs.find(
        (entry) => entry.name === name,
      );
      return declared ? [declared.spaceId] : [];
    });
    const appType = parts.app?.appType ?? null;
    const casdoorAppKey = parts.app?.casdoorAppKey ?? null;
    const fingerprint = identityFingerprint({
      appType,
      casdoorAppKey,
      deploymentKey: parts.deploymentKey,
      normalizedTarget: parts.apiBaseUrl,
      platformApiKeyRef: parts.platformApiKeyRef,
      systemAdminCredentialRef: parts.systemAdminCredentialRef,
      tenantOperatorCredentialRefs: parts.tenantOperatorCredentialRefs,
      sourceTenantKeyRefs: parts.sourceTenantKeyRefs,
      probeTenantId: parts.probeTenantId,
      operatorSpaceIds,
      sourceSpaceIds,
    });
    return {
      appType,
      casdoorAppKey,
      deploymentKey: parts.deploymentKey,
      normalizedTarget: parts.apiBaseUrl,
      fingerprint,
      platformApiKeyRef: parts.platformApiKeyRef,
      systemAdminCredentialRef: parts.systemAdminCredentialRef,
      tenantOperatorCredentialRefs: parts.tenantOperatorCredentialRefs,
      sourceTenantKeyRefs: parts.sourceTenantKeyRefs,
      probeTenantId: parts.probeTenantId,
    };
  }

  private async toApplicationView(
    app: PortalApplicationRecord | undefined,
    instance: WeKnoraInstanceRecord | undefined,
  ): Promise<WeKnoraApplicationView> {
    const freeze = instance
      ? this.freezeOf(app, instance)
      : {
          writeFrozen: false,
          freezeReason: null,
          catalogState: 'unadopted' as const,
        };
    const latest = instance
      ? await this.store.latestCapabilityCheck(instance.id)
      : undefined;
    return {
      appCode: app?.appCode ?? instance?.appCode ?? '',
      instanceId: instance?.id ?? null,
      name: app?.name ?? instance?.appCode ?? '',
      appType: app?.appType ?? instance?.catalogAppTypeSnapshot ?? 'weknora',
      casdoorAppKey:
        app?.casdoorAppKey ?? instance?.casdoorAppKeySnapshot ?? null,
      enabled: app?.enabled ?? false,
      adopted: Boolean(instance),
      managementEnabled: instance?.managementEnabled ?? false,
      writeFrozen: freeze.writeFrozen,
      freezeReason: freeze.freezeReason,
      catalogState: freeze.catalogState,
      deploymentKey: instance?.deploymentKey ?? null,
      expectedVersion: instance?.expectedVersion ?? null,
      lastCheckedAt: latest?.checkedAt.toISOString() ?? null,
    };
  }

  private toConfigView(
    app: PortalApplicationRecord | undefined,
    instance: WeKnoraInstanceRecord | undefined,
  ): WeKnoraInstanceConfigView {
    const freeze = instance
      ? this.freezeOf(app, instance)
      : {
          writeFrozen: false,
          freezeReason: null,
          catalogState: 'unadopted' as const,
        };
    const candidate = instance ? this.candidateOf(app, instance) : null;
    return {
      appCode: app?.appCode ?? instance?.appCode ?? '',
      instanceId: instance?.id ?? null,
      deploymentKey: instance?.deploymentKey ?? null,
      apiBaseUrl: instance?.apiBaseUrl ?? null,
      expectedVersion: instance?.expectedVersion ?? WEKNORA_EXPECTED_VERSION,
      managementEnabled: instance?.managementEnabled ?? false,
      platformApiKeyRef: instance?.platformApiKeyRef ?? null,
      systemAdminCredentialRef: instance?.systemAdminCredentialRef ?? null,
      tenantOperatorCredentialRefs:
        instance?.tenantOperatorCredentialRefs ?? [],
      sourceTenantKeyRefs: instance?.sourceTenantKeyRefs ?? [],
      accountControlMode: instance?.accountControlMode ?? 'observe',
      probeTenantId: instance?.probeTenantId ?? null,
      revision: instance?.revision ?? null,
      writeFrozen: freeze.writeFrozen,
      freezeReason: freeze.freezeReason,
      catalogState: freeze.catalogState,
      catalogAppType: app?.appType ?? instance?.catalogAppTypeSnapshot ?? null,
      casdoorAppKey:
        app?.casdoorAppKey ?? instance?.casdoorAppKeySnapshot ?? null,
      confirmedIdentity: toIdentityView(instance?.confirmedIdentity),
      candidateIdentity: toIdentityView(candidate),
      availableCredentialRefs: availableCredentialRefs(this.runtime()),
    };
  }

  private materialMark(instance: WeKnoraInstanceRecord): string {
    const secrets: string[] = [];
    const env = this.env();
    const runtime = this.runtime();
    try {
      const platform = tryResolvePlatformKey(env);
      if (platform.ok) secrets.push(...secretValuesOf(platform.principal));
      if (instance.systemAdminCredentialRef) {
        const resolved = tryResolveSystemAdmin(
          runtime,
          env,
          instance.systemAdminCredentialRef,
        );
        if (resolved.ok) secrets.push(...secretValuesOf(resolved.principal));
      }
      for (const ref of instance.tenantOperatorCredentialRefs) {
        const resolved = tryResolveTenantOperator(runtime, env, ref);
        if (resolved.ok) secrets.push(...secretValuesOf(resolved.principal));
      }
    } catch {
      // Missing secrets are a capability issue, not a leak.
    }
    return credentialMaterialMark(secrets);
  }

  private assertNoSecretLeak(
    report: WeKnoraCapabilityReport,
    instance: WeKnoraInstanceRecord,
  ): void {
    const secrets: string[] = [];
    const env = this.env();
    const runtime = this.runtime();
    try {
      const platform = tryResolvePlatformKey(env);
      if (platform.ok) secrets.push(...secretValuesOf(platform.principal));
      if (instance.systemAdminCredentialRef) {
        const resolved = tryResolveSystemAdmin(
          runtime,
          env,
          instance.systemAdminCredentialRef,
        );
        if (resolved.ok) secrets.push(...secretValuesOf(resolved.principal));
      }
    } catch {
      // Missing secrets are a capability issue, not a leak.
    }
    assertNoSecrets(report, secrets, 'WeKnora capability report');
  }

  private guardOptions(): WeKnoraUrlGuardOptions {
    return {
      ...weknoraGuardOptionsFrom(this.config()),
      ...(this.lookup ? { lookup: this.lookup } : {}),
    };
  }
}

function requireRevision(revision: number | undefined): number {
  if (!Number.isInteger(revision) || Number(revision) < 1) {
    throw portalError(
      'INVALID_ARGUMENT',
      'STALE_PREVIEW',
      'Saving an existing WeKnora instance requires the current revision.',
    );
  }
  return Number(revision);
}

function hasOwn(input: object, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(input, key);
}

function recordToInsert(record: WeKnoraInstanceRecord): WeKnoraInstanceInsert {
  return {
    appCode: record.appCode,
    deploymentKey: record.deploymentKey,
    apiBaseUrl: record.apiBaseUrl,
    expectedVersion: record.expectedVersion,
    managementEnabled: record.managementEnabled,
    platformApiKeyRef: record.platformApiKeyRef,
    systemAdminCredentialRef: record.systemAdminCredentialRef,
    tenantOperatorCredentialRefs: record.tenantOperatorCredentialRefs,
    sourceTenantKeyRefs: record.sourceTenantKeyRefs,
    accountControlMode: record.accountControlMode,
    probeTenantId: record.probeTenantId,
    catalogAppTypeSnapshot: record.catalogAppTypeSnapshot,
    casdoorAppKeySnapshot: record.casdoorAppKeySnapshot,
    confirmedIdentity: record.confirmedIdentity,
    confirmedNormalizedTarget: record.confirmedNormalizedTarget,
    identityNeedsConfirmation: record.identityNeedsConfirmation,
    writeFrozen: record.writeFrozen,
    freezeReason: record.freezeReason,
  };
}

function snapshotItem(
  category: WeKnoraCapabilityCheckItem['category'],
  verdict: string,
): WeKnoraCapabilityCheckItem {
  return {
    category,
    verdict: verdict as WeKnoraCapabilityCheckItem['verdict'],
    reasonCode: 'contextMissing',
    summary:
      verdict === 'unknown'
        ? `${category} is unknown and is not treated as passed.`
        : `${category}: ${verdict}`,
  };
}

function absentCapabilities(appCode: string): WeKnoraCapabilitiesView {
  return {
    checkId: null,
    schemaVersion: null,
    instanceId: null,
    appCode,
    configRevision: null,
    currentConfigRevision: null,
    checkedAt: null,
    startedAt: null,
    finishedAt: null,
    currentness: 'absent',
    stale: true,
    staleReasons: ['absent'],
    unknownTreatedAsNotPassed: true,
    expectedVersion: null,
    probeTenantId: null,
    identityFingerprint: null,
    targetFingerprint: null,
    policyFingerprint: null,
    checks: [],
    evidence: {},
  };
}

function staleIdentityError(): ReturnType<typeof portalError> {
  return portalError(
    'ABORTED',
    'WEKNORA_IDENTITY_CHANGED',
    'The identity confirmation target changed. Reload the current difference and confirm again.',
  );
}

function resolveAvailability(
  ref: string | null | undefined,
  resolve: (ref: string) =>
    | {
        ok: true;
        principal: import('./credentials.js').WeKnoraResolvedPrincipal;
      }
    | { ok: false; reasonCode: string; summary: string },
): {
  configured: boolean;
  available: boolean;
  reasonCode?: string;
  summary?: string;
  credentialRef: string | null;
  principal?: import('./credentials.js').WeKnoraResolvedPrincipal;
} {
  if (!ref) {
    return { configured: false, available: false, credentialRef: null };
  }
  const resolved = resolve(ref);
  if (!resolved.ok) {
    return {
      configured: true,
      available: false,
      reasonCode: resolved.reasonCode,
      summary: resolved.summary,
      credentialRef: ref,
    };
  }
  return {
    configured: true,
    available: true,
    credentialRef: ref,
    principal: resolved.principal,
  };
}

function toPrincipalAvailability(value: {
  configured: boolean;
  available: boolean;
  reasonCode?: string;
  summary?: string;
  credentialRef: string | null;
}): PrincipalAvailability {
  return {
    configured: value.configured,
    available: value.available,
    reasonCode: value.reasonCode,
    summary: value.summary,
    credentialRef: value.credentialRef,
  };
}

export { parseConfirmedIdentity };
