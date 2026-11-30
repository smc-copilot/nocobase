import type { DatabaseManager } from '@nocobase/db';
import type { ReleasesEvent } from '@nocobase/app-plugin-releases/server';

import { toDateOrNull } from '../rows.js';
import { text } from '../rows.js';
import { tables } from '../tables.js';
import { DeploymentExecutor, signalFromReleasesEvent } from './executor.js';
import type { HubSyncOutbox } from './outbox.js';

const SCAN_STATES = [
  'pending',
  'running',
  'waitingApproval',
  'needsReview',
] as const;

/**
 * Scans due operations and recovers them after a restart. A database lease
 * keeps two workers from executing the same operation.
 */
export class DeploymentWorker {
  private timer: ReturnType<typeof setInterval> | undefined;
  private unsubscribe: (() => void) | undefined;
  private started = false;
  private scanning = false;
  private readonly now: () => Date;
  private readonly intervalMs: number;

  public constructor(
    private readonly options: {
      readonly database: DatabaseManager;
      readonly executor: DeploymentExecutor;
      readonly outbox?: HubSyncOutbox;
      readonly now?: () => Date;
      readonly intervalMs?: number;
    },
  ) {
    this.now = options.now ?? (() => new Date());
    this.intervalMs = options.intervalMs ?? 5_000;
  }

  public start(events?: {
    subscribe(
      listener: (event: ReleasesEvent) => void | Promise<void>,
    ): () => void;
  }): void {
    if (this.started) return;
    this.started = true;
    if (events) {
      this.unsubscribe = events.subscribe((event) => {
        const signal = signalFromReleasesEvent(event);
        if (!signal) return;
        void this.options.executor.applySignal(signal).catch(() => undefined);
      });
    }
    void this.bootstrap();
    this.timer = setInterval(() => {
      void this.tick();
    }, this.intervalMs);
    this.timer.unref?.();
  }

  public stop(): void {
    this.started = false;
    this.unsubscribe?.();
    this.unsubscribe = undefined;
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }

  /**
   * Startup reconciliation: correct unfinished operations from Releases,
   * then retry Hub writeback. A running release that is still in progress
   * stays running.
   */
  private async bootstrap(): Promise<void> {
    await this.options.executor.reconcileOutstanding().catch(() => undefined);
    await this.options.outbox?.deliverDue().catch(() => undefined);
    await this.tick();
  }

  /** Claims every due operation once. Returns how many it tried. */
  public async tick(): Promise<number> {
    if (this.scanning) return 0;
    this.scanning = true;
    try {
      const due = await this.due();
      for (const operationId of due) {
        await this.options.executor.execute(operationId).catch(() => undefined);
      }
      await this.options.outbox?.deliverDue().catch(() => undefined);
      return due.length;
    } finally {
      this.scanning = false;
    }
  }

  private async due(): Promise<string[]> {
    const now = this.now();
    const rows = await this.options.database
      .connection()
      .query.selectFrom(tables.operations)
      .select(['operationId', 'nextAttemptAt', 'leaseExpiresAt'])
      .where('state', 'in', [...SCAN_STATES])
      .orderBy('createdAt', 'asc')
      .limit(20)
      .execute();
    const ids: string[] = [];
    for (const row of rows) {
      const nextAttemptAt = toDateOrNull(row.nextAttemptAt);
      const leaseExpiresAt = toDateOrNull(row.leaseExpiresAt);
      if (nextAttemptAt && nextAttemptAt.getTime() > now.getTime()) continue;
      if (leaseExpiresAt && leaseExpiresAt.getTime() > now.getTime()) continue;
      ids.push(text(row.operationId));
    }
    return ids;
  }
}
