import { randomUUID } from 'node:crypto';

import type { DatabaseManager } from '@nocobase/db';
import { isUniqueConstraintViolation } from '@nocobase/db';

import {
  WEKNORA_ACCOUNT_CONTROL_MODES,
  type WeKnoraAccountControlMode,
} from '../../config.js';
import { portalError } from '../../errors.js';
import { str, strOrNull, toBool, toDate } from '../values.js';

export const WEKNORA_INSTANCES = 'enterprisePortalWeKnoraInstances';
export const WEKNORA_CAPABILITY_CHECKS =
  'enterprisePortalWeKnoraCapabilityChecks';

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
  readonly catalogAppTypeSnapshot: string;
  readonly casdoorAppKeySnapshot: string | null;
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
  readonly catalogAppTypeSnapshot: string;
  readonly casdoorAppKeySnapshot: string | null;
  readonly writeFrozen: boolean;
  readonly freezeReason: string | null;
}

export interface WeKnoraCapabilityCheckRecord {
  readonly id: string;
  readonly instanceId: string;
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
  readonly instanceId: string;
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
    try {
      await this.database()
        .connection()
        .query.insertInto(WEKNORA_INSTANCES)
        .values({
          id,
          appCode: input.appCode,
          deploymentKey: input.deploymentKey,
          apiBaseUrl: input.apiBaseUrl,
          expectedVersion: input.expectedVersion,
          managementEnabled: input.managementEnabled,
          platformApiKeyRef: input.platformApiKeyRef,
          systemAdminCredentialRef: input.systemAdminCredentialRef,
          tenantOperatorCredentialRefs: JSON.stringify(
            input.tenantOperatorCredentialRefs,
          ),
          sourceTenantKeyRefs: JSON.stringify(input.sourceTenantKeyRefs),
          accountControlMode: input.accountControlMode,
          catalogAppTypeSnapshot: input.catalogAppTypeSnapshot,
          casdoorAppKeySnapshot: input.casdoorAppKeySnapshot,
          writeFrozen: input.writeFrozen,
          freezeReason: input.freezeReason,
          revision: 1,
          createdAt: now,
          updatedAt: now,
        })
        .execute();
    } catch (error) {
      if (isUniqueConstraintViolation(error)) {
        throw duplicateAdoptError();
      }
      throw error;
    }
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
    try {
      await this.database()
        .connection()
        .query.updateTable(WEKNORA_INSTANCES)
        .set({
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
          catalogAppTypeSnapshot: patch.catalogAppTypeSnapshot,
          casdoorAppKeySnapshot: patch.casdoorAppKeySnapshot,
          writeFrozen: patch.writeFrozen,
          freezeReason: patch.freezeReason,
          revision: revision + 1,
          updatedAt: now,
        })
        .where('appCode', '=', appCode)
        .where('revision', '=', revision)
        .execute();
    } catch (error) {
      if (isUniqueConstraintViolation(error)) {
        throw duplicateAdoptError();
      }
      throw error;
    }
    const updated = await this.getByAppCode(appCode);
    if (!updated) {
      throw portalError(
        'NOT_FOUND',
        'WEKNORA_INSTANCE_NOT_FOUND',
        'The WeKnora instance was not found after save.',
      );
    }
    if (updated.revision !== revision + 1) {
      throw portalError(
        'ABORTED',
        'STALE_PREVIEW',
        'The WeKnora instance configuration was updated by another request. Reload and save again.',
      );
    }
    return updated;
  }

  public async insertCapabilityCheck(
    input: WeKnoraCapabilityCheckInsert,
  ): Promise<WeKnoraCapabilityCheckRecord> {
    const now = new Date();
    const id = randomUUID();
    await this.database()
      .connection()
      .query.insertInto(WEKNORA_CAPABILITY_CHECKS)
      .values({
        id,
        instanceId: input.instanceId,
        checkedAt: now,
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
    const record = await this.latestCapabilityCheck(input.instanceId);
    if (!record) {
      throw portalError(
        'INTERNAL',
        'WEKNORA_CHECK_SAVE_FAILED',
        'The capability check snapshot could not be read after save.',
      );
    }
    return record;
  }

  public async latestCapabilityCheck(
    instanceId: string,
  ): Promise<WeKnoraCapabilityCheckRecord | undefined> {
    const row = await this.database()
      .connection()
      .query.selectFrom(WEKNORA_CAPABILITY_CHECKS)
      .selectAll()
      .where('instanceId', '=', instanceId)
      .orderBy('checkedAt', 'desc')
      .executeTakeFirst();
    return row ? toCheck(row) : undefined;
  }
}

function duplicateAdoptError(): ReturnType<typeof portalError> {
  return portalError(
    'ALREADY_EXISTS',
    'WEKNORA_INSTANCE_ALREADY_ADOPTED',
    'This WeKnora deployment is already adopted. The same normalized URL or deployment key cannot be adopted twice.',
  );
}

function toInstance(row: Record<string, unknown>): WeKnoraInstanceRecord {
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
    catalogAppTypeSnapshot: str(row.catalogAppTypeSnapshot) || 'weknora',
    casdoorAppKeySnapshot: strOrNull(row.casdoorAppKeySnapshot),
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
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  if (typeof value === 'string' && value.length > 0) {
    try {
      const parsed = JSON.parse(value) as unknown;
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>)
        : {};
    } catch {
      return {};
    }
  }
  return {};
}

function asAccountMode(value: unknown): WeKnoraAccountControlMode {
  const text = str(value);
  return (WEKNORA_ACCOUNT_CONTROL_MODES as readonly string[]).includes(text)
    ? (text as WeKnoraAccountControlMode)
    : 'observe';
}
