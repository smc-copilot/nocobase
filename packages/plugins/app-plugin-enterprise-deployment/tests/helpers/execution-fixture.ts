import type { DatabaseManager } from '@nocobase/db';

import { DeploymentExecutor } from '../../server/services/executor.js';
import type { AdmissionEvidence } from '../../server/services/admission-facts.js';
import type {
  AdmissionDecisionSnapshot,
  EvaluateAdmissionRequest,
  HubRegistryPort,
  ReleaseDeploymentSnapshot,
  ReleaseRuntimeSnapshot,
  ReleasesPort,
} from '../../server/services/ports.js';

export const now = new Date('2026-11-30T00:00:00.000Z');

/** Host id a scripted runtime reports. Distinct from the environment driver `host`. */
export const OBSERVED_HOST_ID = 'runtime-host-1';
export const OBSERVED_VERSION = '1.0.0';
export const OBSERVED_DIGEST = 'sha256:abc';

const policy = {
  deploymentId: 'hub-deploy-1',
  appId: 'meeting',
  environment: 'prod',
  status: 'active',
  releaseEligible: true,
  appReleaseEligible: true,
  allowedHosts: ['host'],
  allowedArtifactSources: ['registry.example/meeting'],
  identityMode: 'enterprise',
  configProfile: null,
  hostScopeId: 'host',
};

export interface ReleaseCalls {
  deploy: Array<{
    userId: string;
    releaseId: string;
    idempotencyKey: string;
  }>;
  rollback: Array<{ userId: string; deploymentId: string }>;
  start: string[];
  stop: string[];
  restart: string[];
  requests: number;
  /** Last deployment object returned by `getDeployment`, when one was read. */
  lastSource: ReleaseDeploymentSnapshot | null;
}

export async function seedExecution(
  database: DatabaseManager,
  options: {
    readonly state?: string;
    readonly type?: string;
    readonly step?: string;
    readonly attempt?: number;
    readonly refs?: Record<string, unknown>;
    readonly nextAttemptAt?: Date | null;
    readonly createdAt?: Date;
    readonly leaseExpiresAt?: Date | null;
    readonly leasedBy?: string | null;
    readonly operationId?: string;
    /** Overrides the binding status. Deploy defaults to pending; other types default to active. */
    readonly bindingStatus?: string;
    readonly identityState?: string;
    readonly currentDeploymentId?: string | null;
    readonly currentReleaseId?: string | null;
  } = {},
): Promise<string> {
  const operationId = options.operationId ?? 'op-1';
  const type = options.type ?? 'deploy';
  const bindingStatus =
    options.bindingStatus ?? (type === 'deploy' ? 'pending' : 'active');
  const connection = database.connection();
  const existing = await connection.query
    .selectFrom('enterpriseDeploymentBindings')
    .select('bindingId')
    .where('bindingId', '=', 'bind-1')
    .executeTakeFirst();
  if (!existing) {
    await connection.query
      .insertInto('enterpriseDeploymentBindings')
      .values({
        bindingId: 'bind-1',
        logicalAppId: 'meeting',
        environmentId: 'prod',
        releaseAppId: 'meeting-prod',
        hostScopeId: 'host',
        hubDeploymentId: 'hub-deploy-1',
        hubEnvironment: 'prod',
        hubPolicySnapshot: JSON.stringify(policy),
        identityMode: 'enterprise',
        identityState:
          options.identityState ??
          (bindingStatus === 'active' ? 'active' : 'pending'),
        configRevision: 1,
        lifecycleRevision: 1,
        status: bindingStatus,
        currentDeploymentId: options.currentDeploymentId ?? null,
        currentReleaseId: options.currentReleaseId ?? null,
        createdAt: now,
        updatedAt: now,
      })
      .execute();
  }
  await connection.query
    .insertInto('enterpriseDeploymentOperations')
    .values({
      operationId,
      bindingId: 'bind-1',
      type,
      idempotencyKey: `idem-${operationId}`,
      payloadHash: 'hash',
      desiredRevision: 1,
      state: options.state ?? 'pending',
      step: options.step ?? 'queued',
      attempt: options.attempt ?? 1,
      externalRefs: JSON.stringify(
        options.refs ?? { releaseId: 'rel-2', type },
      ),
      actorId: 'publisher-1',
      traceId: 'trace-1',
      nextAttemptAt: options.nextAttemptAt ?? now,
      leaseExpiresAt: options.leaseExpiresAt ?? null,
      leasedBy: options.leasedBy ?? null,
      createdAt: options.createdAt ?? now,
    })
    .execute();
  return operationId;
}

export function evidence(): AdmissionEvidence {
  return {
    async publisherGrant() {
      return { assignmentId: 'asg-1' };
    },
    async release() {
      return {
        checksum: 'sha256:abc',
        version: '1.0.0',
        sourceCommit: 'a'.repeat(40),
        manifest: {
          packageName: '@nocobase/app-meeting',
          appId: 'meeting',
          sourceRepo: 'git@example.com:org/meeting.git',
          artifactDigest: 'sha256:abc',
          buildAttestation: { signature: 'sig' },
          migrationPlan: { risk: 'low', backup: 'snap', rollback: 'rel-1' },
        },
      };
    },
    async approval() {
      return null;
    },
    async host() {
      return {
        status: 'running',
        healthy: true,
        capacityOk: true,
        observedAt: now.toISOString(),
      };
    },
    async environmentProtected() {
      return false;
    },
  };
}

export function approvedHub(): HubRegistryPort {
  return hub(() => 'approved');
}

export function hub(
  mode: (input: EvaluateAdmissionRequest) => 'approved' | 'rejected' | 'down',
): HubRegistryPort {
  return {
    configured: true,
    async readApp() {
      return {
        appId: 'meeting',
        status: 'active',
        displayName: 'Meeting',
        releaseEligible: true,
      };
    },
    async readDeployment() {
      return {
        deploymentId: 'hub-deploy-1',
        appId: 'meeting',
        environment: 'prod',
        status: 'active',
        releaseEligible: true,
        allowedHosts: ['host'],
        allowedArtifactSources: ['registry.example/meeting'],
        currentReleaseId: null,
      };
    },
    async evaluateAdmission(input) {
      const result = mode(input);
      if (result === 'down') throw new Error('socket hang up');
      const decision: AdmissionDecisionSnapshot = {
        decisionId: 'decision-1',
        deploymentId: input.deploymentId,
        operationId: input.operationId,
        bindingId: input.bindingId,
        releaseId: input.targetReleaseId,
        artifactDigest: 'sha256:abc',
        policyHash: input.policyHash,
        outcome: result,
        expiresAt: new Date(now.getTime() + 60_000).toISOString(),
        leaseGeneration: input.leaseGeneration ?? null,
        reason: result === 'approved' ? null : 'rejected',
        checks: [],
      };
      return decision;
    },
  };
}

export function scriptedReleases(
  script: {
    readonly deployment?: Partial<ReleaseDeploymentSnapshot>;
    readonly runtime?: ReleaseRuntimeSnapshot;
    readonly protected?: boolean;
    /** Stage one even when the environment is not marked protected. */
    readonly requiresApproval?: boolean;
    readonly failDeploy?: boolean;
    /**
     * Historical deployment `getDeployment` returns when its id matches.
     * The same object is returned so a test can see it was not rewritten.
     */
    readonly source?: ReleaseDeploymentSnapshot;
    /** `undefined` answers `dep-current`. `null` means Releases has no current deployment. */
    readonly currentDeploymentId?: string | null;
  } = {},
): { port: ReleasesPort; calls: ReleaseCalls } {
  const calls: ReleaseCalls = {
    deploy: [],
    rollback: [],
    start: [],
    stop: [],
    restart: [],
    requests: 0,
    lastSource: null,
  };
  let observedReleaseId = script.deployment?.releaseId ?? 'rel-2';
  const deployment = (
    releaseId: string,
    status: ReleaseDeploymentSnapshot['status'] = 'succeeded',
  ): ReleaseDeploymentSnapshot => ({
    id: 'dep-1',
    appId: 'meeting-prod',
    releaseId,
    status,
    requestId: null,
    error: status === 'failed' ? 'boom' : null,
    artifactDigest: OBSERVED_DIGEST,
    version: OBSERVED_VERSION,
    ...script.deployment,
  });
  const port: ReleasesPort = {
    async findEnvironment() {
      return null;
    },
    async findReleaseApp() {
      return null;
    },
    async allocateReleaseApp() {
      throw new Error('unused');
    },
    async deploy(input) {
      calls.deploy.push({
        userId: input.userId,
        releaseId: input.releaseId,
        idempotencyKey: input.idempotencyKey,
      });
      if (script.failDeploy) throw new Error('deploy failed');
      observedReleaseId = input.releaseId;
      return deployment(
        input.releaseId,
        script.deployment?.status ?? 'succeeded',
      );
    },
    async rollback(input) {
      calls.rollback.push({
        userId: input.userId,
        deploymentId: input.deploymentId,
      });
      observedReleaseId = 'rel-1';
      return deployment('rel-1');
    },
    async start(input) {
      calls.start.push(input.userId);
      return fillRuntime(script.runtime, 'running', true, observedReleaseId);
    },
    async stop(input) {
      calls.stop.push(input.userId);
      return fillRuntime(script.runtime, 'stopped', false, observedReleaseId);
    },
    async restart(input) {
      calls.restart.push(input.userId);
      return fillRuntime(script.runtime, 'running', true, observedReleaseId);
    },
    async getDeployment(input) {
      if (script.source && script.source.id === input.deploymentId) {
        calls.lastSource = script.source;
        return script.source;
      }
      const snapshot: ReleaseDeploymentSnapshot = {
        ...deployment(
          script.deployment?.releaseId ?? observedReleaseId,
          script.deployment?.status ?? 'succeeded',
        ),
        id: input.deploymentId,
      };
      calls.lastSource = snapshot;
      return snapshot;
    },
    async runtimeStatus() {
      return fillRuntime(script.runtime, 'running', true, observedReleaseId);
    },
    async environmentProtected() {
      return script.protected === true;
    },
    async environmentRequiresApproval() {
      return script.protected === true || script.requiresApproval === true;
    },
    async createRequest(input) {
      calls.requests += 1;
      return {
        id: 'req-1',
        appId: input.appId,
        releaseId: input.releaseId ?? 'rel-2',
        status: 'pending',
        deploymentId: null,
      };
    },
    async getRequest() {
      return null;
    },
    async currentReleaseId() {
      return 'rel-1';
    },
    async currentDeploymentId() {
      if (script.currentDeploymentId === undefined) return 'dep-current';
      return script.currentDeploymentId;
    },
  };
  return { port, calls };
}

function fillRuntime(
  partial: ReleaseRuntimeSnapshot | undefined,
  fallbackState: string,
  fallbackAvailable: boolean,
  releaseId: string,
): ReleaseRuntimeSnapshot {
  if (!partial) {
    return {
      state: fallbackState,
      available: fallbackAvailable,
      hostId: OBSERVED_HOST_ID,
      version: OBSERVED_VERSION,
      releaseId,
      artifactDigest: OBSERVED_DIGEST,
    };
  }
  return {
    state: partial.state,
    available: partial.available,
    hostId: partial.hostId === undefined ? OBSERVED_HOST_ID : partial.hostId,
    version: partial.version === undefined ? OBSERVED_VERSION : partial.version,
    ...(partial.releaseId !== undefined
      ? { releaseId: partial.releaseId }
      : {}),
    artifactDigest:
      partial.artifactDigest === undefined
        ? OBSERVED_DIGEST
        : partial.artifactDigest,
  };
}

export function buildExecutor(
  database: DatabaseManager,
  options: {
    readonly port: ReleasesPort;
    readonly hub?: HubRegistryPort;
    readonly allow?: boolean;
    readonly workerId?: string;
    readonly now?: () => Date;
    readonly leaseTtlMs?: number;
  },
): DeploymentExecutor {
  return new DeploymentExecutor({
    database,
    releases: options.port,
    hub: options.hub ?? approvedHub(),
    evidence: evidence(),
    access: {
      async allows() {
        return options.allow !== false;
      },
    },
    now: options.now ?? (() => now),
    workerId: options.workerId ?? 'worker-test',
    ...(options.leaseTtlMs !== undefined
      ? { leaseTtlMs: options.leaseTtlMs }
      : {}),
  });
}
