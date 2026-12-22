import { randomUUID } from 'node:crypto';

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
import type { MemberIdentity } from '../member-initialization/identity.js';

const LEASE_MS = 30_000;
const ISSUE_OPERATION = 'enterpriseAppPortal.newApi.issue.v1';

export type IssueAction = 'CREATE' | 'REUSE';

export interface IssueMemberKeyResult {
  readonly state: 'VERIFIED';
  readonly action: IssueAction;
  readonly gatewayId: string;
}

export interface ModelKeyRow {
  readonly id: string;
  readonly memberId: string;
  readonly gatewayId: string;
  readonly issuanceId: string;
  readonly tokenName: string;
  readonly group: string | null;
  readonly externalTokenId: string | null;
  readonly sealed: string | null;
  readonly keyVersion: number;
  readonly state: string;
  readonly catalog: readonly string[];
  readonly leaseOwner: string | null;
  readonly leaseUntil: Date | null;
  readonly fence: number;
  readonly rev: number;
}

export interface ReceiptClaim {
  readonly id: string;
  readonly digest: string;
  readonly replayed: boolean;
  readonly result: IssueMemberKeyResult | null;
}

function asDate(value: unknown): Date | null {
  if (value instanceof Date && !Number.isNaN(value.getTime())) return value;
  if (typeof value === 'string' || typeof value === 'number') {
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }
  return null;
}

function parseCatalog(value: unknown): readonly string[] {
  if (Array.isArray(value)) {
    return value.filter((item): item is string => typeof item === 'string');
  }
  if (typeof value !== 'string' || value.length === 0) return [];
  try {
    const parsed: unknown = JSON.parse(value);
    return Array.isArray(parsed)
      ? parsed.filter((item): item is string => typeof item === 'string')
      : [];
  } catch {
    return [];
  }
}

function parseReceipt(value: unknown): IssueMemberKeyResult | null {
  const raw =
    typeof value === 'string'
      ? (() => {
          try {
            return JSON.parse(value) as unknown;
          } catch {
            return null;
          }
        })()
      : value;
  if (!raw || typeof raw !== 'object') return null;
  const record = raw as Record<string, unknown>;
  if (
    record.state === 'VERIFIED' &&
    (record.action === 'CREATE' || record.action === 'REUSE') &&
    typeof record.gatewayId === 'string'
  ) {
    return {
      state: 'VERIFIED',
      action: record.action,
      gatewayId: record.gatewayId,
    };
  }
  return null;
}

function toKeyRow(row: Record<string, unknown>): ModelKeyRow {
  return {
    id: String(row.id),
    memberId: String(row.memberId),
    gatewayId: String(row.gatewayId),
    issuanceId: String(row.issuanceId),
    tokenName: String(row.tokenName),
    group: typeof row.group === 'string' ? row.group : null,
    externalTokenId:
      typeof row.externalTokenId === 'string' ? row.externalTokenId : null,
    sealed: typeof row.sealed === 'string' ? row.sealed : null,
    keyVersion: typeof row.keyVersion === 'number' ? row.keyVersion : 1,
    state: String(row.state),
    catalog: parseCatalog(row.catalog),
    leaseOwner: typeof row.leaseOwner === 'string' ? row.leaseOwner : null,
    leaseUntil: asDate(row.leaseUntil),
    fence: typeof row.fence === 'number' ? row.fence : 0,
    rev: typeof row.rev === 'number' ? row.rev : 1,
  };
}

export class MemberKeyStore {
  public constructor(private readonly database: () => DatabaseManager) {}

  public receiptId(actorId: string, idemKey: string): string {
    return mutationDigest([ISSUE_OPERATION, actorId, idemKey]);
  }

  public requestDigest(input: {
    readonly locator: string;
    readonly subjectId: string;
    readonly gatewayId: string;
  }): string {
    return mutationDigest(input);
  }

  public async readReceipt(
    id: string,
  ): Promise<{ digest: string; result: IssueMemberKeyResult | null } | null> {
    const row = await this.database()
      .connection()
      .query.selectFrom(mutationReceiptCollection)
      .selectAll()
      .where('id', '=', id)
      .executeTakeFirst();
    if (!row) return null;
    const expiresAt = asDate(row.expiresAt);
    if (expiresAt && expiresAt.getTime() <= Date.now()) return null;
    return {
      digest: String(row.digest),
      result: parseReceipt(row.result),
    };
  }

  public async claimReceipt(input: {
    readonly id: string;
    readonly digest: string;
  }): Promise<ReceiptClaim> {
    const existing = await this.readReceipt(input.id);
    if (existing) {
      if (existing.digest !== input.digest) {
        throw portalError(
          'ABORTED',
          'IDEMPOTENCY_CONFLICT',
          'This Idempotency-Key belongs to a different request.',
        );
      }
      if (existing.result) {
        return {
          id: input.id,
          digest: input.digest,
          replayed: true,
          result: existing.result,
        };
      }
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
      return {
        id: input.id,
        digest: input.digest,
        replayed: false,
        result: null,
      };
    } catch (error) {
      if (!isUniqueConstraintViolation(error)) throw error;
      const raced = await this.readReceipt(input.id);
      if (!raced) {
        throw portalError(
          'ABORTED',
          'RESOURCE_BUSY',
          'This Idempotency-Key is already being processed.',
        );
      }
      if (raced.digest !== input.digest) {
        throw portalError(
          'ABORTED',
          'IDEMPOTENCY_CONFLICT',
          'This Idempotency-Key belongs to a different request.',
        );
      }
      if (raced.result) {
        return {
          id: input.id,
          digest: input.digest,
          replayed: true,
          result: raced.result,
        };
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
    result: IssueMemberKeyResult,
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

  public async locateMember(
    org: string,
    identity: MemberIdentity,
  ): Promise<{ id: string; subjectId: string | null }> {
    const query = this.database().connection().query;
    const existing = await query
      .selectFrom('enterprisePortalMembers')
      .select(['id', 'subjectId'])
      .where('issuer', '=', 'casdoor')
      .where('org', '=', org)
      .where('locator', '=', identity.locator)
      .executeTakeFirst();
    if (existing) {
      const subjectId =
        typeof existing.subjectId === 'string' ? existing.subjectId : null;
      if (subjectId && identity.subjectId && subjectId !== identity.subjectId) {
        throw portalError(
          'ABORTED',
          'USER_CONFLICT',
          'The stored member identity does not match the directory user.',
        );
      }
      return { id: String(existing.id), subjectId };
    }
    const id = randomUUID();
    const now = new Date();
    try {
      await query
        .insertInto('enterprisePortalMembers')
        .values({
          id,
          issuer: 'casdoor',
          org,
          locator: identity.locator,
          subjectId: identity.subjectId,
          personId: null,
          employeeNo: identity.employeeNo,
          email: identity.email,
          displayName: identity.displayName,
          identity: identity.identity,
          leaseOwner: null,
          leaseUntil: null,
          fence: 0,
          rev: 1,
          createdAt: now,
          updatedAt: now,
        })
        .execute();
      return { id, subjectId: identity.subjectId };
    } catch (error) {
      if (!isUniqueConstraintViolation(error)) throw error;
      const raced = await query
        .selectFrom('enterprisePortalMembers')
        .select(['id', 'subjectId'])
        .where('issuer', '=', 'casdoor')
        .where('org', '=', org)
        .where('locator', '=', identity.locator)
        .executeTakeFirst();
      if (!raced) throw error;
      const subjectId =
        typeof raced.subjectId === 'string' ? raced.subjectId : null;
      if (subjectId && identity.subjectId && subjectId !== identity.subjectId) {
        throw portalError(
          'ABORTED',
          'USER_CONFLICT',
          'The stored member identity does not match the directory user.',
        );
      }
      return { id: String(raced.id), subjectId };
    }
  }

  public async loadKey(
    memberId: string,
    gatewayId: string,
  ): Promise<ModelKeyRow | null> {
    const row = await this.database()
      .connection()
      .query.selectFrom('enterprisePortalMemberModelKeys')
      .selectAll()
      .where('memberId', '=', memberId)
      .where('gatewayId', '=', gatewayId)
      .executeTakeFirst();
    return row ? toKeyRow(row) : null;
  }

  public async findOwnerConflicts(input: {
    readonly memberId: string;
    readonly gatewayId: string;
    readonly tokenName: string;
    readonly externalTokenId?: string | null;
  }): Promise<boolean> {
    const rows = await this.database()
      .connection()
      .query.selectFrom('enterprisePortalMemberModelKeys')
      .select(['memberId', 'tokenName', 'externalTokenId'])
      .where('gatewayId', '=', input.gatewayId)
      .execute();
    return rows.some((row) => {
      if (String(row.memberId) === input.memberId) return false;
      if (String(row.tokenName) === input.tokenName) return true;
      return Boolean(
        input.externalTokenId &&
        typeof row.externalTokenId === 'string' &&
        row.externalTokenId === input.externalTokenId,
      );
    });
  }

  public async occupy(input: {
    readonly memberId: string;
    readonly gatewayId: string;
    readonly tokenName: string;
    readonly owner: string;
  }): Promise<ModelKeyRow> {
    const now = new Date();
    const leaseUntil = new Date(now.getTime() + LEASE_MS);
    const existing = await this.loadKey(input.memberId, input.gatewayId);
    if (!existing) {
      const id = randomUUID();
      try {
        await this.database()
          .connection()
          .query.insertInto('enterprisePortalMemberModelKeys')
          .values({
            id,
            memberId: input.memberId,
            gatewayId: input.gatewayId,
            issuanceId: randomUUID(),
            tokenName: input.tokenName,
            group: null,
            externalTokenId: null,
            sealed: null,
            keyVersion: 1,
            state: 'ISSUING',
            catalog: '[]',
            checkedAt: now,
            roleMap: null,
            leaseOwner: input.owner,
            leaseUntil,
            fence: 1,
            rev: 1,
            createdAt: now,
            updatedAt: now,
          })
          .execute();
        const created = await this.loadKey(input.memberId, input.gatewayId);
        if (!created) {
          throw portalError(
            'UNAVAILABLE',
            'KEY_PERSIST_UNCONFIRMED',
            'The model key placeholder could not be read back.',
          );
        }
        return created;
      } catch (error) {
        if (!isUniqueConstraintViolation(error)) throw error;
      }
    }
    const current =
      existing ?? (await this.loadKey(input.memberId, input.gatewayId));
    if (!current) {
      throw portalError(
        'ABORTED',
        'RESOURCE_BUSY',
        'The model key is being issued.',
      );
    }
    if (current.state === 'VERIFIED') return current;
    const leaseExpired =
      !current.leaseUntil || current.leaseUntil.getTime() <= now.getTime();
    const canTake =
      current.leaseOwner === input.owner ||
      leaseExpired ||
      current.leaseOwner === null;
    if (!canTake) {
      throw portalError(
        'ABORTED',
        'RESOURCE_BUSY',
        'The model key is being issued.',
      );
    }
    if (
      current.state !== 'ISSUING' &&
      current.state !== 'SUBMITTED' &&
      current.state !== 'UNKNOWN' &&
      current.state !== 'SECRET_UNAVAILABLE'
    ) {
      throw portalError(
        'ABORTED',
        'RESOURCE_BUSY',
        'The model key is being issued.',
      );
    }
    const nextFence = current.fence + 1;
    const updated = await this.database()
      .connection()
      .query.updateTable('enterprisePortalMemberModelKeys')
      .set({
        leaseOwner: input.owner,
        leaseUntil,
        fence: nextFence,
        rev: current.rev + 1,
        updatedAt: now,
      })
      .where('id', '=', current.id)
      .where('fence', '=', current.fence)
      .where('state', '=', current.state)
      .execute();
    if ((updated.updatedCount ?? 0) !== 1) {
      throw portalError(
        'ABORTED',
        'RESOURCE_BUSY',
        'The model key is being issued.',
      );
    }
    const occupied = await this.loadKey(input.memberId, input.gatewayId);
    if (!occupied) {
      throw portalError(
        'UNAVAILABLE',
        'KEY_PERSIST_UNCONFIRMED',
        'The model key placeholder could not be read back.',
      );
    }
    return occupied;
  }

  public async markSubmitted(
    row: ModelKeyRow,
    owner: string,
  ): Promise<boolean> {
    const updated = await this.database()
      .connection()
      .query.updateTable('enterprisePortalMemberModelKeys')
      .set({
        state: 'SUBMITTED',
        updatedAt: new Date(),
      })
      .where('id', '=', row.id)
      .where('leaseOwner', '=', owner)
      .where('fence', '=', row.fence)
      .where('state', '=', 'ISSUING')
      .execute();
    return (updated.updatedCount ?? 0) === 1;
  }

  public async markUnresolved(
    row: ModelKeyRow,
    owner: string,
    state: 'UNKNOWN' | 'SECRET_UNAVAILABLE',
    externalTokenId: string | null,
  ): Promise<void> {
    await this.database()
      .connection()
      .query.updateTable('enterprisePortalMemberModelKeys')
      .set({
        state,
        externalTokenId,
        updatedAt: new Date(),
      })
      .where('id', '=', row.id)
      .where('leaseOwner', '=', owner)
      .where('fence', '=', row.fence)
      .execute();
  }

  public async commitVerified(input: {
    readonly row: ModelKeyRow;
    readonly owner: string;
    readonly tokenName: string;
    readonly group: string;
    readonly externalTokenId: string;
    readonly sealed: string;
    readonly keyVersion: number;
    readonly catalog: readonly string[];
    readonly receiptId: string;
    readonly result: IssueMemberKeyResult;
  }): Promise<ModelKeyRow> {
    const now = new Date();
    await this.database().transaction(async (connection) => {
      const updated = await connection.query
        .updateTable('enterprisePortalMemberModelKeys')
        .set({
          tokenName: input.tokenName,
          group: input.group,
          externalTokenId: input.externalTokenId,
          sealed: input.sealed,
          keyVersion: input.keyVersion,
          state: 'VERIFIED',
          catalog: JSON.stringify(input.catalog),
          checkedAt: now,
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
          'The model key write could not be confirmed.',
        );
      }
      await connection.query
        .updateTable(mutationReceiptCollection)
        .set({ result: JSON.stringify(input.result) })
        .where('id', '=', input.receiptId)
        .execute();
    });
    const stored = await this.loadKey(input.row.memberId, input.row.gatewayId);
    if (
      !stored ||
      stored.state !== 'VERIFIED' ||
      stored.externalTokenId !== input.externalTokenId ||
      !stored.sealed
    ) {
      throw portalError(
        'UNAVAILABLE',
        'KEY_PERSIST_UNCONFIRMED',
        'The model key write could not be confirmed.',
      );
    }
    return stored;
  }
}
