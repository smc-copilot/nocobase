import { portalError } from '../../errors.js';
import type { WeKnoraInstanceRecord } from './instance-store.js';

export interface WeKnoraWriteLease {
  readonly instanceId: string;
  readonly release: () => void;
}

/**
 * Blocks new remote writes when management is off or the instance is frozen.
 * Does not change Casdoor grants or application launch.
 */
export class WeKnoraWriteGuard {
  private readonly inflight = new Map<string, number>();

  public constructor(private readonly maxWriteTasksPerInstance: () => number) {}

  public assertRemoteWriteAllowed(instance: WeKnoraInstanceRecord): void {
    if (!instance.managementEnabled) {
      throw portalError(
        'FAILED_PRECONDITION',
        'WEKNORA_MANAGEMENT_DISABLED',
        'WeKnora management writes are disabled for this instance. Existing Casdoor grants and application launch are unchanged.',
      );
    }
    if (instance.writeFrozen) {
      throw portalError(
        'FAILED_PRECONDITION',
        'WEKNORA_INSTANCE_FROZEN',
        instance.freezeReason
          ? `WeKnora management writes are frozen (${instance.freezeReason}). Confirm the same logical instance before continuing.`
          : 'WeKnora management writes are frozen until the same logical instance is confirmed.',
      );
    }
  }

  public beginRemoteWrite(instance: WeKnoraInstanceRecord): WeKnoraWriteLease {
    this.assertRemoteWriteAllowed(instance);
    const current = this.inflight.get(instance.id) ?? 0;
    const max = this.maxWriteTasksPerInstance();
    if (current >= max) {
      throw portalError(
        'RESOURCE_EXHAUSTED',
        'WEKNORA_WRITE_CONCURRENCY_LIMIT',
        `This instance already has ${max} remote write tasks in flight.`,
      );
    }
    this.inflight.set(instance.id, current + 1);
    let released = false;
    return {
      instanceId: instance.id,
      release: () => {
        if (released) return;
        released = true;
        const next = (this.inflight.get(instance.id) ?? 1) - 1;
        if (next <= 0) this.inflight.delete(instance.id);
        else this.inflight.set(instance.id, next);
      },
    };
  }

  public inflightCount(instanceId: string): number {
    return this.inflight.get(instanceId) ?? 0;
  }
}
