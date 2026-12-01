import { createPrivateKey, generateKeyPairSync, sign } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import {
  attestationTrustPolicyFromEnv,
  evaluateAttestationTrust,
  isProductionLikeEnvironment,
  parseAttestationTrustPolicy,
  type AttestationTrustPolicy,
} from '../../server/services/attestation-trust-policy.js';
import {
  canonicalBuildAttestation,
  createEd25519BuildAttestationVerifier,
  createGitHubOidcBuildAttestationVerifier,
  type BuildAttestationEvidence,
} from '../../server/services/build-attestation.js';
import { evaluateReleaseChecks } from '../../server/services/release-admission.js';

const REPO = 'git@example.com:org/meeting.git';
const OTHER = 'git@example.com:org/other.git';
const DIGEST = `sha256:${'b'.repeat(64)}`;
const { publicKey, privateKey } = generateKeyPairSync('ed25519');
const publicPem = publicKey.export({ type: 'spki', format: 'pem' }).toString();
const privatePem = privateKey
  .export({ type: 'pkcs8', format: 'pem' })
  .toString();

const policy: AttestationTrustPolicy = {
  policyRevision: 'test-1',
  issuers: ['github-actions'],
  repositories: [REPO],
  workflowIds: ['v3-app-artifact-attestation'],
  refs: ['refs/heads/main'],
};

function signed(
  overrides: Record<string, string> = {},
): BuildAttestationEvidence {
  const attestation: Record<string, string> = {
    repository: REPO,
    branch: 'main',
    commitSha: 'a'.repeat(40),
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
    createPrivateKey(privatePem),
  ).toString('base64');
  return attestation;
}

function decide(
  attestation: BuildAttestationEvidence | undefined,
  overrides: Partial<Parameters<typeof evaluateAttestationTrust>[0]> = {},
) {
  return evaluateAttestationTrust({
    attestation,
    artifactDigest: DIGEST,
    policy,
    verifier: createEd25519BuildAttestationVerifier(publicPem),
    productionLike: true,
    allowedRepositories: [REPO, OTHER],
    ...overrides,
  });
}

describe('attestation trust policy', () => {
  it('parses a JSON policy and discrete allowlists, and rejects a partial one', () => {
    expect(parseAttestationTrustPolicy(policy)).toEqual(policy);
    expect(
      attestationTrustPolicyFromEnv({
        IDENTITY_HUB_ATTESTATION_TRUST_POLICY_REVISION: 'rev-2',
        IDENTITY_HUB_ATTESTATION_TRUST_ISSUERS: 'github-actions',
        IDENTITY_HUB_ATTESTATION_TRUST_REPOSITORIES: REPO,
        IDENTITY_HUB_ATTESTATION_TRUST_WORKFLOWS: 'v3-app-artifact-attestation',
        IDENTITY_HUB_ATTESTATION_TRUST_REFS: 'main',
      }),
    ).toMatchObject({ policyRevision: 'rev-2', issuers: ['github-actions'] });
    expect(
      attestationTrustPolicyFromEnv({
        IDENTITY_HUB_ATTESTATION_TRUST_POLICY: '{',
      }),
    ).toBeNull();
    expect(
      parseAttestationTrustPolicy({
        policyRevision: 'x',
        issuers: [],
        repositories: [REPO],
        workflowIds: ['v3-app-artifact-attestation'],
        refs: ['main'],
      }),
    ).toBeNull();
  });

  it('treats prod, staging, and an unknown environment as production-like', () => {
    expect(isProductionLikeEnvironment('prod')).toBe(true);
    expect(isProductionLikeEnvironment('staging')).toBe(true);
    expect(isProductionLikeEnvironment(undefined)).toBe(true);
    expect(isProductionLikeEnvironment('dev')).toBe(false);
    expect(isProductionLikeEnvironment('test')).toBe(false);
  });

  it('rejects a verified flag and an uploader self-report', () => {
    expect(decide({ verified: true }).detail).toBe(
      'A verified flag is not evidence.',
    );
    expect(decide(undefined, { selfReportedSource: REPO }).detail).toBe(
      'Uploader-reported source is not evidence.',
    );
    expect(
      decide({ verified: true, source: REPO, signature: 'sig' }).detail,
    ).toBe('A verified flag is not evidence.');
  });

  it('rejects an Ed25519 signature that does not verify', () => {
    const attestation = {
      ...signed(),
      signature: Buffer.from('not-the-signature').toString('base64'),
    };
    expect(decide(attestation).detail).toBe(
      'Build attestation signature is not valid.',
    );
  });

  it('rejects an untrusted repository, workflow, issuer, and ref', () => {
    expect(decide(signed({ repository: OTHER })).detail).toBe(
      'Attested repository is not allowed by the trust policy.',
    );
    expect(decide(signed({ workflowId: 'untrusted.yml' })).detail).toBe(
      'Attested workflow is not allowed by the trust policy.',
    );
    expect(decide(signed({ builder: 'someone-else' })).detail).toBe(
      'Attested issuer is not allowed by the trust policy.',
    );
    expect(decide(signed({ branch: 'feature' })).detail).toBe(
      'Attested ref is not allowed by the trust policy.',
    );
  });

  it('accepts a signed attestation under the allowlist policy', () => {
    const decision = decide({ ...signed(), verified: true });
    expect(decision.pass).toBe(true);
    expect(decision.policyRevision).toBe('test-1');
    expect(decision.detail).toContain('trust policy test-1');
  });

  it('fails closed for a production-like check when the policy is missing', () => {
    expect(decide(signed(), { policy: null }).detail).toContain('fails closed');
    const accepted = decide(signed(), {
      policy: null,
      productionLike: false,
    });
    expect(accepted.pass).toBe(true);
    expect(accepted.policyRevision).toBeNull();
  });

  it('does not treat GitHub OIDC self-verification as a pass', () => {
    const verifier = createGitHubOidcBuildAttestationVerifier();
    const verified = verifier.verify(signed());
    expect(verified.ok).toBe(false);
    if (!verified.ok) expect(verified.blocked).toBe(true);
    expect(decide(signed(), { verifier }).detail).toContain('BLOCKED');
  });

  it('rejects an unsigned issuer that disagrees with the signed builder', () => {
    const attestation = {
      ...signed(),
      issuer: 'https://token.actions.githubusercontent.com',
    };
    expect(decide(attestation).detail).toBe(
      'Uploader-reported issuer is not evidence.',
    );
  });

  it('wires the policy into release admission for a production snapshot', () => {
    const artifact = {
      repository: REPO,
      branch: 'main',
      commit: 'a'.repeat(40),
      packageName: '@nocobase/app-meeting',
      appId: 'meeting',
      artifactDigest: DIGEST,
      buildAttestation: signed(),
    };
    const input = {
      deploymentId: 'meeting-prod',
      artifact,
    };
    const snapshot = {
      app: null,
      deployment: {
        deploymentId: 'meeting-prod',
        appId: 'meeting',
        status: 'active',
        releaseEligible: true,
        currentReleaseId: null,
        allowedHosts: ['host-1'],
        allowedArtifactSources: [REPO],
        environment: 'prod',
      },
    };
    const denied = evaluateReleaseChecks(snapshot, input, {
      policy: null,
      verifier: createEd25519BuildAttestationVerifier(publicPem),
    }).find((item) => item.name === 'trustedSource');
    expect(denied?.pass).toBe(false);
    const allowed = evaluateReleaseChecks(snapshot, input, {
      policy,
      verifier: createEd25519BuildAttestationVerifier(publicPem),
    }).find((item) => item.name === 'trustedSource');
    expect(allowed?.pass).toBe(true);
  });
});
