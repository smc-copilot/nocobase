import { portalError } from '../../errors.js';

/** Opaque positive integer id, stored and compared as a string. */
const PROBE_TENANT_ID = /^[1-9][0-9]{0,18}$/u;

export function normalizeProbeTenantId(
  value: string | null | undefined,
): string | null {
  if (value === undefined || value === null) return null;
  const text = value.trim();
  if (!text) return null;
  if (!PROBE_TENANT_ID.test(text)) {
    throw portalError(
      'INVALID_ARGUMENT',
      'INVALID_PROBE_TENANT_ID',
      'probeTenantId must be a WeKnora positive integer id stored as a string.',
    );
  }
  return text;
}

export function probeTenantInScope(
  probeTenantId: string,
  spaceIds: readonly string[],
): boolean {
  if (spaceIds.length === 0) return true;
  return spaceIds.includes(probeTenantId);
}
