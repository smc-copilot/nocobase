import { createHash } from 'node:crypto';

export interface InitRequestPayload {
  readonly mode: string;
  readonly casdoorUserId: string;
  readonly templates: readonly string[];
}

export function canonicalRequestJson(payload: InitRequestPayload): string {
  return JSON.stringify({
    mode: payload.mode,
    casdoorUserId: payload.casdoorUserId,
    templates: [...payload.templates],
  });
}

export function requestDigest(payload: InitRequestPayload): string {
  return createHash('sha256')
    .update(canonicalRequestJson(payload))
    .digest('hex');
}

export function sameInitRequest(
  storedHash: string | null | undefined,
  payload: InitRequestPayload,
): boolean {
  if (!storedHash) return false;
  const digest = requestDigest(payload);
  if (storedHash === digest) return true;
  const canonical = canonicalRequestJson(payload);
  if (storedHash === canonical) return true;
  try {
    const parsed = JSON.parse(storedHash) as {
      mode?: string;
      casdoorUserId?: string;
      templates?: unknown;
    };
    return (
      parsed.mode === payload.mode &&
      parsed.casdoorUserId === payload.casdoorUserId &&
      JSON.stringify(parsed.templates ?? []) ===
        JSON.stringify(payload.templates)
    );
  } catch {
    return false;
  }
}

export function locatorFromStoredHash(
  storedHash: string | null | undefined,
): string {
  if (!storedHash) return '';
  try {
    const parsed = JSON.parse(storedHash) as { casdoorUserId?: string };
    return String(parsed.casdoorUserId ?? '');
  } catch {
    return '';
  }
}
