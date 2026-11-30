import type { DatabaseManager } from '@nocobase/db';
import type { Releases } from '@nocobase/app-plugin-releases/server';

import { payloadHash } from '../hash.js';
import type { EnterpriseDeploymentAccess } from '../tokens.js';
import type { HubPolicySnapshot } from '../model.js';
import { text, textOrNull } from '../rows.js';
import type { EvaluateAdmissionRequest } from './ports.js';
import { tables } from '../tables.js';

/** Release, approval, and host facts the gate reads. Missing facts stay omitted. */
export interface AdmissionEvidence {
  publisherGrant(input: {
    readonly userId: string | null;
    readonly bindingId: string;
    readonly appId: string;
    readonly environmentId: string;
  }): Promise<{ readonly assignmentId: string } | null>;
  release(
    appId: string,
    releaseId: string,
  ): Promise<{
    readonly checksum: string;
    readonly version: string;
    readonly sourceCommit: string | null;
    readonly manifest: Readonly<Record<string, unknown>>;
  } | null>;
  approval(
    appId: string,
    releaseId: string,
  ): Promise<{
    readonly requestId: string;
    readonly status: string;
    readonly approverId: string | null;
    readonly decidedAt: string | null;
  } | null>;
  host(appId: string): Promise<{
    readonly status: string;
    readonly healthy: boolean;
    readonly capacityOk: boolean;
    readonly observedAt: string | null;
  } | null>;
  environmentProtected(environmentId: string): Promise<boolean>;
}

export interface AdmissionFactContext {
  readonly bindingId: string;
  readonly hubDeploymentId: string;
  readonly environmentId: string;
  readonly hostScopeId: string;
  readonly hubPolicySnapshot: HubPolicySnapshot | null;
  readonly operationId: string;
  /** Executor lease generation, when the operation already has one. */
  readonly leaseGeneration?: number | null;
  readonly releaseId: string;
  readonly actorUserId: string | null;
  readonly appId: string;
  /**
   * Hub deployment's current release. `null` is an initial release.
   * Omit it when the Hub read did not include the field.
   */
  readonly currentReleaseId?: string | null;
}

/**
 * Builds the Hub admission body from server-owned records. Booleans are not
 * invented: a missing publisher grant, approval, host status, manifest, or
 * attestation is omitted and the Hub fails that check.
 */
export async function assembleAdmissionInput(
  evidence: AdmissionEvidence,
  context: AdmissionFactContext,
): Promise<EvaluateAdmissionRequest> {
  const [grant, release, approval, host, protectedEnvironment] =
    await Promise.all([
      evidence.publisherGrant({
        userId: context.actorUserId,
        bindingId: context.bindingId,
        appId: context.appId,
        environmentId: context.environmentId,
      }),
      evidence.release(context.appId, context.releaseId),
      evidence.approval(context.appId, context.releaseId),
      evidence.host(context.appId),
      evidence.environmentProtected(context.environmentId),
    ]);
  const manifest = release?.manifest ?? {};
  const checksum = release?.checksum;
  const manifestDigest =
    typeof manifest.artifactDigest === 'string'
      ? manifest.artifactDigest
      : checksum;
  const attestation = isRecord(manifest.buildAttestation)
    ? manifest.buildAttestation
    : undefined;
  const migration = migrationPlan(manifest);
  const policyHash = payloadHash(
    context.hubPolicySnapshot ?? {
      bindingId: context.bindingId,
      environmentId: context.environmentId,
      hostScopeId: context.hostScopeId,
    },
  );
  return {
    deploymentId: context.hubDeploymentId,
    operationId: context.operationId,
    attemptId: context.operationId,
    ...(context.leaseGeneration != null
      ? { leaseGeneration: context.leaseGeneration }
      : {}),
    bindingId: context.bindingId,
    targetReleaseId: context.releaseId,
    policyHash,
    ...(context.currentReleaseId !== undefined
      ? {
          versionRelation: versionRelationFor(
            context.currentReleaseId,
            context.releaseId,
          ),
        }
      : {}),
    ...(stringField(manifest.sourceRepo) || stringField(manifest.repository)
      ? {
          policy: {
            repository:
              stringField(manifest.sourceRepo) ??
              stringField(manifest.repository),
            branch:
              stringField(manifest.sourceBranch) ??
              stringField(manifest.branch),
            commit:
              release?.sourceCommit ??
              stringField(manifest.sourceCommit) ??
              stringField(manifest.commit),
          },
        }
      : {}),
    artifact: {
      ...(stringField(manifest.sourceRepo)
        ? { repository: stringField(manifest.sourceRepo) }
        : {}),
      ...(stringField(manifest.sourceBranch)
        ? { branch: stringField(manifest.sourceBranch) }
        : {}),
      ...(release?.sourceCommit ? { commit: release.sourceCommit } : {}),
      ...(stringField(manifest.packageName)
        ? { packageName: stringField(manifest.packageName) }
        : {}),
      ...(stringField(manifest.appId)
        ? { appId: stringField(manifest.appId) }
        : { appId: context.appId }),
      ...(checksum ? { artifactDigest: checksum } : {}),
      ...(context.hubPolicySnapshot?.allowedArtifactSources[0]
        ? {
            trustedSource: context.hubPolicySnapshot.allowedArtifactSources[0],
          }
        : {}),
      ...(checksum
        ? {
            manifest: {
              packageName: stringField(manifest.packageName),
              version: release?.version,
              digest: manifestDigest,
            },
          }
        : {}),
      ...(attestation ? { buildAttestation: attestation } : {}),
    },
    host: {
      hostId: context.hostScopeId,
      ...(host
        ? {
            evidence: {
              status: host.healthy ? 'healthy' : host.status,
              observedAt: host.observedAt ?? new Date().toISOString(),
              capacity: host.capacityOk ? 'ok' : 'exceeded',
            },
          }
        : {}),
    },
    publisher: grant
      ? {
          ...(context.actorUserId ? { actorId: context.actorUserId } : {}),
          decisionRef: {
            assignmentId: grant.assignmentId,
            bindingId: context.bindingId,
          },
        }
      : {},
    approval: protectedEnvironment
      ? approval?.status === 'approved'
        ? {
            required: true,
            requestRef: {
              requestId: approval.requestId,
              decision: 'approved' as const,
              ...(approval.approverId
                ? { approverId: approval.approverId }
                : {}),
              ...(approval.decidedAt ? { decidedAt: approval.decidedAt } : {}),
            },
          }
        : { required: true }
      : { required: false },
    ...(migration ? { migration } : {}),
  };
}

/** Reads Releases and the publisher assignment table. It does not write either. */
export function admissionFactsFromReleases(
  releases: Releases,
  options: {
    readonly database: DatabaseManager;
    readonly access?: EnterpriseDeploymentAccess;
  },
): AdmissionEvidence {
  return {
    async publisherGrant(input) {
      if (!input.userId) return null;
      const row = await options.database
        .connection()
        .query.selectFrom(tables.publishers)
        .select(['assignmentId', 'role', 'revokedAt'])
        .where('bindingId', '=', input.bindingId)
        .where('userId', '=', input.userId)
        .executeTakeFirst();
      if (
        row &&
        textOrNull(row.revokedAt) === null &&
        text(row.role) === 'publisher'
      ) {
        return { assignmentId: text(row.assignmentId) };
      }
      const allowed = options.access
        ? await options.access.allows({
            userId: input.userId,
            action: 'operate',
            bindingId: input.bindingId,
            appId: input.appId,
            environmentId: input.environmentId,
          })
        : false;
      return allowed ? { assignmentId: `access:${input.userId}` } : null;
    },
    async release(appId, releaseId) {
      const release = await releases.releases.findRelease(appId, releaseId);
      if (!release) return null;
      return {
        checksum: release.checksum,
        version: release.version,
        sourceCommit: release.sourceCommit,
        manifest: release.manifest,
      };
    },
    async approval(appId, releaseId) {
      const request = await releases.requests.latestForRelease(
        appId,
        releaseId,
      );
      if (!request) return null;
      return {
        requestId: request.id,
        status: request.status,
        approverId: request.decidedBy,
        decidedAt: request.decidedAt,
      };
    },
    async host(appId) {
      const [summary] = await releases.releases.summarizeApps([appId]);
      if (!summary) return null;
      const runtime = summary.runtime;
      const healthy =
        runtime.available === true &&
        runtime.state !== 'failed' &&
        runtime.state !== 'unknown';
      return {
        status: runtime.state,
        healthy,
        capacityOk: !runtime.waiting,
        observedAt: runtime.startedAt,
      };
    },
    async environmentProtected(environmentId) {
      const environment = await releases.environments.find(environmentId);
      return environment?.protected === true;
    },
  };
}

function versionRelationFor(
  currentReleaseId: string | null,
  targetReleaseId: string,
): 'initial' | 'same' | 'upgrade' {
  if (!currentReleaseId) return 'initial';
  if (currentReleaseId === targetReleaseId) return 'same';
  return 'upgrade';
}

function migrationPlan(
  manifest: Readonly<Record<string, unknown>>,
): { risk: string; backup: string; rollback: string } | undefined {
  const plan = isRecord(manifest.migrationPlan)
    ? manifest.migrationPlan
    : isRecord(manifest.migration)
      ? manifest.migration
      : undefined;
  if (!plan) return undefined;
  const risk = stringField(plan.risk);
  const backup = stringField(plan.backup);
  const rollback = stringField(plan.rollback);
  if (!risk || !backup || !rollback) return undefined;
  return { risk, backup, rollback };
}

function stringField(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}
