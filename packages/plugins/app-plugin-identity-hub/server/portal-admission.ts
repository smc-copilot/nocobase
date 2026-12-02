import { timingSafeEqual } from 'node:crypto';

import { hubError } from './errors.js';

export const PORTAL_ADMISSION_KEY_HEADER =
  'x-identity-hub-portal-admission-key';
export const PORTAL_ADMISSION_KEY_ENV = 'IDENTITY_HUB_PORTAL_ADMISSION_KEY';

/**
 * Portal lists Hub Memberships with this shared secret. It is not a Casdoor
 * token and it is not a business-app JWT. Leave the env unset to fail closed.
 */
export function requirePortalAdmissionKey(
  presented: string | undefined,
  env: Readonly<Record<string, string | undefined>> = process.env,
): void {
  const expected = env[PORTAL_ADMISSION_KEY_ENV]?.trim() ?? '';
  if (!expected) {
    throw hubError(
      'UNAVAILABLE',
      'IDENTITY_HUB_PORTAL_ADMISSION_UNCONFIGURED',
      'Portal admission is not configured on Identity Hub.',
    );
  }
  const received = presented?.trim() ?? '';
  if (!received || !safeEqual(received, expected)) {
    throw hubError(
      'UNAUTHENTICATED',
      'IDENTITY_HUB_PORTAL_ADMISSION_INVALID',
      'The portal admission key is missing or invalid.',
    );
  }
}

function safeEqual(left: string, right: string): boolean {
  const leftBuffer = Buffer.from(left);
  const rightBuffer = Buffer.from(right);
  if (leftBuffer.length !== rightBuffer.length) return false;
  return timingSafeEqual(leftBuffer, rightBuffer);
}
