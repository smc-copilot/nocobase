import { randomUUID } from 'node:crypto';

import {
  isUniqueConstraintViolation,
  type DatabaseConnection,
  type DatabaseManager,
} from '@nocobase/db';

import { payloadHash } from '../hash.js';
import {
  readJson,
  text,
  textOrNull,
  toDate,
  toDateOrNull,
  toInt,
  writeJson,
} from '../rows.js';
import { tables } from '../tables.js';
import type {
  RuntimeWritebackDraft,
  RuntimeWritebackPayload,
} from './runtime-snapshot.js';
import { redactWriteback, writebackIdentity } from './runtime-snapshot.js';

const BACKOFF_BASE_MS = 5_000;
const BACKOFF_CAP_MS = 5 * 60_000;
const DEFAULT_MAX_ATTEMPTS = 8;

const TERMINAL_REASONS = new Set([
  'RUNTIME_EVENT_STALE',
  'IDENTITY_HUB_DEPLOYMENT_APP_MISMATCH',
  'IDENTITY_HUB_DEPLOYMENT_NOT_FOUND',
  'HUB_BRIDGE_REJECTED',
  'HUB_WRITEBACK_REJECTED',
]);

export type OutboxStatus = 'pending' | 'delivered' | 'failed';

export interface OutboxRecord {
  readonly outboxId: string;
  readonly operationId: string;
  readonly bindingId: string;
  readonly hubDeploymentId: string;
  readonly eventType: string;
  readonly eventSequence: number;
  readonly payload: RuntimeWritebackPayload;
  readonly payloadHash: string;
  readonly status: OutboxStatus;
  readonly attempt: number;
  readonly nextAttemptAt: Date | null;
  readonly lastError: string | null;
  readonly createdAt: Date;
  readonly deliveredAt: Date | null;
}

export interface HubWritebackPort {
  writeRuntime(
    payload: RuntimeWritebackPayload,
    traceId: string,
  ): Promise<void>;
}

/**
 * Stores a Hub runtime snapshot in the caller's transaction, then delivers
 * it with backoff. A dead letter stays `failed` until `redeliver`.
 */
export class HubSyncOutbox {
  private readonly now: () => Date;
  private readonly ids: () => string;
  private readonly maxAttempts: number;

  public constructor(
    private readonly options: {
      readonly database: DatabaseManager;
      readonly writer?: HubWritebackPort;
      readonly now?: () => Date;
      readonly ids?: () => string;
      readonly maxAttempts?: number;
    },
  ) {
    this.now = options.now ?? (() => new Date());
    this.ids = options.ids ?? randomUUID;
    this.maxAttempts = options.maxAttempts ?? DEFAULT_MAX_ATTEMPTS;
  }

  /**
   * Inserts the snapshot on `connection`. The caller commits it with the
   * operation update. The same payload hash returns the existing row.
   */
  public async enqueue(
    connection: DatabaseConnection,
    draft: RuntimeWritebackDraft,
  ): Promise<OutboxRecord> {
    const safe = redactWriteback(draft);
    const hash = payloadHash(writebackIdentity(safe));
    const existing = await this.findByHash(connection, hash);
    if (existing) return existing;
    const eventSequence =
      (await this.maxSequence(connection, safe.operationId)) + 1;
    const payload: RuntimeWritebackPayload = { ...safe, eventSequence };
    const outboxId = this.ids();
    const createdAt = this.now();
    try {
      await connection.query
        .insertInto(tables.outbox)
        .values({
          outboxId,
          operationId: safe.operationId,
          bindingId: safe.bindingId,
          hubDeploymentId: safe.hubDeploymentId,
          eventType: safe.eventType,
          eventSequence,
          payload: writeJson(payload),
          payloadHash: hash,
          status: 'pending',
          attempt: 0,
          nextAttemptAt: null,
          lastError: null,
          createdAt,
          deliveredAt: null,
        })
        .execute();
    } catch (error) {
      if (!isUniqueConstraintViolation(error)) throw error;
      const raced = await this.findByHash(connection, hash);
      if (raced) return raced;
      throw error;
    }
    return (
      (await this.findById(connection, outboxId)) ?? {
        outboxId,
        operationId: safe.operationId,
        bindingId: safe.bindingId,
        hubDeploymentId: safe.hubDeploymentId,
        eventType: safe.eventType,
        eventSequence,
        payload,
        payloadHash: hash,
        status: 'pending',
        attempt: 0,
        nextAttemptAt: null,
        lastError: null,
        createdAt,
        deliveredAt: null,
      }
    );
  }

  /** Delivers due pending rows. A missing writer leaves them pending. */
  public async deliverDue(limit = 20): Promise<{
    readonly attempted: number;
    readonly delivered: number;
  }> {
    const now = this.now();
    const rows = await this.options.database
      .connection()
      .query.selectFrom(tables.outbox)
      .selectAll()
      .where('status', '=', 'pending')
      .orderBy('createdAt', 'asc')
      .limit(limit)
      .execute();
    let attempted = 0;
    let delivered = 0;
    for (const row of rows) {
      const record = decode(row);
      if (
        record.nextAttemptAt &&
        record.nextAttemptAt.getTime() > now.getTime()
      ) {
        continue;
      }
      attempted += 1;
      const result = await this.deliverRecord(record, false);
      if (result.status === 'delivered') delivered += 1;
    }
    return { attempted, delivered };
  }

  /**
   * Puts a dead letter back to pending and tries once, even past the
   * attempt cap. A row that is already delivered is returned as stored.
   */
  public async redeliver(outboxId: string): Promise<OutboxRecord> {
    const current = await this.findById(
      this.options.database.connection(),
      outboxId,
    );
    if (!current) {
      throw new Error(`Outbox row ${outboxId} was not found.`);
    }
    if (current.status === 'delivered') return current;
    await this.options.database
      .connection()
      .query.updateTable(tables.outbox)
      .set({
        status: 'pending',
        nextAttemptAt: this.now(),
        lastError: null,
      })
      .where('outboxId', '=', outboxId)
      .execute();
    const pending = await this.findById(
      this.options.database.connection(),
      outboxId,
    );
    return this.deliverRecord(pending ?? current, true);
  }

  private async deliverRecord(
    record: OutboxRecord,
    manual: boolean,
  ): Promise<OutboxRecord> {
    const writer = this.options.writer;
    const attempt = record.attempt + 1;
    if (!writer) {
      return this.mark(record.outboxId, {
        status: 'pending',
        attempt,
        lastError: 'HUB_BRIDGE_NOT_CONFIGURED',
        nextAttemptAt: new Date(this.now().getTime() + this.delay(attempt)),
        deliveredAt: null,
      });
    }
    try {
      await writer.writeRuntime(record.payload, `outbox-${record.outboxId}`);
      return this.mark(record.outboxId, {
        status: 'delivered',
        attempt,
        lastError: null,
        nextAttemptAt: null,
        deliveredAt: this.now(),
      });
    } catch (error) {
      const reason = reasonOf(error);
      const dead =
        TERMINAL_REASONS.has(reason) ||
        (!manual && attempt >= this.maxAttempts);
      return this.mark(record.outboxId, {
        status: dead ? 'failed' : 'pending',
        attempt,
        lastError: reason,
        nextAttemptAt: dead
          ? null
          : new Date(this.now().getTime() + this.delay(attempt)),
        deliveredAt: null,
      });
    }
  }

  private delay(attempt: number): number {
    return Math.min(
      BACKOFF_CAP_MS,
      BACKOFF_BASE_MS * 2 ** Math.max(0, attempt - 1),
    );
  }

  private async mark(
    outboxId: string,
    patch: {
      status: OutboxStatus;
      attempt: number;
      lastError: string | null;
      nextAttemptAt: Date | null;
      deliveredAt: Date | null;
    },
  ): Promise<OutboxRecord> {
    await this.options.database
      .connection()
      .query.updateTable(tables.outbox)
      .set(patch)
      .where('outboxId', '=', outboxId)
      .execute();
    const saved = await this.findById(
      this.options.database.connection(),
      outboxId,
    );
    if (!saved) throw new Error(`Outbox row ${outboxId} was not found.`);
    return saved;
  }

  private async maxSequence(
    connection: DatabaseConnection,
    operationId: string,
  ): Promise<number> {
    const rows = await connection.query
      .selectFrom(tables.outbox)
      .select(['eventSequence'])
      .where('operationId', '=', operationId)
      .execute();
    return rows.reduce(
      (max, row) => Math.max(max, toInt(row.eventSequence)),
      0,
    );
  }

  private async findByHash(
    connection: DatabaseConnection,
    hash: string,
  ): Promise<OutboxRecord | null> {
    const row = await connection.query
      .selectFrom(tables.outbox)
      .selectAll()
      .where('payloadHash', '=', hash)
      .executeTakeFirst();
    return row ? decode(row) : null;
  }

  private async findById(
    connection: DatabaseConnection,
    outboxId: string,
  ): Promise<OutboxRecord | null> {
    const row = await connection.query
      .selectFrom(tables.outbox)
      .selectAll()
      .where('outboxId', '=', outboxId)
      .executeTakeFirst();
    return row ? decode(row) : null;
  }
}

function reasonOf(error: unknown): string {
  if (
    error &&
    typeof error === 'object' &&
    'reason' in error &&
    typeof error.reason === 'string' &&
    error.reason.length > 0 &&
    error.reason.length <= 128
  ) {
    return error.reason;
  }
  return 'HUB_BRIDGE_UNAVAILABLE';
}

function decode(row: Record<string, unknown>): OutboxRecord {
  const status = text(row.status);
  return {
    outboxId: text(row.outboxId),
    operationId: text(row.operationId),
    bindingId: text(row.bindingId),
    hubDeploymentId: text(row.hubDeploymentId),
    eventType: text(row.eventType),
    eventSequence: toInt(row.eventSequence),
    payload: readJson<RuntimeWritebackPayload>(row.payload, {
      appId: '',
      bindingId: text(row.bindingId),
      hubDeploymentId: text(row.hubDeploymentId),
      operationId: text(row.operationId),
      operationRevision: 0,
      operationType: '',
      operationOutcome: 'needsReview',
      runtimeStatus: 'unknown',
      releaseId: null,
      releasesDeploymentId: null,
      hostId: null,
      version: null,
      observedAt: '',
      applyCurrentRelease: false,
      errorCode: null,
      errorMessage: null,
      eventType: text(row.eventType),
      eventSequence: toInt(row.eventSequence),
    }),
    payloadHash: text(row.payloadHash),
    status: status === 'delivered' || status === 'failed' ? status : 'pending',
    attempt: toInt(row.attempt),
    nextAttemptAt: toDateOrNull(row.nextAttemptAt),
    lastError: textOrNull(row.lastError),
    createdAt: toDate(row.createdAt),
    deliveredAt: toDateOrNull(row.deliveredAt),
  };
}
