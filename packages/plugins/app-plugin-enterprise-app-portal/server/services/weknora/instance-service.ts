import { WEKNORA_EXPECTED_VERSION } from '../../config.js';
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
  resolvePlatformKey,
  resolveSystemAdmin,
  resolveTenantOperator,
  secretValuesOf,
  type WeKnoraAvailableCredentialRefs,
} from './credentials.js';
import {
  runCapabilityChecks,
  snapshotStatuses,
  type WeKnoraCapabilityReport,
} from './capability-checks.js';
import { WeKnoraManagementClient } from './http-client.js';
import {
  WeKnoraInstanceStore,
  type WeKnoraCapabilityCheckRecord,
  type WeKnoraInstanceRecord,
} from './instance-store.js';
import { assertNoSecrets, redactUnknown } from './redact.js';
import {
  resolveWeKnoraRuntime,
  weknoraGuardOptionsFrom,
  type ResolvedWeKnoraRuntime,
} from './runtime-config.js';
import {
  assertWeKnoraApiBaseUrl,
  formatWeKnoraApiBaseUrl,
  weknoraDeploymentIdentityKey,
  type WeKnoraUrlGuardOptions,
} from './url-guard.js';
import { WeKnoraWriteGuard, type WeKnoraWriteLease } from './write-guard.js';

export interface WeKnoraInstanceConfigInput {
  readonly deploymentKey: string;
  readonly apiBaseUrl: string;
  readonly expectedVersion?: string | null;
  readonly managementEnabled: boolean;
  readonly platformApiKeyRef?: string | null;
  readonly systemAdminCredentialRef?: string | null;
  readonly tenantOperatorCredentialRefs?: readonly string[] | null;
  readonly sourceTenantKeyRefs?: readonly string[] | null;
  readonly accountControlMode?: 'observe' | 'managedExclusive' | null;
  readonly revision?: number | null;
  readonly confirmSameDeployment?: boolean;
}

export interface WeKnoraApplicationView {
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
  readonly revision: number | null;
  readonly writeFrozen: boolean;
  readonly freezeReason: string | null;
  readonly catalogAppType: string;
  readonly casdoorAppKey: string | null;
  readonly availableCredentialRefs: WeKnoraAvailableCredentialRefs;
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
    for (const app of catalog) {
      if (app.appType !== 'weknora') continue;
      const instance = byCode.get(app.appCode);
      const frozen = instance
        ? this.evaluateCatalogFreeze(instance, app)
        : { writeFrozen: false, freezeReason: null };
      const latest = instance
        ? await this.store.latestCapabilityCheck(instance.id)
        : undefined;
      views.push({
        appCode: app.appCode,
        name: app.name,
        appType: app.appType,
        casdoorAppKey: app.casdoorAppKey,
        enabled: app.enabled,
        adopted: Boolean(instance),
        managementEnabled: instance?.managementEnabled ?? false,
        writeFrozen: frozen.writeFrozen,
        freezeReason: frozen.freezeReason,
        deploymentKey: instance?.deploymentKey ?? null,
        expectedVersion: instance?.expectedVersion ?? null,
        lastCheckedAt: latest?.checkedAt.toISOString() ?? null,
      });
    }
    return views;
  }

  public async getInstanceConfig(
    appCode: string,
  ): Promise<WeKnoraInstanceConfigView> {
    const app = await this.requireWeknoraCatalog(appCode);
    const instance = await this.store.getByAppCode(appCode);
    const frozen = instance
      ? this.evaluateCatalogFreeze(instance, app)
      : { writeFrozen: false, freezeReason: null };
    return this.toConfigView(app, instance, frozen);
  }

  public async saveInstanceConfig(
    appCode: string,
    input: WeKnoraInstanceConfigInput,
    actorUserId: string,
  ): Promise<WeKnoraInstanceConfigView> {
    const app = await this.requireWeknoraCatalog(appCode);
    const runtime = this.runtime();
    const url = await assertWeKnoraApiBaseUrl(
      input.apiBaseUrl,
      runtime.apiHostAllowlist,
      this.guardOptions(),
    );
    const apiBaseUrl = formatWeKnoraApiBaseUrl(url);
    const deploymentKey = input.deploymentKey.trim();
    if (!deploymentKey || deploymentKey.length > 128) {
      throw portalError(
        'INVALID_ARGUMENT',
        'INVALID_DEPLOYMENT_KEY',
        'deploymentKey is required and must be at most 128 characters.',
      );
    }
    const platformApiKeyRef = assertApprovedPlatformKeyRef(
      runtime,
      input.platformApiKeyRef,
    );
    const systemAdminCredentialRef = assertApprovedSystemAdminRef(
      runtime,
      input.systemAdminCredentialRef,
    );
    const tenantOperatorCredentialRefs = assertApprovedTenantOperatorRefs(
      runtime,
      input.tenantOperatorCredentialRefs,
    );
    const sourceTenantKeyRefs = assertApprovedSourceTenantKeyRefs(
      runtime,
      input.sourceTenantKeyRefs,
    );
    await this.rejectDuplicateAdopt(appCode, apiBaseUrl, deploymentKey);
    const current = await this.store.getByAppCode(appCode);
    const identityFrozen = this.identityFreeze(
      current,
      url,
      Boolean(input.confirmSameDeployment),
    );
    const catalogFrozen = this.evaluateCatalogFreeze(
      {
        catalogAppTypeSnapshot: app.appType,
        casdoorAppKeySnapshot: app.casdoorAppKey,
        writeFrozen: identityFrozen.writeFrozen,
        freezeReason: identityFrozen.freezeReason,
      },
      app,
    );
    const writeFrozen = identityFrozen.writeFrozen || catalogFrozen.writeFrozen;
    const freezeReason =
      identityFrozen.freezeReason ?? catalogFrozen.freezeReason;
    const payload = {
      appCode,
      deploymentKey,
      apiBaseUrl,
      expectedVersion:
        input.expectedVersion?.trim() || WEKNORA_EXPECTED_VERSION,
      managementEnabled: input.managementEnabled === true,
      platformApiKeyRef,
      systemAdminCredentialRef,
      tenantOperatorCredentialRefs,
      sourceTenantKeyRefs,
      accountControlMode: input.accountControlMode ?? 'observe',
      catalogAppTypeSnapshot: app.appType,
      casdoorAppKeySnapshot: app.casdoorAppKey,
      writeFrozen,
      freezeReason,
    };
    const saved = current
      ? await this.store.update(
          appCode,
          requireRevision(input.revision),
          payload,
        )
      : await this.store.insert(payload);
    await this.audit.record({
      actorUserId,
      appCode,
      action: 'weknora.instance.configure',
      result: 'success',
      metadata: redactUnknown({
        deploymentKey,
        managementEnabled: saved.managementEnabled,
        platformApiKeyRef,
        systemAdminCredentialRef,
        tenantOperatorCredentialRefs,
        sourceTenantKeyRefs,
        writeFrozen,
        freezeReason,
      }) as Record<string, unknown>,
    });
    return this.toConfigView(app, saved, {
      writeFrozen: saved.writeFrozen,
      freezeReason: saved.freezeReason,
    });
  }

  public async testConnection(
    appCode: string,
  ): Promise<WeKnoraCapabilityReport> {
    await this.requireWeknoraCatalog(appCode);
    const instance = await this.store.getByAppCode(appCode);
    if (!instance) {
      throw portalError(
        'FAILED_PRECONDITION',
        'WEKNORA_INSTANCE_NOT_CONFIGURED',
        'Adopt this WeKnora catalog application before testing the connection.',
      );
    }
    const report = await this.runChecks(instance);
    const statuses = snapshotStatuses(report);
    await this.store.insertCapabilityCheck({
      instanceId: instance.id,
      ...statuses,
      sanitizedEvidence: report.evidence,
    });
    this.assertNoSecretLeak(report, instance);
    return report;
  }

  public async getCapabilities(appCode: string): Promise<{
    readonly checkedAt: string | null;
    readonly stale: boolean;
    readonly checks: WeKnoraCapabilityReport['checks'] | readonly [];
    readonly unknownTreatedAsNotPassed: true;
    readonly overallHealthy?: never;
  }> {
    await this.requireWeknoraCatalog(appCode);
    const instance = await this.store.getByAppCode(appCode);
    if (!instance) {
      return {
        checkedAt: null,
        stale: true,
        checks: [],
        unknownTreatedAsNotPassed: true,
      };
    }
    const latest = await this.store.latestCapabilityCheck(instance.id);
    if (!latest) {
      return {
        checkedAt: null,
        stale: true,
        checks: [],
        unknownTreatedAsNotPassed: true,
      };
    }
    return {
      checkedAt: latest.checkedAt.toISOString(),
      stale: Date.now() - latest.checkedAt.getTime() > 15 * 60_000,
      unknownTreatedAsNotPassed: true,
      checks: this.checksFromSnapshot(latest),
    };
  }

  public assertRemoteWriteAllowed(
    instance: WeKnoraInstanceRecord,
    app?: PortalApplicationRecord,
  ): void {
    const frozen = app
      ? this.evaluateCatalogFreeze(instance, app)
      : {
          writeFrozen: instance.writeFrozen,
          freezeReason: instance.freezeReason,
        };
    this.writes.assertRemoteWriteAllowed({
      ...instance,
      writeFrozen: frozen.writeFrozen,
      freezeReason: frozen.freezeReason,
    });
  }

  public async assertRemoteWriteAllowedFor(appCode: string): Promise<void> {
    const app = await this.requireWeknoraCatalog(appCode);
    const instance = await this.requireInstance(appCode);
    this.assertRemoteWriteAllowed(instance, app);
  }

  public beginRemoteWrite(instance: WeKnoraInstanceRecord): WeKnoraWriteLease {
    return this.writes.beginRemoteWrite(instance);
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

  private async runChecks(
    instance: WeKnoraInstanceRecord,
  ): Promise<WeKnoraCapabilityReport> {
    const runtime = this.runtime();
    const env = this.env();
    const timeout = runtime.remoteTimeoutMs;
    const fetchImpl = this.fetchImpl;
    const anonymous = new WeKnoraManagementClient(
      instance.apiBaseUrl,
      {
        kind: 'platformKey',
        ref: 'anonymous',
        token: '',
      },
      fetchImpl,
      timeout,
    );
    let platformKey;
    let systemAdmin;
    let tenantOperator;
    if (instance.platformApiKeyRef) {
      const principal = resolvePlatformKey(
        runtime,
        env,
        instance.platformApiKeyRef,
      );
      platformKey = new WeKnoraManagementClient(
        instance.apiBaseUrl,
        principal,
        fetchImpl,
        timeout,
      );
    }
    if (instance.systemAdminCredentialRef) {
      const principal = resolveSystemAdmin(
        runtime,
        env,
        instance.systemAdminCredentialRef,
      );
      systemAdmin = new WeKnoraManagementClient(
        instance.apiBaseUrl,
        principal,
        fetchImpl,
        timeout,
      );
    }
    const operatorRef = instance.tenantOperatorCredentialRefs[0];
    if (operatorRef) {
      const principal = resolveTenantOperator(runtime, env, operatorRef);
      tenantOperator = new WeKnoraManagementClient(
        instance.apiBaseUrl,
        principal,
        fetchImpl,
        timeout,
      );
    }
    return runCapabilityChecks({
      expectedVersion: instance.expectedVersion || WEKNORA_EXPECTED_VERSION,
      platformKeyConfigured: Boolean(instance.platformApiKeyRef),
      systemAdminConfigured: Boolean(instance.systemAdminCredentialRef),
      tenantOperatorConfigured:
        instance.tenantOperatorCredentialRefs.length > 0,
      clients: { anonymous, platformKey, systemAdmin, tenantOperator },
    });
  }

  private async rejectDuplicateAdopt(
    appCode: string,
    apiBaseUrl: string,
    deploymentKey: string,
  ): Promise<void> {
    const byUrl = await this.store.findByNormalizedUrl(apiBaseUrl);
    if (byUrl && byUrl.appCode !== appCode) {
      throw portalError(
        'ALREADY_EXISTS',
        'WEKNORA_INSTANCE_ALREADY_ADOPTED',
        'This WeKnora deployment URL is already adopted by another catalog application.',
      );
    }
    const byKey = await this.store.findByDeploymentKey(deploymentKey);
    if (byKey && byKey.appCode !== appCode) {
      throw portalError(
        'ALREADY_EXISTS',
        'WEKNORA_INSTANCE_ALREADY_ADOPTED',
        'This WeKnora deployment key is already adopted by another catalog application.',
      );
    }
  }

  private async requireWeknoraCatalog(
    appCode: string,
  ): Promise<PortalApplicationRecord> {
    const app = await this.catalog.requireByCode(appCode);
    if (app.appType !== 'weknora') {
      throw portalError(
        'FAILED_PRECONDITION',
        'APP_TYPE_NOT_SUPPORTED',
        'WeKnora resource management only adopts catalog records with appType=weknora.',
      );
    }
    return app;
  }

  private evaluateCatalogFreeze(
    instance: {
      readonly catalogAppTypeSnapshot: string;
      readonly casdoorAppKeySnapshot: string | null;
      readonly writeFrozen: boolean;
      readonly freezeReason: string | null;
    },
    app: PortalApplicationRecord,
  ): { writeFrozen: boolean; freezeReason: string | null } {
    if (
      app.appType !== 'weknora' ||
      app.appType !== instance.catalogAppTypeSnapshot
    ) {
      return { writeFrozen: true, freezeReason: 'APP_TYPE_DRIFT' };
    }
    if (
      (app.casdoorAppKey ?? null) !== (instance.casdoorAppKeySnapshot ?? null)
    ) {
      return { writeFrozen: true, freezeReason: 'CASDOOR_MAPPING_DRIFT' };
    }
    if (instance.writeFrozen) {
      return {
        writeFrozen: true,
        freezeReason: instance.freezeReason,
      };
    }
    return { writeFrozen: false, freezeReason: null };
  }

  private identityFreeze(
    current: WeKnoraInstanceRecord | undefined,
    nextUrl: URL,
    confirmSameDeployment: boolean,
  ): { writeFrozen: boolean; freezeReason: string | null } {
    if (!current) return { writeFrozen: false, freezeReason: null };
    try {
      const previous = new URL(current.apiBaseUrl);
      if (
        weknoraDeploymentIdentityKey(previous) ===
        weknoraDeploymentIdentityKey(nextUrl)
      ) {
        return {
          writeFrozen: current.writeFrozen && !confirmSameDeployment,
          freezeReason:
            current.writeFrozen && !confirmSameDeployment
              ? current.freezeReason
              : null,
        };
      }
    } catch {
      // Fall through to freeze.
    }
    if (confirmSameDeployment) {
      return { writeFrozen: false, freezeReason: null };
    }
    return {
      writeFrozen: true,
      freezeReason: 'DEPLOYMENT_IDENTITY_DRIFT',
    };
  }

  private toConfigView(
    app: PortalApplicationRecord,
    instance: WeKnoraInstanceRecord | undefined,
    frozen: { writeFrozen: boolean; freezeReason: string | null },
  ): WeKnoraInstanceConfigView {
    return {
      appCode: app.appCode,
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
      revision: instance?.revision ?? null,
      writeFrozen: frozen.writeFrozen,
      freezeReason: frozen.freezeReason,
      catalogAppType: app.appType,
      casdoorAppKey: app.casdoorAppKey,
      availableCredentialRefs: availableCredentialRefs(this.runtime()),
    };
  }

  private checksFromSnapshot(latest: WeKnoraCapabilityCheckRecord) {
    return [
      {
        category: 'network' as const,
        verdict:
          latest.networkStatus as WeKnoraCapabilityReport['checks'][number]['verdict'],
        summary: snapshotSummary('network', latest.networkStatus),
      },
      {
        category: 'version' as const,
        verdict:
          latest.versionStatus as WeKnoraCapabilityReport['checks'][number]['verdict'],
        summary: snapshotSummary('version', latest.versionStatus),
      },
      {
        category: 'platformCredential' as const,
        verdict:
          latest.platformCredentialStatus as WeKnoraCapabilityReport['checks'][number]['verdict'],
        summary: snapshotSummary(
          'platformCredential',
          latest.platformCredentialStatus,
        ),
      },
      {
        category: 'userManagement' as const,
        verdict:
          latest.userManagementStatus as WeKnoraCapabilityReport['checks'][number]['verdict'],
        summary: snapshotSummary('userManagement', latest.userManagementStatus),
      },
      {
        category: 'spaceOperations' as const,
        verdict:
          latest.spaceOperationsStatus as WeKnoraCapabilityReport['checks'][number]['verdict'],
        summary: snapshotSummary(
          'spaceOperations',
          latest.spaceOperationsStatus,
        ),
      },
      {
        category: 'rbacEnforcement' as const,
        verdict:
          latest.rbacEnforcementStatus as WeKnoraCapabilityReport['checks'][number]['verdict'],
        summary: snapshotSummary(
          'rbacEnforcement',
          latest.rbacEnforcementStatus,
        ),
        rbacEnforced: latest.rbacEnforcementStatus === 'passed' ? null : null,
      },
      {
        category: 'modelsAgents' as const,
        verdict:
          latest.modelsAgentsStatus as WeKnoraCapabilityReport['checks'][number]['verdict'],
        summary: snapshotSummary('modelsAgents', latest.modelsAgentsStatus),
      },
      {
        category: 'sharing' as const,
        verdict:
          latest.sharingStatus as WeKnoraCapabilityReport['checks'][number]['verdict'],
        summary: snapshotSummary('sharing', latest.sharingStatus),
      },
    ];
  }

  private assertNoSecretLeak(
    report: WeKnoraCapabilityReport,
    instance: WeKnoraInstanceRecord,
  ): void {
    const secrets: string[] = [];
    const env = this.env();
    const runtime = this.runtime();
    try {
      if (instance.platformApiKeyRef) {
        secrets.push(
          ...secretValuesOf(
            resolvePlatformKey(runtime, env, instance.platformApiKeyRef),
          ),
        );
      }
      if (instance.systemAdminCredentialRef) {
        secrets.push(
          ...secretValuesOf(
            resolveSystemAdmin(runtime, env, instance.systemAdminCredentialRef),
          ),
        );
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

function requireRevision(revision: number | null | undefined): number {
  if (!Number.isInteger(revision) || Number(revision) < 1) {
    throw portalError(
      'INVALID_ARGUMENT',
      'STALE_PREVIEW',
      'Saving an existing WeKnora instance requires the current revision.',
    );
  }
  return Number(revision);
}

function snapshotSummary(category: string, verdict: string): string {
  if (verdict === 'unknown') {
    return `${category} is unknown and is not treated as passed.`;
  }
  return `${category}: ${verdict}`;
}
