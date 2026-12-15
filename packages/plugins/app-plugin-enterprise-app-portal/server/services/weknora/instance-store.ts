import { randomUUID } from 'node:crypto';

import type { DatabaseManager } from '@nocobase/db';
import { isUniqueConstraintViolation } from '@nocobase/db';

import {
  WEKNORA_ACCOUNT_CONTROL_MODES,
  type WeKnoraAccountControlMode,
} from '../../config.js';
import { portalError } from '../../errors.js';
import {
  occupiedTargetsOf,
  parseConfirmedIdentity,
  type WeKnoraConfirmedIdentity,
} from './identity.js';
import { str, strOrNull, toBool, toDate } from '../values.js';
import type { WeKnoraCapabilityCheckItem } from './capability-checks.js';

export const WEKNORA_INSTANCES = 'enterprisePortalWeKnoraInstances';
export const WEKNORA_CAPABILITY_CHECKS =
  'enterprisePortalWeKnoraCapabilityChecks';
export const WEKNORA_TARGET_OCCUPANCY =
  'enterprisePortalWeKnoraTargetOccupancy';

export interface WeKnoraInstanceRecord {
  readonly id: string;
  readonly appCode: string;
  readonly deploymentKey: string;
  readonly apiBaseUrl: string;
  readonly expectedVersion: string;
  readonly managementEnabled: boolean;
  readonly platformApiKeyRef: string | null;
  readonly systemAdminCredentialRef: string | null;
  readonly tenantOperatorCredentialRefs: readonly string[];
  readonly sourceTenantKeyRefs: readonly string[];
  readonly accountControlMode: WeKnoraAccountControlMode;
  readonly probeTenantId: string | null;
  readonly catalogAppTypeSnapshot: string;
  readonly casdoorAppKeySnapshot: string | null;
  readonly confirmedIdentity: WeKnoraConfirmedIdentity | null;
  readonly confirmedNormalizedTarget: string | null;
  readonly identityNeedsConfirmation: boolean;
  readonly writeFrozen: boolean;
  readonly freezeReason: string | null;
  readonly revision: number;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

export interface WeKnoraInstanceInsert {
  readonly appCode: string;
  readonly deploymentKey: string;
  readonly apiBaseUrl: string;
  readonly expectedVersion: string;
  readonly managementEnabled: boolean;
  readonly platformApiKeyRef: string | null;
  readonly systemAdminCredentialRef: string | null;
  readonly tenantOperatorCredentialRefs: readonly string[];
  readonly sourceTenantKeyRefs: readonly string[];
  readonly accountControlMode: WeKnoraAccountControlMode;
  readonly probeTenantId: string | null;
  readonly catalogAppTypeSnapshot: string;
  readonly casdoorAppKeySnapshot: string | null;
  readonly confirmedIdentity: WeKnoraConfirmedIdentity | null;
  readonly confirmedNormalizedTarget: string | null;
  readonly identityNeedsConfirmation: boolean;
  readonly writeFrozen: boolean;
  readonly freezeReason: string | null;
}

export interface WeKnoraCapabilityCheckRecord {
  readonly id: string;
  readonly instanceId: string;
  readonly schemaVersion: number | null;
  readonly configRevision: number | null;
  readonly startedAt: Date | null;
  readonly finishedAt: Date | null;
  readonly probeTenantId: string | null;
  readonly expectedVersion: string | null;
  readonly identityFingerprint: string | null;
  readonly targetFingerprint: string | null;
  readonly policyFingerprint: string | null;
  readonly credentialMaterialMark: string | null;
  readonly principalRefs: Readonly<Record<string, unknown>> | null;
  readonly checkPayload: readonly WeKnoraCapabilityCheckItem[] | null;
  readonly checkedAt: Date;
  readonly networkStatus: string;
  readonly versionStatus: string;
  readonly platformCredentialStatus: string;
  readonly userManagementStatus: string;
  readonly spaceOperationsStatus: string;
  readonly rbacEnforcementStatus: string;
  readonly modelsAgentsStatus: string;
  readonly sharingStatus: string;
  readonly sanitizedEvidence: Readonly<Record<string, unknown>>;
  readonly createdAt: Date;
}

export interface WeKnoraCapabilityCheckInsert {
  readonly id: string;
  readonly instanceId: string;
  readonly schemaVersion: number;
  readonly configRevision: number;
  readonly startedAt: Date;
  readonly finishedAt: Date;
  readonly probeTenantId: string | null;
  readonly expectedVersion: string;
  readonly identityFingerprint: string;
  readonly targetFingerprint: string;
  readonly policyFingerprint: string;
  readonly credentialMaterialMark: string;
  readonly principalRefs: Readonly<Record<string, unknown>>;
  readonly checkPayload: readonly WeKnoraCapabilityCheckItem[];
  readonly networkStatus: string;
  readonly versionStatus: string;
  readonly platformCredentialStatus: string;
  readonly userManagementStatus: string;
  readonly spaceOperationsStatus: string;
  readonly rbacEnforcementStatus: string;
  readonly modelsAgentsStatus: string;
  readonly sharingStatus: string;
  readonly sanitizedEvidence: Readonly<Record<string, unknown>>;
}

export class WeKnoraInstanceStore {
  public constructor(private readonly database: () => DatabaseManager) {}

  public async list(): Promise<readonly WeKnoraInstanceRecord[]> {
    const rows = await this.database()
      .connection()
      .query.selectFrom(WEKNORA_INSTANCES)
      .selectAll()
      .orderBy('appCode', 'asc')
      .execute();
    return rows.map((row: Record<string, unknown>) => toInstance(row));
  }

  public async getByAppCode(
    appCode: string,
  ): Promise<WeKnoraInstanceRecord | undefined> {
    const row = await this.database()
      .connection()
      .query.selectFrom(WEKNORA_INSTANCES)
      .selectAll()
      .where('appCode', '=', appCode)
      .executeTakeFirst();
    return row ? toInstance(row) : undefined;
  }

  public async getById(
    instanceId: string,
  ): Promise<WeKnoraInstanceRecord | undefined> {
    const row = await this.database()
      .connection()
      .query.selectFrom(WEKNORA_INSTANCES)
      .selectAll()
      .where('id', '=', instanceId)
      .executeTakeFirst();
    return row ? toInstance(row) : undefined;
  }

  public async findByNormalizedUrl(
    apiBaseUrl: string,
  ): Promise<WeKnoraInstanceRecord | undefined> {
    const row = await this.database()
      .connection()
      .query.selectFrom(WEKNORA_INSTANCES)
      .selectAll()
      .where('apiBaseUrl', '=', apiBaseUrl)
      .executeTakeFirst();
    return row ? toInstance(row) : undefined;
  }

  public async findByDeploymentKey(
    deploymentKey: string,
  ): Promise<WeKnoraInstanceRecord | undefined> {
    const row = await this.database()
      .connection()
      .query.selectFrom(WEKNORA_INSTANCES)
      .selectAll()
      .where('deploymentKey', '=', deploymentKey)
      .executeTakeFirst();
    return row ? toInstance(row) : undefined;
  }

  public async insert(
    input: WeKnoraInstanceInsert,
  ): Promise<WeKnoraInstanceRecord> {
    const now = new Date();
    const id = randomUUID();
    await this.database().transaction(async (connection) => {
      await this.assertOccupancy(connection, id, occupiedTargetsOf(input));
      try {
        await connection.query
          .insertInto(WEKNORA_INSTANCES)
          .values(instanceValues(id, input, 1, now, now))
          .execute();
      } catch (error) {
        if (isUniqueConstraintViolation(error)) throw duplicateAdoptError();
        throw error;
      }
      await this.replaceOccupancy(connection, id, occupiedTargetsOf(input));
    });
    const created = await this.getByAppCode(input.appCode);
    if (!created) {
      throw portalError(
        'INTERNAL',
        'WEKNORA_INSTANCE_SAVE_FAILED',
        'The WeKnora instance could not be read after save.',
      );
    }
    return created;
  }

  public async update(
    appCode: string,
    revision: number,
    patch: WeKnoraInstanceInsert,
  ): Promise<WeKnoraInstanceRecord> {
    const now = new Date();
    const updated = await this.database().transaction(async (connection) => {
      const currentRow = await connection.query
        .selectFrom(WEKNORA_INSTANCES)
        .selectAll()
        .where('appCode', '=', appCode)
        .executeTakeFirst();
      if (!currentRow) {
        throw portalError(
          'NOT_FOUND',
          'WEKNORA_INSTANCE_NOT_FOUND',
          'The WeKnora instance was not found after save.',
        );
      }
      const current = toInstance(currentRow);
      await this.assertOccupancy(
        connection,
        current.id,
        occupiedTargetsOf(patch),
      );
      let result: { updatedCount?: number };
      try {
        result = await connection.query
          .updateTable(WEKNORA_INSTANCES)
          .set(instanceSet(patch, revision + 1, now))
          .where('appCode', '=', appCode)
          .where('revision', '=', revision)
          .execute();
      } catch (error) {
        if (isUniqueConstraintViolation(error)) throw duplicateAdoptError();
        throw error;
      }
      if ((result.updatedCount ?? 0) !== 1) {
        throw stalePreviewError();
      }
      await this.replaceOccupancy(
        connection,
        current.id,
        occupiedTargetsOf(patch),
      );
      const saved = await connection.query
        .selectFrom(WEKNORA_INSTANCES)
        .selectAll()
        .where('appCode', '=', appCode)
        .where('revision', '=', revision + 1)
        .executeTakeFirst();
      if (!saved) {
        throw stalePreviewError();
      }
      return toInstance(saved);
    });
    return updated;
  }

  public async insertCapabilityCheck(
    input: WeKnoraCapabilityCheckInsert,
  ): Promise<WeKnoraCapabilityCheckRecord> {
    const now = new Date();
    await this.database()
      .connection()
      .query.insertInto(WEKNORA_CAPABILITY_CHECKS)
      .values({
        id: input.id,
        instanceId: input.instanceId,
        schemaVersion: input.schemaVersion,
        configRevision: input.configRevision,
        startedAt: input.startedAt,
        finishedAt: input.finishedAt,
        probeTenantId: input.probeTenantId,
        expectedVersion: input.expectedVersion,
        identityFingerprint: input.identityFingerprint,
        targetFingerprint: input.targetFingerprint,
        policyFingerprint: input.policyFingerprint,
        credentialMaterialMark: input.credentialMaterialMark,
        principalRefs: JSON.stringify(input.principalRefs),
        checkPayload: JSON.stringify(input.checkPayload),
        checkedAt: input.finishedAt,
        networkStatus: input.networkStatus,
        versionStatus: input.versionStatus,
        platformCredentialStatus: input.platformCredentialStatus,
        userManagementStatus: input.userManagementStatus,
        spaceOperationsStatus: input.spaceOperationsStatus,
        rbacEnforcementStatus: input.rbacEnforcementStatus,
        modelsAgentsStatus: input.modelsAgentsStatus,
        sharingStatus: input.sharingStatus,
        sanitizedEvidence: JSON.stringify(input.sanitizedEvidence),
        createdAt: now,
      })
      .execute();
    const record = await this.getCapabilityCheck(input.id);
    if (!record) {
      throw portalError(
        'INTERNAL',
        'WEKNORA_CHECK_SAVE_FAILED',
        'The capability check snapshot could not be read after save.',
      );
    }
    return record;
  }

  public async updateCapabilityCheck(
    checkId: string,
    patch: {
      readonly finishedAt: Date;
      readonly checkPayload: readonly WeKnoraCapabilityCheckItem[];
      readonly sanitizedEvidence: Readonly<Record<string, unknown>>;
      readonly networkStatus: string;
      readonly versionStatus: string;
      readonly platformCredentialStatus: string;
      readonly userManagementStatus: string;
      readonly spaceOperationsStatus: string;
      readonly rbacEnforcementStatus: string;
      readonly modelsAgentsStatus: string;
      readonly sharingStatus: string;
    },
  ): Promise<WeKnoraCapabilityCheckRecord> {
    await this.database()
      .connection()
      .query.updateTable(WEKNORA_CAPABILITY_CHECKS)
      .set({
        finishedAt: patch.finishedAt,
        checkedAt: patch.finishedAt,
        checkPayload: JSON.stringify(patch.checkPayload),
        sanitizedEvidence: JSON.stringify(patch.sanitizedEvidence),
        networkStatus: patch.networkStatus,
        versionStatus: patch.versionStatus,
        platformCredentialStatus: patch.platformCredentialStatus,
        userManagementStatus: patch.userManagementStatus,
        spaceOperationsStatus: patch.spaceOperationsStatus,
        rbacEnforcementStatus: patch.rbacEnforcementStatus,
        modelsAgentsStatus: patch.modelsAgentsStatus,
        sharingStatus: patch.sharingStatus,
      })
      .where('id', '=', checkId)
      .execute();
    const record = await this.getCapabilityCheck(checkId);
    if (!record) {
      throw portalError(
        'INTERNAL',
        'WEKNORA_CHECK_SAVE_FAILED',
        'The capability check snapshot could not be read after save.',
      );
    }
    return record;
  }

  public async getCapabilityCheck(
    checkId: string,
  ): Promise<WeKnoraCapabilityCheckRecord | undefined> {
    const row = await this.database()
      .connection()
      .query.selectFrom(WEKNORA_CAPABILITY_CHECKS)
      .selectAll()
      .where('id', '=', checkId)
      .executeTakeFirst();
    return row ? toCheck(row) : undefined;
  }

  public async listCapabilityChecks(
    instanceId: string,
  ): Promise<readonly WeKnoraCapabilityCheckRecord[]> {
    const rows = await this.database()
      .connection()
      .query.selectFrom(WEKNORA_CAPABILITY_CHECKS)
      .selectAll()
      .where('instanceId', '=', instanceId)
      .orderBy('startedAt', 'desc')
      .orderBy('checkedAt', 'desc')
      .execute();
    return rows.map((row: Record<string, unknown>) => toCheck(row));
  }

  public async latestCapabilityCheck(
    instanceId: string,
  ): Promise<WeKnoraCapabilityCheckRecord | undefined> {
    const [latest] = await this.listCapabilityChecks(instanceId);
    return latest;
  }

  private async assertOccupancy(
    connection: OccupancyConnection,
    instanceId: string,
    targets: readonly string[],
  ): Promise<void> {
    if (targets.length === 0) return;
    const rows = await connection.query
      .selectFrom(WEKNORA_TARGET_OCCUPANCY)
      .selectAll()
      .where('normalizedTarget', 'in', [...targets])
      .execute();
    for (const row of rows as Record<string, unknown>[]) {
      if (str(row.instanceId) !== instanceId) {
        throw duplicateAdoptError();
      }
    }
  }

  private async replaceOccupancy(
    connection: OccupancyConnection,
    instanceId: string,
    targets: readonly string[],
  ): Promise<void> {
    await connection.query
      .deleteFrom(WEKNORA_TARGET_OCCUPANCY)
      .where('instanceId', '=', instanceId)
      .execute();
    const now = new Date();
    for (const target of targets) {
      try {
        await connection.query
          .insertInto(WEKNORA_TARGET_OCCUPANCY)
          .values({
            id: randomUUID(),
            instanceId,
            normalizedTarget: target,
            createdAt: now,
          })
          .execute();
      } catch (error) {
        if (isUniqueConstraintViolation(error)) throw duplicateAdoptError();
        throw error;
      }
    }
  }
}

function instanceValues(
  id: string,
  input: WeKnoraInstanceInsert,
  revision: number,
  createdAt: Date,
  updatedAt: Date,
): Record<string, unknown> {
  return {
    id,
    ...instanceSet(input, revision, updatedAt),
    appCode: input.appCode,
    createdAt,
  };
}

function instanceSet(
  patch: WeKnoraInstanceInsert,
  revision: number,
  updatedAt: Date,
): Record<string, unknown> {
  return {
    deploymentKey: patch.deploymentKey,
    apiBaseUrl: patch.apiBaseUrl,
    expectedVersion: patch.expectedVersion,
    managementEnabled: patch.managementEnabled,
    platformApiKeyRef: patch.platformApiKeyRef,
    systemAdminCredentialRef: patch.systemAdminCredentialRef,
    tenantOperatorCredentialRefs: JSON.stringify(
      patch.tenantOperatorCredentialRefs,
    ),
    sourceTenantKeyRefs: JSON.stringify(patch.sourceTenantKeyRefs),
    accountControlMode: patch.accountControlMode,
    probeTenantId: patch.probeTenantId,
    catalogAppTypeSnapshot: patch.catalogAppTypeSnapshot,
    casdoorAppKeySnapshot: patch.casdoorAppKeySnapshot,
    confirmedIdentity: patch.confirmedIdentity
      ? JSON.stringify(patch.confirmedIdentity)
      : null,
    confirmedNormalizedTarget: patch.confirmedNormalizedTarget,
    identityNeedsConfirmation: patch.identityNeedsConfirmation,
    writeFrozen: patch.writeFrozen,
    freezeReason: patch.freezeReason,
    revision,
    updatedAt,
  };
}

type OccupancyConnection = {
  readonly query: ReturnType<DatabaseManager['connection']>['query'];
};

function duplicateAdoptError(): ReturnType<typeof portalError> {
  return portalError(
    'ALREADY_EXISTS',
    'WEKNORA_INSTANCE_ALREADY_ADOPTED',
    'This WeKnora deployment is already adopted. The same normalized URL or deployment key cannot be adopted twice.',
  );
}

function stalePreviewError(): ReturnType<typeof portalError> {
  return portalError(
    'ABORTED',
    'STALE_PREVIEW',
    'The WeKnora instance configuration was updated by another request. Reload and save again.',
  );
}

function toInstance(row: object): WeKnoraInstanceRecord {
  const record = row as Record<string, unknown>;
  return toInstanceRecord(record);
}

function toInstanceRecord(row: Record<string, unknown>): WeKnoraInstanceRecord {
  return {
    id: str(row.id),
    appCode: str(row.appCode),
    deploymentKey: str(row.deploymentKey),
    apiBaseUrl: str(row.apiBaseUrl),
    expectedVersion: str(row.expectedVersion),
    managementEnabled: toBool(row.managementEnabled),
    platformApiKeyRef: strOrNull(row.platformApiKeyRef),
    systemAdminCredentialRef: strOrNull(row.systemAdminCredentialRef),
    tenantOperatorCredentialRefs: parseStringArray(
      row.tenantOperatorCredentialRefs,
    ),
    sourceTenantKeyRefs: parseStringArray(row.sourceTenantKeyRefs),
    accountControlMode: asAccountMode(row.accountControlMode),
    probeTenantId: strOrNull(row.probeTenantId),
    catalogAppTypeSnapshot: str(row.catalogAppTypeSnapshot) || 'weknora',
    casdoorAppKeySnapshot: strOrNull(row.casdoorAppKeySnapshot),
    confirmedIdentity: parseConfirmedIdentity(
      parseObject(row.confirmedIdentity),
    ),
    confirmedNormalizedTarget: strOrNull(row.confirmedNormalizedTarget),
    identityNeedsConfirmation: toBool(row.identityNeedsConfirmation),
    writeFrozen: toBool(row.writeFrozen),
    freezeReason: strOrNull(row.freezeReason),
    revision: Number(row.revision ?? 1),
    createdAt: toDate(row.createdAt),
    updatedAt: toDate(row.updatedAt),
  };
}

function toCheck(row: Record<string, unknown>): WeKnoraCapabilityCheckRecord {
  return {
    id: str(row.id),
    instanceId: str(row.instanceId),
    schemaVersion:
      row.schemaVersion === null || row.schemaVersion === undefined
        ? null
        : Number(row.schemaVersion),
    configRevision:
      row.configRevision === null || row.configRevision === undefined
        ? null
        : Number(row.configRevision),
    startedAt: row.startedAt ? toDate(row.startedAt) : null,
    finishedAt: row.finishedAt ? toDate(row.finishedAt) : null,
    probeTenantId: strOrNull(row.probeTenantId),
    expectedVersion: strOrNull(row.expectedVersion),
    identityFingerprint: strOrNull(row.identityFingerprint),
    targetFingerprint: strOrNull(row.targetFingerprint),
    policyFingerprint: strOrNull(row.policyFingerprint),
    credentialMaterialMark: strOrNull(row.credentialMaterialMark),
    principalRefs: parseObjectOrNull(row.principalRefs),
    checkPayload: parseCheckPayload(row.checkPayload),
    checkedAt: toDate(row.checkedAt),
    networkStatus: str(row.networkStatus),
    versionStatus: str(row.versionStatus),
    platformCredentialStatus: str(row.platformCredentialStatus),
    userManagementStatus: str(row.userManagementStatus),
    spaceOperationsStatus: str(row.spaceOperationsStatus),
    rbacEnforcementStatus: str(row.rbacEnforcementStatus),
    modelsAgentsStatus: str(row.modelsAgentsStatus),
    sharingStatus: str(row.sharingStatus),
    sanitizedEvidence: parseObject(row.sanitizedEvidence),
    createdAt: toDate(row.createdAt),
  };
}

function parseStringArray(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value.filter((entry): entry is string => typeof entry === 'string');
  }
  if (typeof value === 'string' && value.length > 0) {
    try {
      const parsed = JSON.parse(value) as unknown;
      return Array.isArray(parsed)
        ? parsed.filter((entry): entry is string => typeof entry === 'string')
        : [];
    } catch {
      return [];
    }
  }
  return [];
}

function parseObject(value: unknown): Record<string, unknown> {
  return parseObjectOrNull(value) ?? {};
}

function parseObjectOrNull(value: unknown): Record<string, unknown> | null {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  if (typeof value === 'string' && value.length > 0) {
    try {
      const parsed = JSON.parse(value) as unknown;
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>)
        : null;
    } catch {
      return null;
    }
  }
  return null;
}

function parseCheckPayload(
  value: unknown,
): WeKnoraCapabilityCheckItem[] | null {
  const parsed =
    typeof value === 'string' && value.length > 0
      ? (JSON.parse(value) as unknown)
      : value;
  return Array.isArray(parsed)
    ? (parsed as WeKnoraCapabilityCheckItem[])
    : null;
}

function asAccountMode(value: unknown): WeKnoraAccountControlMode {
  const text = str(value);
  return (WEKNORA_ACCOUNT_CONTROL_MODES as readonly string[]).includes(text)
    ? (text as WeKnoraAccountControlMode)
    : 'observe';
}
