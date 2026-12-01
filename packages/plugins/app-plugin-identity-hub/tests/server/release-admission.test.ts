import { createPrivateKey, generateKeyPairSync, sign } from 'node:crypto';
import { fileURLToPath } from 'node:url';

import { createDatabaseTest } from '@nocobase/app-testing/server';
import type { DatabaseManager } from '@nocobase/db';
import { expect } from 'vitest';

import { InMemoryOutboxPublisher } from '../../server/outbox.js';
import { canonicalBuildAttestation } from '../../server/services/build-attestation.js';
import { HubRuntime } from '../../server/runtime.js';
import {
  createIdentityHubServices,
  type IdentityHubServices,
} from '../../server/services/create.js';
import {
  ADMISSION_DECISION_TTL_MS,
  RELEASE_ADMISSION_CHECK_NAMES,
  type AdmissionCheckView,
  type AdmissionDecisionView,
  type ReleaseAdmissionInput,
} from '../../server/services/release-admission.js';
import { clearDatabaseEnv } from '../helpers/clear-db-env.js';

clearDatabaseEnv();

const test = createDatabaseTest({
  migrations: [
    {
      packageName: '@nocobase/app-plugin-identity-hub',
      directory: fileURLToPath(
        new URL('../../database/migrations', import.meta.url),
      ),
    },
  ],
});

const REPO = 'git@example.com:org/meeting.git';
const COMMIT = 'a'.repeat(40);
const DIGEST = `sha256:${'b'.repeat(64)}`;
const { publicKey, privateKey } = generateKeyPairSync('ed25519');
const ATTESTATION_PUBLIC_KEY = publicKey
  .export({ type: 'spki', format: 'pem' })
  .toString();
const ATTESTATION_PRIVATE_KEY = privateKey
  .export({ type: 'pkcs8', format: 'pem' })
  .toString();
process.env.IDENTITY_HUB_ATTESTATION_PUBLIC_KEY = ATTESTATION_PUBLIC_KEY;
process.env.IDENTITY_HUB_ATTESTATION_TRUST_POLICY = JSON.stringify({
  policyRevision: 'test-1',
  issuers: ['github-actions'],
  repositories: [REPO],
  workflowIds: ['v3-app-artifact-attestation'],
  refs: ['main'],
});

function signedAttestation(
  overrides: Record<string, string> = {},
): Record<string, string> {
  const attestation: Record<string, string> = {
    repository: REPO,
    branch: 'main',
    commitSha: COMMIT,
    packageName: '@nocobase/app-meeting',
    appId: 'meeting',
    buildVersion: '1.2.0',
    artifactSha256: DIGEST,
    builder: 'github-actions',
    workflowId: 'v3-app-artifact-attestation',
    buildTimestamp: '2026-11-30T00:00:00.000Z',
    keyId: 'test-key',
    signature: '',
    ...overrides,
  };
  attestation.signature = sign(
    null,
    Buffer.from(canonicalBuildAttestation(attestation)),
    createPrivateKey(ATTESTATION_PRIVATE_KEY),
  ).toString('base64');
  return attestation;
}

function hub(database: DatabaseManager, clock?: () => Date) {
  const outbox = new InMemoryOutboxPublisher();
  return {
    outbox,
    ...createIdentityHubServices(new HubRuntime(database, outbox, clock)),
  };
}

function fullInput(
  overrides: Partial<ReleaseAdmissionInput> = {},
): ReleaseAdmissionInput {
  return {
    deploymentId: 'meeting-prod',
    operationId: 'op-1',
    bindingId: 'bind-1',
    policyHash: 'policy-1',
    targetReleaseId: 'rel-2',
    versionRelation: 'upgrade',
    policy: { repository: REPO, branch: 'main', commit: COMMIT },
    artifact: {
      repository: REPO,
      branch: 'main',
      commit: COMMIT,
      packageName: '@nocobase/app-meeting',
      appId: 'meeting',
      artifactDigest: DIGEST,
      trustedSource: REPO,
      manifest: {
        packageName: '@nocobase/app-meeting',
        version: '1.2.0',
        digest: DIGEST,
      },
      buildAttestation: signedAttestation(),
    },
    host: {
      hostId: 'host-1',
      evidence: {
        status: 'healthy',
        observedAt: '2026-11-30T00:00:00.000Z',
        capacity: 'ok',
      },
    },
    publisher: {
      actorId: 'publisher-1',
      decisionRef: { assignmentId: 'asg-1', bindingId: 'bind-1' },
    },
    approval: {
      approvalId: 'apr-1',
      requestRef: {
        requestId: 'req-1',
        decision: 'approved',
        approverId: 'approver-1',
        decidedAt: '2026-11-30T00:00:00.000Z',
      },
    },
    migration: { risk: 'low', backup: 'snapshot-1', rollback: 'rel-1' },
    ...overrides,
  };
}

async function registerTarget(
  services: IdentityHubServices,
  options: {
    readonly appStatus?: 'active' | 'draft' | 'suspended';
    readonly deploymentStatus?: 'active' | 'suspended' | 'draft';
    readonly appReleaseEligible?: boolean;
    readonly deploymentReleaseEligible?: boolean;
    readonly currentReleaseId?: string | null;
    readonly allowedHosts?: readonly string[];
    readonly allowedArtifactSources?: readonly string[];
  } = {},
): Promise<void> {
  await services.apps.register({
    appId: 'meeting',
    displayName: 'Meeting',
    packageName: '@nocobase/app-meeting',
    repository: REPO,
    releaseEligible: options.appReleaseEligible ?? true,
    status: options.appStatus ?? 'active',
  });
  await services.deployments.create({
    appId: 'meeting',
    environment: 'prod',
    deploymentId: 'meeting-prod',
    status: options.deploymentStatus ?? 'active',
    releaseEligible: options.deploymentReleaseEligible ?? true,
    currentReleaseId:
      options.currentReleaseId === undefined
        ? 'rel-1'
        : options.currentReleaseId,
    allowedHosts: options.allowedHosts ?? ['host-1'],
    allowedArtifactSources: options.allowedArtifactSources ?? [REPO],
  });
}

function named(
  decision: AdmissionDecisionView,
  name: string,
): AdmissionCheckView {
  const found = decision.checks.find((item) => item.name === name);
  expect(found).toBeDefined();
  if (!found) {
    throw new Error(`Missing admission check ${name}`);
  }
  return found;
}

test('approves a release when every admission check has evidence', async ({
  database,
}) => {
  const services = hub(database);
  await registerTarget(services);
  const decision = await services.releaseAdmission.evaluateReleaseAdmission(
    fullInput(),
    { actorId: 'publisher-1' },
  );
  expect(decision.outcome).toBe('approved');
  expect(decision.reason).toBeNull();
  expect(decision.actorId).toBe('publisher-1');
  expect(decision.checks.map((item) => item.name)).toEqual([
    ...RELEASE_ADMISSION_CHECK_NAMES,
  ]);
  expect(decision.checks.every((item) => item.pass)).toBe(true);
  expect(named(decision, 'trustedSource').detail).toContain('test-1');
  const stored = await services.releaseAdmission.getDecision(
    decision.decisionId,
  );
  expect(stored.outcome).toBe('approved');
  expect(
    services.outbox.messages.some(
      (message) => message.type === 'app.admission.approved',
    ),
  ).toBe(true);
  const audit = await services.audit.list({
    action: 'app.admission.approved',
    pageSize: 10,
  });
  expect(audit.total).toBe(1);
});

test('keeps a stored approval when the deployment is later suspended', async ({
  database,
}) => {
  const services = hub(database);
  await registerTarget(services);
  const decision = await services.releaseAdmission.evaluateReleaseAdmission(
    fullInput(),
    { actorId: 'publisher-1' },
  );
  await services.deployments.suspend('meeting-prod');
  const stored = await services.releaseAdmission.getDecision(
    decision.decisionId,
  );
  expect(stored).toMatchObject({
    decisionId: decision.decisionId,
    outcome: 'approved',
  });
  expect(
    (await services.releaseAdmission.listDecisions({ pageSize: 20 })).total,
  ).toBe(1);
});

test('rejects a missing deployment without approving', async ({ database }) => {
  const services = hub(database);
  const decision = await services.releaseAdmission.evaluateReleaseAdmission(
    fullInput({ deploymentId: 'missing-prod' }),
    { actorId: 'publisher-1' },
  );
  expect(decision.outcome).toBe('rejected');
  expect(named(decision, 'registryExists').pass).toBe(false);
  expect(named(decision, 'registryActive').pass).toBe(false);
  expect(named(decision, 'approvalPresent').pass).toBe(true);
  expect(
    services.outbox.messages.some(
      (message) => message.type === 'app.admission.rejected',
    ),
  ).toBe(true);
});

test('AC-A02 rejects a suspended application', async ({ database }) => {
  const services = hub(database);
  await registerTarget(services, { appStatus: 'suspended' });
  const decision =
    await services.releaseAdmission.evaluateReleaseAdmission(fullInput());
  expect(decision.outcome).toBe('rejected');
  expect(named(decision, 'registryActive').pass).toBe(false);
});

test('rejects a draft registry while the environment is not suspended', async ({
  database,
}) => {
  const services = hub(database);
  await registerTarget(services, { appStatus: 'draft' });
  const decision =
    await services.releaseAdmission.evaluateReleaseAdmission(fullInput());
  expect(decision.outcome).toBe('rejected');
  expect(named(decision, 'registryExists').pass).toBe(true);
  expect(named(decision, 'registryActive').pass).toBe(false);
  expect(named(decision, 'environmentActive').pass).toBe(true);
});

test('AC-A03 rejects a suspended environment', async ({ database }) => {
  const services = hub(database);
  await registerTarget(services, { deploymentStatus: 'suspended' });
  const decision =
    await services.releaseAdmission.evaluateReleaseAdmission(fullInput());
  expect(decision.outcome).toBe('rejected');
  expect(named(decision, 'environmentActive').pass).toBe(false);
  expect(named(decision, 'registryActive').pass).toBe(false);
});

test('rejects a deployment that is not release eligible', async ({
  database,
}) => {
  const services = hub(database);
  await registerTarget(services, { deploymentReleaseEligible: false });
  const decision =
    await services.releaseAdmission.evaluateReleaseAdmission(fullInput());
  expect(decision.outcome).toBe('rejected');
  expect(named(decision, 'releaseEligible').pass).toBe(false);
  expect(named(decision, 'registryActive').pass).toBe(true);
});

test('rejects a missing source policy', async ({ database }) => {
  const services = hub(database);
  await registerTarget(services);
  const { policy: _policy, ...input } = fullInput();
  const decision =
    await services.releaseAdmission.evaluateReleaseAdmission(input);
  expect(decision.outcome).toBe('rejected');
  expect(named(decision, 'sourceMatch').pass).toBe(false);
  expect(named(decision, 'manifestDigest').pass).toBe(true);
});

test('rejects an incomplete manifest or digest', async ({ database }) => {
  const services = hub(database);
  await registerTarget(services);
  const decision = await services.releaseAdmission.evaluateReleaseAdmission(
    fullInput({
      artifact: {
        ...fullInput().artifact,
        artifactDigest: undefined,
        manifest: undefined,
      },
    }),
  );
  expect(decision.outcome).toBe('rejected');
  expect(named(decision, 'manifestDigest').pass).toBe(false);
  expect(named(decision, 'sourceMatch').pass).toBe(true);
});

test('AC-A05 rejects a digest that does not match the manifest', async ({
  database,
}) => {
  const services = hub(database);
  await registerTarget(services);
  const decision = await services.releaseAdmission.evaluateReleaseAdmission(
    fullInput({
      artifact: {
        ...fullInput().artifact,
        artifactDigest: `sha256:${'c'.repeat(64)}`,
      },
    }),
  );
  expect(decision.outcome).toBe('rejected');
  expect(named(decision, 'manifestDigest').pass).toBe(false);
});

test('AC-A04 rejects an untrusted release source', async ({ database }) => {
  const services = hub(database);
  await registerTarget(services);
  const decision = await services.releaseAdmission.evaluateReleaseAdmission(
    fullInput({
      artifact: {
        ...fullInput().artifact,
        buildAttestation: undefined,
        trustedSource: undefined,
      },
    }),
  );
  expect(decision.outcome).toBe('rejected');
  expect(named(decision, 'trustedSource').pass).toBe(false);
  expect(named(decision, 'manifestDigest').pass).toBe(true);
});

test('rejects an artifact whose package or app id does not match', async ({
  database,
}) => {
  const services = hub(database);
  await registerTarget(services);
  const decision = await services.releaseAdmission.evaluateReleaseAdmission(
    fullInput({
      artifact: {
        ...fullInput().artifact,
        packageName: '@nocobase/app-other',
        manifest: {
          packageName: '@nocobase/app-other',
          version: '1.2.0',
          digest: DIGEST,
        },
      },
    }),
  );
  expect(decision.outcome).toBe('rejected');
  expect(named(decision, 'packageIdentity').pass).toBe(false);
  expect(named(decision, 'trustedSource').pass).toBe(true);
});

test('rejects differing releases without a legal version relation', async ({
  database,
}) => {
  const services = hub(database);
  await registerTarget(services);
  const { versionRelation: _versionRelation, ...input } = fullInput();
  const decision =
    await services.releaseAdmission.evaluateReleaseAdmission(input);
  expect(decision.outcome).toBe('rejected');
  expect(named(decision, 'versionRelation').pass).toBe(false);
  expect(named(decision, 'packageIdentity').pass).toBe(true);
});

test('rejects a downgrade', async ({ database }) => {
  const services = hub(database);
  await registerTarget(services);
  const decision = await services.releaseAdmission.evaluateReleaseAdmission(
    fullInput({ versionRelation: 'downgrade', targetReleaseId: 'rel-0' }),
  );
  expect(decision.outcome).toBe('rejected');
  expect(named(decision, 'versionRelation').pass).toBe(false);
});

test('AC-A08 rejects an unhealthy host', async ({ database }) => {
  const services = hub(database);
  await registerTarget(services);
  const decision = await services.releaseAdmission.evaluateReleaseAdmission(
    fullInput({
      host: {
        hostId: 'host-1',
        evidence: {
          status: 'failed',
          observedAt: '2026-11-30T00:00:00.000Z',
          capacity: 'exceeded',
        },
      },
    }),
  );
  expect(decision.outcome).toBe('rejected');
  expect(named(decision, 'hostHealthy').pass).toBe(false);
});

test('rejects missing host evidence', async ({ database }) => {
  const services = hub(database);
  await registerTarget(services);
  const { host: _host, ...input } = fullInput();
  const decision =
    await services.releaseAdmission.evaluateReleaseAdmission(input);
  expect(decision.outcome).toBe('rejected');
  expect(named(decision, 'hostHealthy').pass).toBe(false);
  expect(named(decision, 'versionRelation').pass).toBe(true);
});

test('AC-A06 rejects a publisher without release permission', async ({
  database,
}) => {
  const services = hub(database);
  await registerTarget(services);
  const decision = await services.releaseAdmission.evaluateReleaseAdmission(
    fullInput({ publisher: { actorId: 'publisher-1', permitted: false } }),
  );
  expect(decision.outcome).toBe('rejected');
  expect(named(decision, 'publisherPermission').pass).toBe(false);
  expect(named(decision, 'hostHealthy').pass).toBe(true);
});

test('AC-A07 rejects a missing approval', async ({ database }) => {
  const services = hub(database);
  await registerTarget(services);
  const { approval: _approval, ...input } = fullInput();
  const decision =
    await services.releaseAdmission.evaluateReleaseAdmission(input);
  expect(decision.outcome).toBe('rejected');
  expect(named(decision, 'approvalPresent').pass).toBe(false);
  expect(named(decision, 'publisherPermission').pass).toBe(true);
});

test('AC-A09 rejects a release that does not declare migration risk, backup, and rollback', async ({
  database,
}) => {
  const services = hub(database);
  await registerTarget(services);
  const { migration: _migration, ...input } = fullInput();
  const decision =
    await services.releaseAdmission.evaluateReleaseAdmission(input);
  expect(decision.outcome).toBe('rejected');
  expect(named(decision, 'migrationDeclared').pass).toBe(false);
  expect(named(decision, 'approvalPresent').pass).toBe(true);
});

test('AC-A01 stores a five-minute decision bound to the operation', async ({
  database,
}) => {
  const services = hub(database);
  await registerTarget(services);
  const decision = await services.releaseAdmission.evaluateReleaseAdmission(
    fullInput({
      operationId: 'op-1',
      bindingId: 'bind-1',
      policyHash: 'policy-a',
    }),
  );
  expect(decision.outcome).toBe('approved');
  expect(decision.operationId).toBe('op-1');
  expect(decision.bindingId).toBe('bind-1');
  expect(decision.releaseId).toBe('rel-2');
  expect(decision.artifactDigest).toBe(DIGEST);
  expect(decision.policyHash).toBe('policy-a');
  expect(decision.expiresAt).toBeTruthy();
  expect(
    Date.parse(decision.expiresAt ?? '') - Date.parse(decision.createdAt),
  ).toBe(ADMISSION_DECISION_TTL_MS);
});

test('an idempotent resubmit returns the original decision', async ({
  database,
}) => {
  const services = hub(database);
  await registerTarget(services);
  const input = fullInput({
    operationId: 'op-1',
    bindingId: 'bind-1',
    policyHash: 'policy-a',
  });
  const first = await services.releaseAdmission.evaluateReleaseAdmission(input);
  const second =
    await services.releaseAdmission.evaluateReleaseAdmission(input);
  expect(second.decisionId).toBe(first.decisionId);
  expect(
    (await services.releaseAdmission.listDecisions({ pageSize: 20 })).total,
  ).toBe(1);
});

test('AC-A10 rejects reuse of an approved decision for a different policy', async ({
  database,
}) => {
  const services = hub(database);
  await registerTarget(services);
  await services.releaseAdmission.evaluateReleaseAdmission(
    fullInput({
      operationId: 'op-1',
      bindingId: 'bind-1',
      policyHash: 'policy-a',
    }),
  );
  await expect(
    services.releaseAdmission.evaluateReleaseAdmission(
      fullInput({
        operationId: 'op-1',
        bindingId: 'bind-1',
        policyHash: 'policy-b',
      }),
    ),
  ).rejects.toMatchObject({
    reason: 'IDENTITY_HUB_ADMISSION_DECISION_REUSE',
  });
});

test('AC-A10 evaluates again for a new operation after the policy changes', async ({
  database,
}) => {
  const services = hub(database);
  await registerTarget(services);
  const first = await services.releaseAdmission.evaluateReleaseAdmission(
    fullInput({
      operationId: 'op-1',
      bindingId: 'bind-1',
      policyHash: 'policy-a',
    }),
  );
  const second = await services.releaseAdmission.evaluateReleaseAdmission(
    fullInput({
      operationId: 'op-2',
      bindingId: 'bind-1',
      policyHash: 'policy-b',
    }),
  );
  expect(second.decisionId).not.toBe(first.decisionId);
  expect(second.outcome).toBe('approved');
  expect(second.policyHash).toBe('policy-b');
});

test('accepts attemptId as the operation and rejects a mismatch', async ({
  database,
}) => {
  const services = hub(database);
  await registerTarget(services);
  const { operationId: _operationId, ...withoutOperation } = fullInput({
    bindingId: 'bind-1',
    policyHash: 'policy-a',
  });
  const decision = await services.releaseAdmission.evaluateReleaseAdmission({
    ...withoutOperation,
    attemptId: 'attempt-9',
  });
  expect(decision.operationId).toBe('attempt-9');
  expect(decision.outcome).toBe('approved');
  await expect(
    services.releaseAdmission.evaluateReleaseAdmission(
      fullInput({
        operationId: 'op-1',
        attemptId: 'attempt-other',
        bindingId: 'bind-1',
        policyHash: 'policy-a',
      }),
    ),
  ).rejects.toMatchObject({
    reason: 'IDENTITY_HUB_ADMISSION_ATTEMPT_MISMATCH',
  });
});

test('a different lease generation is a new decision', async ({ database }) => {
  const services = hub(database);
  await registerTarget(services);
  const first = await services.releaseAdmission.evaluateReleaseAdmission(
    fullInput({
      operationId: 'op-1',
      bindingId: 'bind-1',
      policyHash: 'policy-a',
      leaseGeneration: 1,
    }),
  );
  expect(first.leaseGeneration).toBe(1);
  const second = await services.releaseAdmission.evaluateReleaseAdmission(
    fullInput({
      operationId: 'op-1',
      bindingId: 'bind-1',
      policyHash: 'policy-a',
      leaseGeneration: 2,
    }),
  );
  expect(second.decisionId).not.toBe(first.decisionId);
  expect(second.leaseGeneration).toBe(2);
  expect(second.outcome).toBe('approved');
});

test('the requester cannot satisfy approval by approving their own request', async ({
  database,
}) => {
  const services = hub(database);
  await registerTarget(services);
  const decision = await services.releaseAdmission.evaluateReleaseAdmission(
    fullInput({
      publisher: {
        actorId: 'publisher-1',
        decisionRef: { assignmentId: 'asg-1', bindingId: 'bind-1' },
      },
      approval: {
        required: true,
        requestRef: {
          requestId: 'req-1',
          decision: 'approved',
          approverId: 'publisher-1',
        },
      },
    }),
  );
  expect(decision.outcome).toBe('rejected');
  expect(named(decision, 'approvalPresent').pass).toBe(false);
});

test('an expired decision is evaluated again', async ({ database }) => {
  let now = new Date('2026-11-30T00:00:00.000Z');
  const outbox = new InMemoryOutboxPublisher();
  const services = createIdentityHubServices(
    new HubRuntime(database, outbox, () => now),
  );
  await registerTarget(services);
  const input = fullInput({
    operationId: 'op-1',
    bindingId: 'bind-1',
    policyHash: 'policy-a',
  });
  const first = await services.releaseAdmission.evaluateReleaseAdmission(input);
  now = new Date(now.getTime() + ADMISSION_DECISION_TTL_MS + 1000);
  const second =
    await services.releaseAdmission.evaluateReleaseAdmission(input);
  expect(second.decisionId).not.toBe(first.decisionId);
  expect(second.outcome).toBe('approved');
});

test('evidence refs approve a release without caller booleans', async ({
  database,
}) => {
  const services = hub(database);
  await registerTarget(services);
  const decision = await services.releaseAdmission.evaluateReleaseAdmission(
    fullInput({
      artifact: {
        ...fullInput().artifact,
        buildAttestation: signedAttestation(),
      },
      host: {
        hostId: 'host-1',
        evidence: {
          status: 'healthy',
          capacity: 'available',
          observedAt: '2026-11-30T00:00:00.000Z',
        },
      },
      publisher: {
        actorId: 'publisher-1',
        decisionRef: { assignmentId: 'asg-1', bindingId: 'bind-1' },
      },
      approval: {
        requestRef: {
          requestId: 'req-1',
          decision: 'approved',
          approverId: 'approver-1',
        },
      },
    }),
  );
  expect(decision.outcome).toBe('approved');
  expect(named(decision, 'trustedSource').pass).toBe(true);
  expect(named(decision, 'publisherPermission').pass).toBe(true);
  expect(named(decision, 'approvalPresent').pass).toBe(true);
  expect(named(decision, 'hostHealthy').pass).toBe(true);
});

test('a partial attestation fails even when verified is true', async ({
  database,
}) => {
  const services = hub(database);
  await registerTarget(services);
  const decision = await services.releaseAdmission.evaluateReleaseAdmission(
    fullInput({
      artifact: {
        ...fullInput().artifact,
        buildAttestation: {
          verified: true,
          source: 'registry.example/meeting',
          signature: 'sig',
        },
      },
    }),
  );
  expect(decision.outcome).toBe('rejected');
  expect(named(decision, 'trustedSource').pass).toBe(false);
  expect(named(decision, 'trustedSource').detail).toContain(
    'A verified flag is not evidence.',
  );
});

test('T08 rejects a verified flag with no signature', async ({ database }) => {
  const services = hub(database);
  await registerTarget(services);
  const decision = await services.releaseAdmission.evaluateReleaseAdmission(
    fullInput({
      artifact: {
        ...fullInput().artifact,
        trustedSource: REPO,
        buildAttestation: { verified: true },
      },
    }),
  );
  expect(decision.outcome).toBe('rejected');
  expect(named(decision, 'trustedSource').detail).toBe(
    'A verified flag is not evidence.',
  );
});

test('T08 rejects an untrusted repository and workflow', async ({
  database,
}) => {
  const services = hub(database);
  await registerTarget(services);
  const otherRepo = 'git@example.com:org/other.git';
  const untrustedRepo =
    await services.releaseAdmission.evaluateReleaseAdmission(
      fullInput({
        operationId: 'op-untrusted-repo',
        artifact: {
          ...fullInput().artifact,
          buildAttestation: signedAttestation({ repository: otherRepo }),
        },
      }),
    );
  expect(named(untrustedRepo, 'trustedSource').detail).toBe(
    'Attested repository is not allowed by the trust policy.',
  );
  const untrustedWorkflow =
    await services.releaseAdmission.evaluateReleaseAdmission(
      fullInput({
        operationId: 'op-untrusted-workflow',
        artifact: {
          ...fullInput().artifact,
          buildAttestation: signedAttestation({
            workflowId: 'untrusted.yml',
          }),
        },
      }),
    );
  expect(named(untrustedWorkflow, 'trustedSource').detail).toBe(
    'Attested workflow is not allowed by the trust policy.',
  );
});

test('T08 fails closed when a production deployment has no trust policy', async ({
  database,
}) => {
  const previous = process.env.IDENTITY_HUB_ATTESTATION_TRUST_POLICY;
  delete process.env.IDENTITY_HUB_ATTESTATION_TRUST_POLICY;
  try {
    const services = hub(database);
    await registerTarget(services);
    const decision =
      await services.releaseAdmission.evaluateReleaseAdmission(fullInput());
    expect(decision.outcome).toBe('rejected');
    expect(named(decision, 'trustedSource').detail).toContain('fails closed');
  } finally {
    if (previous === undefined) {
      delete process.env.IDENTITY_HUB_ATTESTATION_TRUST_POLICY;
    } else {
      process.env.IDENTITY_HUB_ATTESTATION_TRUST_POLICY = previous;
    }
  }
});

test('an unprotected environment does not require approval', async ({
  database,
}) => {
  const services = hub(database);
  await registerTarget(services);
  const { approval: _approval, ...rest } = fullInput();
  const decision = await services.releaseAdmission.evaluateReleaseAdmission({
    ...rest,
    approval: { required: false },
  });
  expect(named(decision, 'approvalPresent').pass).toBe(true);
  expect(decision.outcome).toBe('approved');
});
