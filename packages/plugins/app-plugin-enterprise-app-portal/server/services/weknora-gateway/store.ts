import { createHash, randomUUID } from 'node:crypto';

import {
  mutationDigest,
  mutationReceiptCollection,
  mutationRetryWindowMs,
} from '@nocobase/app-server/router';
import {
  isUniqueConstraintViolation,
  type DatabaseManager,
} from '@nocobase/db';

import { portalError } from '../../errors.js';

const LEASE_MS = 30_000;

export interface GatewayBindingRow {
  readonly id: string;
  readonly memberId: string;
  readonly gatewayScope: string;
  readonly subjectIdAtBind: string | null;
  readonly employeeNoAtBind: string;
  readonly emailAtBind: string;
  readonly userState: string | null;
  readonly sealedBusinessKey: string | null;
  readonly businessKeyVersion: number | null;
  readonly userRequestId: string | null;
  readonly userConfirmedAt: Date | null;
  readonly modelState: string | null;
  readonly confirmedDefaults: number | null;
  readonly libraryReady: boolean | null;
  readonly sourceKeyId: string | null;
  readonly sourceKeyStamp: string | null;
  readonly modelRequestId: string | null;
  readonly modelsConfirmedAt: Date | null;
  readonly lastAction: string | null;
  readonly lastResult: string | null;
  readonly reason: string | null;
  readonly lastRequestId: string | null;
  readonly pendingInputStamp: string | null;
  readonly leaseOwner: string | null;
  readonly leaseUntil: Date | null;
  readonly fence: number;
  readonly rev: number;
}

export interface GatewaySummary {
  readonly userState: string | null;
  readonly businessKeyStored: boolean;
  readonly modelState: string | null;
  readonly confirmedDefaults: number | null;
  readonly libraryReady: boolean;
  readonly needsReconfigure: boolean;
  readonly lastAction: string | null;
  readonly lastResult: string | null;
  readonly requestId: string | null;
  readonly confirmedAt: string | null;
}

function asDate(value: unknown): Date | null {
  if (value instanceof Date && !Number.isNaN(value.getTime())) return value;
  if (typeof value === 'string' || typeof value === 'number') {
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }
  return null;
}

function toRow(row: Record<string, unknown>): GatewayBindingRow {
  return {
    id: String(row.id),
    memberId: String(row.memberId),
    gatewayScope: String(row.gatewayScope),
    subjectIdAtBind:
      typeof row.subjectIdAtBind === 'string' ? row.subjectIdAtBind : null,
    employeeNoAtBind: String(row.employeeNoAtBind),
    emailAtBind: String(row.emailAtBind),
    userState: typeof row.userState === 'string' ? row.userState : null,
    sealedBusinessKey:
      typeof row.sealedBusinessKey === 'string' ? row.sealedBusinessKey : null,
    businessKeyVersion:
      typeof row.businessKeyVersion === 'number'
        ? row.businessKeyVersion
        : null,
    userRequestId:
      typeof row.userRequestId === 'string' ? row.userRequestId : null,
    userConfirmedAt: asDate(row.userConfirmedAt),
    modelState: typeof row.modelState === 'string' ? row.modelState : null,
    confirmedDefaults:
      typeof row.confirmedDefaults === 'number' ? row.confirmedDefaults : null,
    libraryReady:
      typeof row.libraryReady === 'boolean' ? row.libraryReady : null,
    sourceKeyId: typeof row.sourceKeyId === 'string' ? row.sourceKeyId : null,
    sourceKeyStamp:
      typeof row.sourceKeyStamp === 'string' ? row.sourceKeyStamp : null,
    modelRequestId:
      typeof row.modelRequestId === 'string' ? row.modelRequestId : null,
    modelsConfirmedAt: asDate(row.modelsConfirmedAt),
    lastAction: typeof row.lastAction === 'string' ? row.lastAction : null,
    lastResult: typeof row.lastResult === 'string' ? row.lastResult : null,
    reason: typeof row.reason === 'string' ? row.reason : null,
    lastRequestId:
      typeof row.lastRequestId === 'string' ? row.lastRequestId : null,
    pendingInputStamp:
      typeof row.pendingInputStamp === 'string' ? row.pendingInputStamp : null,
    leaseOwner: typeof row.leaseOwner === 'string' ? row.leaseOwner : null,
    leaseUntil: asDate(row.leaseUntil),
    fence: typeof row.fence === 'number' ? row.fence : 0,
    rev: typeof row.rev === 'number' ? row.rev : 1,
  };
}

export function sourceKeyStamp(input: {
  readonly id: string;
  readonly sealed: string;
}): string {
  return createHash('sha256')
    .update(`${input.id}:${input.sealed}`)
    .digest('hex');
}

export function toSummary(
  row: GatewayBindingRow | null,
  currentStamp: string | null,
): GatewaySummary {
  const needsReconfigure = Boolean(
    row?.modelState === 'MODELS_READY' &&
    row.sourceKeyStamp &&
    currentStamp &&
    row.sourceKeyStamp !== currentStamp,
  );
  const confirmed = row?.modelsConfirmedAt ?? row?.userConfirmedAt ?? null;
  return {
    userState: row?.userState ?? null,
    businessKeyStored: Boolean(row?.sealedBusinessKey),
    modelState: row?.modelState ?? null,
    confirmedDefaults: row?.confirmedDefaults ?? null,
    libraryReady: row?.libraryReady === true,
    needsReconfigure,
    lastAction: row?.lastAction ?? null,
    lastResult: row?.lastResult ?? null,
    requestId: row?.lastRequestId ?? null,
    confirmedAt: confirmed ? confirmed.toISOString() : null,
  };
}

export class WeKnoraGatewayStore {
  public constructor(private readonly database: () => DatabaseManager) {}

  public receiptId(action: string, actorId: string, idemKey: string): string {
    return mutationDigest([
      `enterpriseAppPortal.weknoraGateway.${action}.v1`,
      actorId,
      idemKey,
    ]);
  }

  public async claimReceipt(input: {
    readonly id: string;
    readonly digest: string;
  }): Promise<{ replayed: boolean; result: GatewaySummary | null }> {
    const existing = await this.readReceipt(input.id);
    if (existing) {
      if (existing.digest !== input.digest) {
        throw portalError(
          'ABORTED',
          'IDEMPOTENCY_CONFLICT',
          'This Idempotency-Key belongs to a different request.',
        );
      }
      if (existing.result) return { replayed: true, result: existing.result };
      throw portalError(
        'ABORTED',
        'RESOURCE_BUSY',
        'This Idempotency-Key is already being processed.',
      );
    }
    try {
      await this.database()
        .connection()
        .query.insertInto(mutationReceiptCollection)
        .values({
          id: input.id,
          digest: input.digest,
          result: null,
          expiresAt: new Date(Date.now() + mutationRetryWindowMs),
        })
        .execute();
      return { replayed: false, result: null };
    } catch (error) {
      if (!isUniqueConstraintViolation(error)) throw error;
      const raced = await this.readReceipt(input.id);
      if (raced?.result && raced.digest === input.digest) {
        return { replayed: true, result: raced.result };
      }
      throw portalError(
        'ABORTED',
        'RESOURCE_BUSY',
        'This Idempotency-Key is already being processed.',
      );
    }
  }

  public async finishReceipt(
    id: string,
    result: GatewaySummary,
  ): Promise<void> {
    await this.database()
      .connection()
      .query.updateTable(mutationReceiptCollection)
      .set({ result: JSON.stringify(result) })
      .where('id', '=', id)
      .execute();
  }

  public async failReceipt(id: string): Promise<void> {
    await this.database()
      .connection()
      .query.deleteFrom(mutationReceiptCollection)
      .where('id', '=', id)
      .execute();
  }

  public async load(
    memberId: string,
    gatewayScope: string,
  ): Promise<GatewayBindingRow | null> {
    const row = await this.database()
      .connection()
      .query.selectFrom('enterprisePortalWeKnoraGatewayBindings')
      .selectAll()
      .where('memberId', '=', memberId)
      .where('gatewayScope', '=', gatewayScope)
      .executeTakeFirst();
    return row ? toRow(row) : null;
  }

  public async listByScope(
    gatewayScope: string,
  ): Promise<readonly GatewayBindingRow[]> {
    const rows = await this.database()
      .connection()
      .query.selectFrom('enterprisePortalWeKnoraGatewayBindings')
      .selectAll()
      .where('gatewayScope', '=', gatewayScope)
      .execute();
    return rows.map((row) => toRow(row));
  }

  public async occupy(input: {
    readonly memberId: string;
    readonly gatewayScope: string;
    readonly subjectId: string;
    readonly employeeNo: string;
    readonly email: string;
    readonly owner: string;
  }): Promise<GatewayBindingRow> {
    const now = new Date();
    const existing = await this.load(input.memberId, input.gatewayScope);
    if (!existing) {
      try {
        await this.database()
          .connection()
          .query.insertInto('enterprisePortalWeKnoraGatewayBindings')
          .values({
            id: randomUUID(),
            memberId: input.memberId,
            gatewayScope: input.gatewayScope,
            subjectIdAtBind: input.subjectId,
            employeeNoAtBind: input.employeeNo,
            emailAtBind: input.email,
            userState: null,
            sealedBusinessKey: null,
            businessKeyVersion: null,
            userRequestId: null,
            userConfirmedAt: null,
            modelState: null,
            confirmedDefaults: null,
            libraryReady: null,
            sourceKeyId: null,
            sourceKeyStamp: null,
            modelRequestId: null,
            modelsConfirmedAt: null,
            lastAction: null,
            lastResult: null,
            reason: null,
            lastRequestId: null,
            pendingInputStamp: null,
            leaseOwner: input.owner,
            leaseUntil: new Date(now.getTime() + LEASE_MS),
            fence: 1,
            rev: 1,
            createdAt: now,
            updatedAt: now,
          })
          .execute();
      } catch (error) {
        if (!isUniqueConstraintViolation(error)) throw error;
      }
    }
    const current = await this.load(input.memberId, input.gatewayScope);
    if (!current) {
      throw portalError(
        'ABORTED',
        'RESOURCE_BUSY',
        'The gateway binding is being updated.',
      );
    }
    if (
      current.subjectIdAtBind &&
      current.subjectIdAtBind !== input.subjectId
    ) {
      throw portalError(
        'ABORTED',
        'USER_CONFLICT',
        'The stored gateway identity does not match the directory user.',
      );
    }
    const sameEmployee =
      current.employeeNoAtBind === input.employeeNo ||
      (current.employeeNoAtBind.toLowerCase() ===
        input.employeeNo.toLowerCase() &&
        !current.sealedBusinessKey &&
        current.userState !== 'USER_READY');
    if (!sameEmployee || current.emailAtBind !== input.email) {
      throw portalError(
        'ABORTED',
        'USER_CONFLICT',
        'The stored gateway employee snapshot does not match.',
      );
    }
    if (current.employeeNoAtBind !== input.employeeNo) {
      await this.database()
        .connection()
        .query.updateTable('enterprisePortalWeKnoraGatewayBindings')
        .set({
          employeeNoAtBind: input.employeeNo,
          updatedAt: now,
        })
        .where('id', '=', current.id)
        .execute();
    }
    const leaseExpired =
      !current.leaseUntil || current.leaseUntil.getTime() <= now.getTime();
    if (
      current.leaseOwner &&
      current.leaseOwner !== input.owner &&
      !leaseExpired
    ) {
      throw portalError(
        'ABORTED',
        'RESOURCE_BUSY',
        'The gateway binding is being updated.',
      );
    }
    if (current.leaseOwner === input.owner) return current;
    const updated = await this.database()
      .connection()
      .query.updateTable('enterprisePortalWeKnoraGatewayBindings')
      .set({
        leaseOwner: input.owner,
        leaseUntil: new Date(now.getTime() + LEASE_MS),
        fence: current.fence + 1,
        rev: current.rev + 1,
        updatedAt: now,
      })
      .where('id', '=', current.id)
      .where('fence', '=', current.fence)
      .execute();
    if ((updated.updatedCount ?? 0) !== 1) {
      throw portalError(
        'ABORTED',
        'RESOURCE_BUSY',
        'The gateway binding is being updated.',
      );
    }
    const occupied = await this.load(input.memberId, input.gatewayScope);
    if (!occupied) {
      throw portalError(
        'UNAVAILABLE',
        'KEY_PERSIST_UNCONFIRMED',
        'The gateway binding could not be read back.',
      );
    }
    return occupied;
  }

  public async saveEnsure(input: {
    readonly row: GatewayBindingRow;
    readonly owner: string;
    readonly sealed: string;
    readonly keyVersion: number;
    readonly requestId: string;
    readonly receiptId: string;
    readonly summary: GatewaySummary;
  }): Promise<void> {
    const now = new Date();
    await this.database().transaction(async (connection) => {
      const updated = await connection.query
        .updateTable('enterprisePortalWeKnoraGatewayBindings')
        .set({
          userState: 'USER_READY',
          sealedBusinessKey: input.sealed,
          businessKeyVersion: input.keyVersion,
          userRequestId: input.requestId,
          userConfirmedAt: now,
          lastAction: 'ensure',
          lastResult: 'CONFIRMED',
          reason: null,
          lastRequestId: input.requestId,
          pendingInputStamp: null,
          leaseOwner: null,
          leaseUntil: null,
          updatedAt: now,
        })
        .where('id', '=', input.row.id)
        .where('leaseOwner', '=', input.owner)
        .where('fence', '=', input.row.fence)
        .execute();
      if ((updated.updatedCount ?? 0) !== 1) {
        throw portalError(
          'UNAVAILABLE',
          'KEY_PERSIST_UNCONFIRMED',
          'The gateway user result could not be confirmed.',
        );
      }
      await connection.query
        .updateTable(mutationReceiptCollection)
        .set({ result: JSON.stringify(input.summary) })
        .where('id', '=', input.receiptId)
        .execute();
    });
  }

  public async saveModels(input: {
    readonly row: GatewayBindingRow;
    readonly owner: string;
    readonly requestId: string;
    readonly sourceKeyId: string;
    readonly sourceKeyStamp: string;
    readonly receiptId: string;
    readonly summary: GatewaySummary;
  }): Promise<void> {
    const now = new Date();
    await this.database().transaction(async (connection) => {
      const updated = await connection.query
        .updateTable('enterprisePortalWeKnoraGatewayBindings')
        .set({
          modelState: 'MODELS_READY',
          confirmedDefaults: 4,
          libraryReady: true,
          sourceKeyId: input.sourceKeyId,
          sourceKeyStamp: input.sourceKeyStamp,
          modelRequestId: input.requestId,
          modelsConfirmedAt: now,
          lastAction: 'models',
          lastResult: 'CONFIRMED',
          reason: null,
          lastRequestId: input.requestId,
          pendingInputStamp: null,
          leaseOwner: null,
          leaseUntil: null,
          updatedAt: now,
        })
        .where('id', '=', input.row.id)
        .where('leaseOwner', '=', input.owner)
        .where('fence', '=', input.row.fence)
        .execute();
      if ((updated.updatedCount ?? 0) !== 1) {
        throw portalError(
          'UNAVAILABLE',
          'KEY_PERSIST_UNCONFIRMED',
          'The gateway model result could not be confirmed.',
        );
      }
      await connection.query
        .updateTable(mutationReceiptCollection)
        .set({ result: JSON.stringify(input.summary) })
        .where('id', '=', input.receiptId)
        .execute();
    });
  }

  public async markAttempt(input: {
    readonly row: GatewayBindingRow;
    readonly owner: string;
    readonly action: string;
    readonly result: string;
    readonly reason: string | null;
    readonly requestId: string | null;
  }): Promise<void> {
    await this.database()
      .connection()
      .query.updateTable('enterprisePortalWeKnoraGatewayBindings')
      .set({
        lastAction: input.action,
        lastResult: input.result,
        reason: input.reason,
        lastRequestId: input.requestId,
        leaseOwner: null,
        leaseUntil: null,
        updatedAt: new Date(),
      })
      .where('id', '=', input.row.id)
      .where('leaseOwner', '=', input.owner)
      .where('fence', '=', input.row.fence)
      .execute();
  }

  private async readReceipt(
    id: string,
  ): Promise<{ digest: string; result: GatewaySummary | null } | null> {
    const row = await this.database()
      .connection()
      .query.selectFrom(mutationReceiptCollection)
      .selectAll()
      .where('id', '=', id)
      .executeTakeFirst();
    if (!row) return null;
    const expiresAt = asDate(row.expiresAt);
    if (expiresAt && expiresAt.getTime() <= Date.now()) return null;
    let result: GatewaySummary | null = null;
    const raw =
      typeof row.result === 'string'
        ? (() => {
            try {
              return JSON.parse(row.result) as unknown;
            } catch {
              return null;
            }
          })()
        : row.result;
    if (raw && typeof raw === 'object') {
      result = raw as GatewaySummary;
    }
    return { digest: String(row.digest), result };
  }
}
