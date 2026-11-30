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
  /** Ignored. A caller boolean is not evidence. */
  readonly verified?: boolean;
  readonly source?: string;
}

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
