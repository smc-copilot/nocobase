import { createPublicKey, verify } from 'node:crypto';

/**
 * Signed fields, in this order. `scripts/lib/app-artifact.mjs` uses the same
 * list and the same JSON encoding. `signature` is not part of the payload.
 */
export const BUILD_ATTESTATION_SIGNED_FIELDS = [
  'repository',
  'branch',
  'commitSha',
  'packageName',
  'appId',
  'buildVersion',
  'artifactSha256',
  'builder',
  'workflowId',
  'buildTimestamp',
  'keyId',
] as const;

export interface BuildAttestationEvidence {
  readonly repository?: string;
  readonly branch?: string;
  readonly commitSha?: string;
  readonly packageName?: string;
  readonly appId?: string;
  readonly buildVersion?: string;
  readonly artifactSha256?: string;
  readonly builder?: string;
  readonly workflowId?: string;
  readonly buildTimestamp?: string;
  readonly signature?: string;
  readonly keyId?: string;
  /**
   * Unsigned. Compared with the signed `builder` and rejected when it
   * disagrees. It is not evidence on its own.
   */
  readonly issuer?: string;
  /**
   * Unsigned. Compared with the signed `branch` and rejected when it
   * disagrees. It is not evidence on its own.
   */
  readonly ref?: string;
  /** Ignored. A caller boolean is not evidence. */
  readonly verified?: boolean;
  readonly source?: string;
}

/**
 * Claims taken from a signature the verifier checked. `issuer` is the signed
 * `builder`. `ref` is the signed `branch`. Unsigned caller fields are not
 * copied in unless they match those signed values.
 */
export interface AttestationTrustClaims {
  readonly issuer: string;
  readonly repository: string;
  readonly workflowId: string;
  readonly ref: string;
  readonly artifactSha256: string;
}

export type AttestationVerifyResult =
  | { readonly ok: true; readonly claims: AttestationTrustClaims }
  | { readonly ok: false; readonly reason: string; readonly blocked?: boolean };

/** Pluggable signature check. A `verified` flag is never enough to return ok. */
export interface BuildAttestationVerifier {
  readonly name: string;
  verify(attestation: BuildAttestationEvidence): AttestationVerifyResult;
}

export const ATTESTATION_VERIFIER_ENV = 'IDENTITY_HUB_ATTESTATION_VERIFIER';

export const ATTESTATION_PUBLIC_KEY_ENV = 'IDENTITY_HUB_ATTESTATION_PUBLIC_KEY';

export function attestationPublicKeyFromEnv(
  env: NodeJS.ProcessEnv = process.env,
): string {
  return env[ATTESTATION_PUBLIC_KEY_ENV]?.trim() ?? '';
}

/**
 * Canonical payload. The same `field=value` lines, in this order, are what
 * `scripts/lib/app-artifact.mjs` signs. Missing fields are empty strings.
 */
export function canonicalBuildAttestation(
  attestation: BuildAttestationEvidence | Record<string, unknown>,
): string {
  return BUILD_ATTESTATION_SIGNED_FIELDS.map((field) => {
    const value = attestation[field];
    return `${field}=${typeof value === 'string' ? value : ''}`;
  }).join('\n');
}

export function normalizePem(value: string): string {
  const trimmed = value.trim();
  return trimmed.includes('\\n') ? trimmed.replace(/\\n/g, '\n') : trimmed;
}

/** True only when the signature verifies. A `verified` flag is not consulted. */
export function verifyBuildAttestationSignature(
  attestation: BuildAttestationEvidence,
  publicKeyPem: string,
): boolean {
  const signature = attestation.signature?.trim();
  const pem = publicKeyPem.trim();
  if (!signature || !pem) return false;
  try {
    return verify(
      null,
      Buffer.from(canonicalBuildAttestation(attestation)),
      createPublicKey(normalizePem(pem)),
      Buffer.from(signature, 'base64'),
    );
  } catch {
    return false;
  }
}

function filled(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
}

/**
 * Ed25519 (or the key's own algorithm) verifier. Unit tests pass an explicit
 * public key. A missing key fails closed. This does not consult `verified`.
 */
export function createEd25519BuildAttestationVerifier(
  publicKeyPem: string,
): BuildAttestationVerifier {
  return {
    name: 'ed25519',
    verify(attestation) {
      const pem = publicKeyPem.trim();
      if (!pem) {
        return {
          ok: false,
          reason: 'Trusted attestation public key is not configured.',
        };
      }
      if (!attestation.signature?.trim()) {
        return {
          ok: false,
          reason: attestation.verified
            ? 'A verified flag is not evidence.'
            : 'Build attestation signature is missing.',
        };
      }
      if (!verifyBuildAttestationSignature(attestation, pem)) {
        return {
          ok: false,
          reason: 'Build attestation signature is not valid.',
        };
      }
      const issuer = filled(attestation.builder);
      const ref = filled(attestation.branch);
      const repository = filled(attestation.repository);
      const workflowId = filled(attestation.workflowId);
      const artifactSha256 = filled(attestation.artifactSha256);
      if (!issuer || !ref || !repository || !workflowId || !artifactSha256) {
        return {
          ok: false,
          reason:
            'Signed attestation is missing an issuer, repository, workflow, or ref.',
        };
      }
      const reportedIssuer = filled(attestation.issuer);
      if (reportedIssuer && reportedIssuer !== issuer) {
        return {
          ok: false,
          reason: 'Uploader-reported issuer is not evidence.',
        };
      }
      const reportedRef = filled(attestation.ref);
      if (reportedRef && !attestationRefsMatch(reportedRef, ref)) {
        return {
          ok: false,
          reason: 'Uploader-reported ref is not evidence.',
        };
      }
      return {
        ok: true,
        claims: {
          issuer,
          repository,
          workflowId,
          ref,
          artifactSha256,
        },
      };
    },
  };
}

/**
 * Placeholder for a GitHub Actions OIDC verifier. It never returns ok.
 * Minting a token in the same job, or self-verifying an ephemeral key, is
 * not Gate PASS evidence. The positive OIDC path stays BLOCKED.
 */
export function createGitHubOidcBuildAttestationVerifier(): BuildAttestationVerifier {
  return {
    name: 'github-oidc',
    verify() {
      return {
        ok: false,
        blocked: true,
        reason:
          'GitHub Actions OIDC attestation verification is BLOCKED. A same-job token or ephemeral key is not Gate PASS evidence.',
      };
    },
  };
}

export function attestationVerifierFromEnv(
  env: NodeJS.ProcessEnv = process.env,
): BuildAttestationVerifier {
  const name = env[ATTESTATION_VERIFIER_ENV]?.trim() || 'ed25519';
  if (name === 'github-oidc') return createGitHubOidcBuildAttestationVerifier();
  if (name === 'ed25519') {
    return createEd25519BuildAttestationVerifier(
      attestationPublicKeyFromEnv(env),
    );
  }
  return {
    name,
    verify() {
      return {
        ok: false,
        blocked: true,
        reason: `Attestation verifier "${name}" is not configured.`,
      };
    },
  };
}

/** True when both strings name the same branch or tag ref. */
export function attestationRefsMatch(left: string, right: string): boolean {
  return refForms(left).has(right.trim()) || refForms(right).has(left.trim());
}

function refForms(ref: string): Set<string> {
  const value = ref.trim();
  const forms = new Set<string>([value]);
  const prefixed = value.match(/^refs\/(?:heads|tags)\/(.+)$/u);
  if (prefixed?.[1]) forms.add(prefixed[1]);
  else if (value) forms.add(`refs/heads/${value}`);
  return forms;
}
