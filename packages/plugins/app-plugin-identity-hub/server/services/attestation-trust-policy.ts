import {
  attestationRefsMatch,
  type AttestationTrustClaims,
  type BuildAttestationEvidence,
  type BuildAttestationVerifier,
} from './build-attestation.js';

/**
 * Allowlists for a signed build attestation.
 * `issuer` is the signed builder, `ref` is the signed branch, `workflow` is
 * `workflowId`. An empty list is not "allow all"; a missing or partial policy
 * is treated as absent so admission can fail closed.
 */
export interface AttestationTrustPolicy {
  readonly policyRevision: string;
  readonly issuers: readonly string[];
  readonly repositories: readonly string[];
  readonly workflowIds: readonly string[];
  readonly refs: readonly string[];
}

export interface AttestationTrustDecision {
  readonly pass: boolean;
  readonly detail: string;
  readonly policyRevision: string | null;
}

export const ATTESTATION_TRUST_POLICY_ENV =
  'IDENTITY_HUB_ATTESTATION_TRUST_POLICY';

export const ATTESTATION_TRUST_POLICY_REVISION_ENV =
  'IDENTITY_HUB_ATTESTATION_TRUST_POLICY_REVISION';

export const ATTESTATION_TRUST_ISSUERS_ENV =
  'IDENTITY_HUB_ATTESTATION_TRUST_ISSUERS';

export const ATTESTATION_TRUST_REPOSITORIES_ENV =
  'IDENTITY_HUB_ATTESTATION_TRUST_REPOSITORIES';

export const ATTESTATION_TRUST_WORKFLOWS_ENV =
  'IDENTITY_HUB_ATTESTATION_TRUST_WORKFLOWS';

export const ATTESTATION_TRUST_REFS_ENV = 'IDENTITY_HUB_ATTESTATION_TRUST_REFS';

const NON_PRODUCTION_ENVIRONMENTS = new Set(['dev', 'test']);

/**
 * prod, staging, and an unknown environment are production-like.
 * Only an explicit dev or test environment is not.
 */
export function isProductionLikeEnvironment(
  environment: string | null | undefined,
): boolean {
  const name = environment?.trim().toLowerCase();
  if (!name) return true;
  return !NON_PRODUCTION_ENVIRONMENTS.has(name);
}

export function parseAttestationTrustPolicy(
  value: unknown,
): AttestationTrustPolicy | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  const policyRevision =
    typeof record.policyRevision === 'string'
      ? record.policyRevision.trim()
      : '';
  const issuers = asList(record.issuers ?? record.issuer);
  const repositories = asList(record.repositories ?? record.repository);
  const workflowIds = asList(
    record.workflowIds ?? record.workflows ?? record.workflow,
  );
  const refs = asList(record.refs ?? record.ref);
  if (!policyRevision || !issuers || !repositories || !workflowIds || !refs) {
    return null;
  }
  return { policyRevision, issuers, repositories, workflowIds, refs };
}

/** JSON object, or the discrete allowlist variables. Incomplete input is null. */
export function attestationTrustPolicyFromEnv(
  env: NodeJS.ProcessEnv = process.env,
): AttestationTrustPolicy | null {
  const json = env[ATTESTATION_TRUST_POLICY_ENV]?.trim();
  if (json) {
    try {
      return parseAttestationTrustPolicy(JSON.parse(json));
    } catch {
      return null;
    }
  }
  const revision = env[ATTESTATION_TRUST_POLICY_REVISION_ENV]?.trim() ?? '';
  const issuers = splitList(env[ATTESTATION_TRUST_ISSUERS_ENV]);
  const repositories = splitList(env[ATTESTATION_TRUST_REPOSITORIES_ENV]);
  const workflowIds = splitList(env[ATTESTATION_TRUST_WORKFLOWS_ENV]);
  const refs = splitList(env[ATTESTATION_TRUST_REFS_ENV]);
  if (
    !revision &&
    issuers.length === 0 &&
    repositories.length === 0 &&
    workflowIds.length === 0 &&
    refs.length === 0
  ) {
    return null;
  }
  return parseAttestationTrustPolicy({
    policyRevision: revision,
    issuers,
    repositories,
    workflowIds,
    refs,
  });
}

export function evaluateAttestationTrust(input: {
  readonly attestation: BuildAttestationEvidence | undefined;
  readonly artifactDigest: string | undefined;
  readonly selfReportedSource?: string;
  readonly policy: AttestationTrustPolicy | null;
  readonly verifier: BuildAttestationVerifier;
  readonly productionLike: boolean;
  readonly allowedRepositories: readonly string[];
}): AttestationTrustDecision {
  const attestation = input.attestation;
  const reported =
    filled(input.selfReportedSource) ?? filled(attestation?.source);
  if (!attestation || !isCompleteAttestation(attestation)) {
    if (attestation?.verified === true) {
      return fail('A verified flag is not evidence.');
    }
    if (reported) {
      return fail('Uploader-reported source is not evidence.');
    }
    return fail(
      'Build attestation is missing or incomplete. A verified flag is not evidence.',
    );
  }
  if (input.productionLike && !input.policy) {
    return fail(
      'Attestation trust policy is not configured. Production-like admission fails closed.',
    );
  }
  const verified = input.verifier.verify(attestation);
  if (!verified.ok) {
    return fail(verified.reason);
  }
  const digest = filled(input.artifactDigest);
  if (!digest || verified.claims.artifactSha256 !== digest) {
    return fail('Attested artifact digest does not match the artifact digest.');
  }
  if (input.policy) {
    const policyFailure = policyMismatch(verified.claims, input.policy);
    if (policyFailure) return fail(policyFailure);
  }
  if (
    !verified.claims.repository ||
    !input.allowedRepositories.includes(verified.claims.repository)
  ) {
    return fail('Attested repository is not an allowed artifact source.');
  }
  if (reported && reported !== verified.claims.repository) {
    return fail(
      'Uploader-reported source does not match the signed repository.',
    );
  }
  if (input.policy) {
    return {
      pass: true,
      policyRevision: input.policy.policyRevision,
      detail: `Build attestation signature is valid under trust policy ${input.policy.policyRevision}.`,
    };
  }
  return {
    pass: true,
    policyRevision: null,
    detail:
      'Build attestation signature is valid and the repository is allowed.',
  };
}

function policyMismatch(
  claims: AttestationTrustClaims,
  policy: AttestationTrustPolicy,
): string | null {
  if (!policy.issuers.includes(claims.issuer)) {
    return 'Attested issuer is not allowed by the trust policy.';
  }
  if (!policy.repositories.includes(claims.repository)) {
    return 'Attested repository is not allowed by the trust policy.';
  }
  if (!policy.workflowIds.includes(claims.workflowId)) {
    return 'Attested workflow is not allowed by the trust policy.';
  }
  const refAllowed = policy.refs.some((entry) =>
    attestationRefsMatch(claims.ref, entry),
  );
  if (!refAllowed) {
    return 'Attested ref is not allowed by the trust policy.';
  }
  return null;
}

function isCompleteAttestation(attestation: BuildAttestationEvidence): boolean {
  return Boolean(
    filled(attestation.signature) &&
    filled(attestation.repository) &&
    filled(attestation.artifactSha256) &&
    filled(attestation.keyId),
  );
}

function fail(detail: string): AttestationTrustDecision {
  return { pass: false, detail, policyRevision: null };
}

function filled(value: string | null | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
}

function asList(value: unknown): string[] | null {
  if (typeof value === 'string') {
    const item = value.trim();
    return item ? [item] : null;
  }
  if (!Array.isArray(value) || value.length === 0) return null;
  const items: string[] = [];
  for (const entry of value) {
    if (typeof entry !== 'string') return null;
    const trimmed = entry.trim();
    if (!trimmed) return null;
    items.push(trimmed);
  }
  return items;
}

function splitList(value: string | undefined): string[] {
  return (value ?? '')
    .split(',')
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
}
