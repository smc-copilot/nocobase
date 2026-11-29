import { createHash, randomBytes } from 'node:crypto';

/** Header a business app sends to authenticate one deployment to the resolve API. */
export const DEPLOYMENT_KEY_HEADER = 'x-identity-hub-deployment-key';

/** SHA-256 hex digest of a deployment API key. The plaintext is never stored. */
export function hashDeploymentKey(key: string): string {
  return createHash('sha256').update(key).digest('hex');
}

/** A new deployment API key. Callers return it once and store only {@link hashDeploymentKey}. */
export function generateDeploymentKey(): string {
  return randomBytes(32).toString('base64url');
}
