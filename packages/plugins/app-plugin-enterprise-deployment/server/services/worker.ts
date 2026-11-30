import type { DatabaseManager } from '@nocobase/db';
import type { ReleasesEvent } from '@nocobase/app-plugin-releases/server';

import { text } from '../rows.js';
import { tables } from '../tables.js';
import { selectDueRows } from './due-scan.js';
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
  private readonly batchSize: number;

  public constructor(
    private readonly options: {
      readonly database: DatabaseManager;
      readonly executor: DeploymentExecutor;
      readonly outbox?: HubSyncOutbox;
      readonly now?: () => Date;
      readonly intervalMs?: number;
      /** How many due operations one tick claims. */
      readonly batchSize?: number;
    },
  ) {
    this.now = options.now ?? (() => new Date());
    this.intervalMs = options.intervalMs ?? 5_000;
    this.batchSize = options.batchSize ?? 20;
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
    const rows = await selectDueRows(this.options.database, {
      table: tables.operations,
      columns: ['operationId'],
      statusColumn: 'state',
      statusValues: SCAN_STATES,
      dueColumns: ['nextAttemptAt', 'leaseExpiresAt'],
      orderBy: ['createdAt', 'operationId'],
      limit: this.batchSize,
      now: this.now(),
    });
    return rows.map((row) => text(row.operationId));
  }
}
