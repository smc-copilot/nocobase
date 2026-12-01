import { createPrivateKey, generateKeyPairSync, sign } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import { canonicalBuildAttestation } from '../../server/services/build-attestation.js';
import {
  evaluateReleaseChecks,
  type ReleaseAdmissionInput,
} from '../../server/services/release-admission.js';

const REPO = 'git@example.com:org/meeting.git';
const COMMIT = 'a'.repeat(40);
const DIGEST = `sha256:${'b'.repeat(64)}`;
const { publicKey, privateKey } = generateKeyPairSync('ed25519');
process.env.IDENTITY_HUB_ATTESTATION_PUBLIC_KEY = publicKey
  .export({ type: 'spki', format: 'pem' })
  .toString();
process.env.IDENTITY_HUB_ATTESTATION_TRUST_POLICY = JSON.stringify({
  policyRevision: 'test-1',
  issuers: ['github-actions'],
  repositories: [REPO],
  workflowIds: ['v3-app-artifact-attestation'],
  refs: ['main'],
});
const privatePem = privateKey
  .export({ type: 'pkcs8', format: 'pem' })
  .toString();

function signedAttestation(): Record<string, string> {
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
  };
  attestation.signature = sign(
    null,
    Buffer.from(canonicalBuildAttestation(attestation)),
    createPrivateKey(privatePem),
  ).toString('base64');
  return attestation;
}

const snapshot = {
  app: {
    appId: 'meeting',
    packageName: '@nocobase/app-meeting',
    repository: REPO,
    sourceCommit: COMMIT,
    releaseEligible: true,
    status: 'active',
  },
  deployment: {
    deploymentId: 'meeting-prod',
    appId: 'meeting',
    status: 'active',
    releaseEligible: true,
    currentReleaseId: 'rel-1',
    allowedHosts: ['host-1'],
    allowedArtifactSources: [REPO],
    environment: 'prod',
  },
};

function input(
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
      requestRef: {
        requestId: 'req-1',
        decision: 'approved',
        approverId: 'approver-1',
      },
    },
    migration: { risk: 'low', backup: 'snapshot-1', rollback: 'rel-1' },
    ...overrides,
  };
}

function failed(body: ReleaseAdmissionInput, name: string): boolean {
  const check = evaluateReleaseChecks(snapshot, body).find(
    (item) => item.name === name,
  );
  return check?.pass === false;
}

describe('release admission checks', () => {
  it('passes all 13 checks when the evidence is complete', () => {
    const checks = evaluateReleaseChecks(snapshot, input());
    expect(checks.every((item) => item.pass)).toBe(true);
  });

  it('rejects a suspended application', () => {
    expect(
      failed(input(), 'registryActive') ||
        evaluateReleaseChecks(
          {
            ...snapshot,
            app: { ...snapshot.app, status: 'suspended' },
          },
          input(),
        ).some((item) => item.name === 'registryActive' && !item.pass),
    ).toBe(true);
  });

  it('rejects a suspended environment', () => {
    const checks = evaluateReleaseChecks(
      {
        ...snapshot,
        deployment: { ...snapshot.deployment, status: 'suspended' },
      },
      input(),
    );
    expect(checks.find((item) => item.name === 'environmentActive')?.pass).toBe(
      false,
    );
  });

  it('rejects an untrusted source, a digest mismatch, and a verified flag', () => {
    expect(
      failed(
        input({
          artifact: {
            ...input().artifact,
            buildAttestation: { verified: true, source: REPO },
          },
        }),
        'trustedSource',
      ),
    ).toBe(true);
    expect(
      failed(
        input({
          artifact: {
            ...input().artifact,
            artifactDigest: `sha256:${'c'.repeat(64)}`,
          },
        }),
        'manifestDigest',
      ),
    ).toBe(true);
  });

  it('rejects a publisher, approval, host, or migration fact that is missing', () => {
    const { publisher: _publisher, ...withoutPublisher } = input();
    const { approval: _approval, ...withoutApproval } = input();
    const { host: _host, ...withoutHost } = input();
    const { migration: _migration, ...withoutMigration } = input();
    expect(failed(withoutPublisher, 'publisherPermission')).toBe(true);
    expect(failed(withoutApproval, 'approvalPresent')).toBe(true);
    expect(failed(withoutHost, 'hostHealthy')).toBe(true);
    expect(failed(withoutMigration, 'migrationDeclared')).toBe(true);
  });

  it('accepts an unprotected environment that does not require approval', () => {
    const { approval: _approval, ...rest } = input();
    const checks = evaluateReleaseChecks(snapshot, {
      ...rest,
      approval: { required: false },
    });
    expect(checks.find((item) => item.name === 'approvalPresent')?.pass).toBe(
      true,
    );
  });
});
