import { randomUUID } from 'node:crypto';

import type { DatabaseManager } from '@nocobase/db';

import type { ResolvedEnterpriseIdentityConfig } from '../config.js';
import {
  acknowledgePolicy,
  fetchPolicySync,
  type HubPolicySnapshot,
} from '../hub/policy-client.js';
import { tables } from '../tables.js';

const FORBIDDEN_SETS = new Set(['root', 'unrestricted']);

export interface PolicyApplyResult {
  readonly pulled: boolean;
  readonly applied: number;
  readonly revoked: number;
  readonly skipped: number;
  readonly acknowledged: boolean;
}

/**
 * Projects Hub roles onto native Permission Sets. Membership is not a grant.
 * Grants this module did not create are left alone. `root` is never assigned.
 */
export class PolicyProjectionService {
  public constructor(
    private readonly database: () => DatabaseManager,
    private readonly fetchImpl: typeof fetch,
    private readonly now: () => Date = () => new Date(),
  ) {}

  public async applyForUser(input: {
    readonly config: ResolvedEnterpriseIdentityConfig;
    readonly localUserId: string;
    readonly personId: string;
  }): Promise<PolicyApplyResult> {
    const sync = await fetchPolicySync(
      {
        identityHubUrl: input.config.identityHubUrl,
        deploymentKey: input.config.deploymentKey,
        deploymentId: input.config.deploymentId,
      },
      this.fetchImpl,
    );
    if (!sync.latest) {
      return {
        pulled: true,
        applied: 0,
        revoked: 0,
        skipped: 0,
        acknowledged: false,
      };
    }
    try {
      const result = await this.project(
        input.localUserId,
        input.personId,
        sync.latest,
      );
      await acknowledgePolicy(
        {
          identityHubUrl: input.config.identityHubUrl,
          deploymentKey: input.config.deploymentKey,
          deploymentId: input.config.deploymentId,
          policyRevision: sync.latest.policyRevision,
          policyDigest: sync.latest.policyDigest,
          status: 'acknowledged',
        },
        this.fetchImpl,
      );
      await this.saveProjection({
        localUserId: input.localUserId,
        personId: input.personId,
        deploymentId: input.config.deploymentId,
        policy: sync.latest,
        status: 'acknowledged',
        error: null,
        roleKeys: result.roleKeys,
      });
      return { ...result.counts, pulled: true, acknowledged: true };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      try {
        await acknowledgePolicy(
          {
            identityHubUrl: input.config.identityHubUrl,
            deploymentKey: input.config.deploymentKey,
            deploymentId: input.config.deploymentId,
            policyRevision: sync.latest.policyRevision,
            policyDigest: sync.latest.policyDigest,
            status: 'failed',
            error: message,
          },
          this.fetchImpl,
        );
      } catch {
        // Ack is best-effort after a local apply failure.
      }
      await this.saveProjection({
        localUserId: input.localUserId,
        personId: input.personId,
        deploymentId: input.config.deploymentId,
        policy: sync.latest,
        status: 'failed',
        error: message,
        roleKeys: [],
      });
      throw error;
    }
  }

  public async ingestEvent(input: {
    readonly eventId: string;
    readonly eventType: string;
    readonly personId: string | null;
    readonly payload: Readonly<Record<string, unknown>>;
    readonly revokeSessions: (userId: string) => Promise<void>;
  }): Promise<{ readonly duplicate: boolean; readonly processed: boolean }> {
    const now = this.now();
    const inserted = await this.insertInbox(input, now);
    if (!inserted) return { duplicate: true, processed: true };
    const revokeTypes = new Set([
      'person.disabled',
      'app.membership.revoked',
      'app.membership.suspended',
      'app.role.revoked',
    ]);
    if (input.personId && revokeTypes.has(input.eventType)) {
      const binding = await this.database()
        .connection()
        .query.selectFrom(tables.bindings)
        .select(['localUserId'])
        .where('personId', '=', input.personId)
        .executeTakeFirst();
      if (binding) {
        try {
          await input.revokeSessions(String(binding.localUserId));
        } catch {
          // Binding may outlive the local user.
        }
      }
    }
    await this.database()
      .connection()
      .query.updateTable(tables.inbox)
      .set({
        status: 'processed',
        processedAt: now,
        updatedAt: now,
        attempts: 1,
      })
      .where('eventId', '=', input.eventId)
      .execute();
    return { duplicate: false, processed: true };
  }

  private async project(
    localUserId: string,
    personId: string,
    policy: HubPolicySnapshot,
  ): Promise<{
    readonly roleKeys: readonly string[];
    readonly counts: {
      readonly applied: number;
      readonly revoked: number;
      readonly skipped: number;
    };
  }> {
    const wanted = new Set(
      policy.payload.assignments
        .filter(
          (row) =>
            row.status === 'active' &&
            row.subjectType === 'person' &&
            row.subjectId === personId,
        )
        .map((row) => row.roleKey)
        .filter((key) => key && !FORBIDDEN_SETS.has(key)),
    );
    const existing = await this.database()
      .connection()
      .query.selectFrom(tables.roleGrants)
      .selectAll()
      .where('localUserId', '=', localUserId)
      .execute();
    const byRole = new Map(
      existing.map((row) => [
        String(row.roleKey),
        row as Record<string, unknown>,
      ]),
    );
    let applied = 0;
    let revoked = 0;
    let skipped = 0;
    for (const roleKey of wanted) {
      if (byRole.has(roleKey)) continue;
      const exists = await this.permissionSetExists(roleKey);
      if (!exists) {
        skipped += 1;
        continue;
      }
      await this.assignSet(localUserId, personId, roleKey);
      applied += 1;
    }
    for (const [roleKey, row] of byRole) {
      if (wanted.has(roleKey)) continue;
      await this.unassignSet(localUserId, String(row.permissionSetKey));
      await this.database()
        .connection()
        .query.deleteFrom(tables.roleGrants)
        .where('grantId', '=', String(row.grantId))
        .execute();
      revoked += 1;
    }
    return {
      roleKeys: [...wanted],
      counts: { applied, revoked, skipped },
    };
  }

  private async permissionSetExists(key: string): Promise<boolean> {
    const row = await this.database()
      .connection()
      .query.selectFrom('authorizationPermissionSets')
      .select('key')
      .where('key', '=', key)
      .executeTakeFirst();
    return Boolean(row);
  }

  private async assignSet(
    localUserId: string,
    personId: string,
    roleKey: string,
  ): Promise<void> {
    const now = this.now();
    const assignmentId = `identity-hub:user:${localUserId}:${roleKey}`;
    try {
      await this.database()
        .connection()
        .query.insertInto('authorizationPermissionSetAssignments')
        .values({
          id: assignmentId,
          subjectType: 'user',
          subjectId: localUserId,
          permissionSetKey: roleKey,
          createdAt: now,
          updatedAt: now,
        })
        .execute();
    } catch {
      // Unique assignment is idempotent.
    }
    try {
      await this.database()
        .connection()
        .query.insertInto(tables.roleGrants)
        .values({
          grantId: randomUUID(),
          localUserId,
          personId,
          roleKey,
          permissionSetKey: roleKey,
          createdAt: now,
          updatedAt: now,
        })
        .execute();
    } catch {
      // Unique grant is idempotent.
    }
  }

  private async unassignSet(
    localUserId: string,
    permissionSetKey: string,
  ): Promise<void> {
    await this.database()
      .connection()
      .query.deleteFrom('authorizationPermissionSetAssignments')
      .where('subjectType', '=', 'user')
      .where('subjectId', '=', localUserId)
      .where('permissionSetKey', '=', permissionSetKey)
      .where('id', '=', `identity-hub:user:${localUserId}:${permissionSetKey}`)
      .execute();
  }

  private async insertInbox(
    input: {
      readonly eventId: string;
      readonly eventType: string;
      readonly personId: string | null;
      readonly payload: Readonly<Record<string, unknown>>;
    },
    now: Date,
  ): Promise<boolean> {
    try {
      await this.database()
        .connection()
        .query.insertInto(tables.inbox)
        .values({
          eventId: input.eventId,
          eventType: input.eventType,
          personId: input.personId,
          appId: null,
          payload: JSON.stringify(input.payload),
          status: 'pending',
          lastError: null,
          attempts: 0,
          processedAt: null,
          createdAt: now,
          updatedAt: now,
        })
        .execute();
      return true;
    } catch {
      return false;
    }
  }

  private async saveProjection(input: {
    readonly localUserId: string;
    readonly personId: string;
    readonly deploymentId: string;
    readonly policy: HubPolicySnapshot;
    readonly status: string;
    readonly error: string | null;
    readonly roleKeys: readonly string[];
  }): Promise<void> {
    const now = this.now();
    const existing = await this.database()
      .connection()
      .query.selectFrom(tables.projections)
      .select('projectionId')
      .where('localUserId', '=', input.localUserId)
      .executeTakeFirst();
    const values = {
      personId: input.personId,
      deploymentId: input.deploymentId,
      policyRevision: input.policy.policyRevision,
      policyDigest: input.policy.policyDigest,
      appliedRoleKeys: JSON.stringify(input.roleKeys),
      status: input.status,
      lastError: input.error,
      acknowledgedAt: input.status === 'acknowledged' ? now : null,
      updatedAt: now,
    };
    if (existing) {
      await this.database()
        .connection()
        .query.updateTable(tables.projections)
        .set(values)
        .where('projectionId', '=', String(existing.projectionId))
        .execute();
      return;
    }
    await this.database()
      .connection()
      .query.insertInto(tables.projections)
      .values({
        projectionId: randomUUID(),
        localUserId: input.localUserId,
        ...values,
      })
      .execute();
  }
}
