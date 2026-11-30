import { fileURLToPath } from 'node:url';

import { createDatabaseTest } from '@nocobase/app-testing/server';
import type { DatabaseManager } from '@nocobase/db';
import { expect } from 'vitest';

import { ManagedOperationGate } from '../../server/services/managed-gate.js';
import type { AdmissionEvidence } from '../../server/services/admission-facts.js';
import type {
  AdmissionDecisionSnapshot,
  EvaluateAdmissionRequest,
  HubRegistryPort,
} from '../../server/services/ports.js';
import '../helpers/clear-db-env.js';

const test = createDatabaseTest({
  migrations: [
    {
      packageName: '@nocobase/app-plugin-enterprise-deployment',
      directory: fileURLToPath(
        new URL('../../database/migrations', import.meta.url),
      ),
    },
  ],
});

const now = new Date('2026-11-30T00:00:00.000Z');

function evidence(
  overrides: Partial<AdmissionEvidence> = {},
): AdmissionEvidence {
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
          appId: 'meeting-prod',
          sourceRepo: 'git@example.com:org/meeting.git',
          sourceBranch: 'main',
          artifactDigest: 'sha256:abc',
          buildAttestation: {
            repository: 'git@example.com:org/meeting.git',
            commitSha: 'a'.repeat(40),
            artifactSha256: 'sha256:abc',
            signature: 'sig',
            keyId: 'key-1',
            source: 'registry.example/meeting',
          },
          migrationPlan: {
            risk: 'low',
            backup: 'snapshot-1',
            rollback: 'rel-1',
          },
        },
      };
    },
    async approval() {
      return {
        requestId: 'req-1',
        status: 'approved',
        approverId: 'approver-1',
        decidedAt: now.toISOString(),
      };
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
    ...overrides,
  };
}

function approved(input: EvaluateAdmissionRequest): AdmissionDecisionSnapshot {
  return {
    decisionId: 'decision-1',
    deploymentId: input.deploymentId,
    operationId: input.operationId,
    bindingId: input.bindingId,
    releaseId: input.targetReleaseId,
    artifactDigest:
      typeof input.artifact?.artifactDigest === 'string'
        ? input.artifact.artifactDigest
        : null,
    policyHash: input.policyHash,
    outcome: 'approved',
    leaseGeneration: input.leaseGeneration ?? null,
    expiresAt: new Date(now.getTime() + 60_000).toISOString(),
    reason: null,
    checks: [],
  };
}

async function seed(
  database: DatabaseManager,
  options: {
    readonly state?: string;
    readonly type?: string;
    readonly bindingStatus?: string;
    readonly refs?: Record<string, unknown>;
  } = {},
): Promise<void> {
  const connection = database.connection();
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
      hubPolicySnapshot: JSON.stringify({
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
      }),
      identityMode: 'enterprise',
      identityState: 'active',
      configRevision: 1,
      lifecycleRevision: 1,
      status: options.bindingStatus ?? 'active',
      createdAt: now,
      updatedAt: now,
    })
    .execute();
  await connection.query
    .insertInto('enterpriseDeploymentOperations')
    .values({
      operationId: 'op-1',
      bindingId: 'bind-1',
      type: options.type ?? 'deploy',
      idempotencyKey: 'idem-1',
      payloadHash: 'hash',
      desiredRevision: 1,
      state: options.state ?? 'pending',
      step: 'recorded',
      attempt: 1,
      externalRefs: JSON.stringify(options.refs ?? { releaseId: 'rel-2' }),
      actorId: 'publisher-1',
      traceId: 'trace-1',
      createdAt: now,
    })
    .execute();
}

function gate(
  database: DatabaseManager,
  hub: Pick<HubRegistryPort, 'evaluateAdmission'>,
  facts: AdmissionEvidence = evidence(),
): ManagedOperationGate {
  return new ManagedOperationGate({
    database,
    hub: { configured: true, ...hub } as HubRegistryPort,
    evidence: facts,
    now: () => now,
  });
}

const request = {
  appId: 'meeting-prod',
  action: 'deploy' as const,
  releaseId: 'rel-2',
  environmentId: 'prod',
  actor: { userId: 'publisher-1', kind: 'human' },
};

test('an application without a binding keeps the native path', async ({
  database,
}) => {
  const called = { count: 0 };
  await gate(database, {
    async evaluateAdmission() {
      called.count += 1;
      throw new Error('should not call the hub');
    },
  }).assertAllowed(request);
  expect(called.count).toBe(0);
});

test('a managed deploy without an active operation is rejected', async ({
  database,
}) => {
  await seed(database, { state: 'needsReview' });
  await expect(
    gate(database, {
      async evaluateAdmission(input) {
        return approved(input);
      },
    }).assertAllowed(request),
  ).rejects.toMatchObject({
    reason: 'ENTERPRISE_DEPLOYMENT_OPERATION_REQUIRED',
  });
});

test('a managed deploy with an approved decision is allowed', async ({
  database,
}) => {
  await seed(database);
  await gate(database, {
    async evaluateAdmission(input) {
      return approved(input);
    },
  }).assertAllowed(request);
});

test('a protected environment without approval is rejected', async ({
  database,
}) => {
  await seed(database);
  await expect(
    gate(
      database,
      {
        async evaluateAdmission(input) {
          return {
            ...approved(input),
            outcome: 'rejected',
            reason: 'approval missing',
            checks: [{ name: 'approvalPresent', pass: false }],
          };
        },
      },
      evidence({
        async environmentProtected() {
          return true;
        },
        async approval() {
          return null;
        },
      }),
    ).assertAllowed(request),
  ).rejects.toMatchObject({ reason: 'APPROVAL_REQUIRED' });
});

test('an unreachable Hub fails closed', async ({ database }) => {
  await seed(database);
  await expect(
    gate(database, {
      async evaluateAdmission() {
        throw new Error('socket hang up');
      },
    }).assertAllowed(request),
  ).rejects.toMatchObject({ reason: 'HUB_BRIDGE_UNAVAILABLE' });
});

test('a pending binding first deploy passes with a valid decision', async ({
  database,
}) => {
  await seed(database, { bindingStatus: 'pending' });
  let evaluations = 0;
  await gate(database, {
    async evaluateAdmission(input) {
      evaluations += 1;
      expect(input.attemptId).toBe(input.operationId);
      return approved(input);
    },
  }).assertAllowed(request);
  expect(evaluations).toBe(1);
});

test('an unprotected environment still evaluates admission', async ({
  database,
}) => {
  await seed(database);
  let evaluations = 0;
  await gate(
    database,
    {
      async evaluateAdmission(input) {
        evaluations += 1;
        return approved(input);
      },
    },
    evidence({
      async environmentProtected() {
        return false;
      },
    }),
  ).assertAllowed(request);
  expect(evaluations).toBe(1);
});

test('an expired admission decision is rejected', async ({ database }) => {
  await seed(database, { bindingStatus: 'pending' });
  await expect(
    gate(database, {
      async evaluateAdmission(input) {
        return {
          ...approved(input),
          expiresAt: new Date(now.getTime() - 1000).toISOString(),
        };
      },
    }).assertAllowed(request),
  ).rejects.toMatchObject({ reason: 'ADMISSION_REJECTED' });
});

test('a pending binding rejects a lifecycle action other than deploy', async ({
  database,
}) => {
  await seed(database, { bindingStatus: 'pending', type: 'start' });
  await expect(
    gate(database, {
      async evaluateAdmission(input) {
        return approved(input);
      },
    }).assertAllowed({ ...request, action: 'start' }),
  ).rejects.toMatchObject({
    reason: 'ENTERPRISE_DEPLOYMENT_OPERATION_REQUIRED',
  });
});

test('a decision lease generation must match when the decision records one', async ({
  database,
}) => {
  await seed(database, {
    bindingStatus: 'pending',
    refs: { releaseId: 'rel-2', leaseGeneration: 2 },
  });
  await expect(
    gate(database, {
      async evaluateAdmission(input) {
        return { ...approved(input), leaseGeneration: 1 };
      },
    }).assertAllowed(request),
  ).rejects.toMatchObject({ reason: 'ADMISSION_REJECTED' });
  await gate(database, {
    async evaluateAdmission(input) {
      return { ...approved(input), leaseGeneration: 2 };
    },
  }).assertAllowed(request);
});

test('a decision for a different release is rejected', async ({ database }) => {
  await seed(database);
  await expect(
    gate(database, {
      async evaluateAdmission(input) {
        return { ...approved(input), releaseId: 'rel-other' };
      },
    }).assertAllowed(request),
  ).rejects.toMatchObject({ reason: 'ADMISSION_REJECTED' });
});
