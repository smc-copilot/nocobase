import { createHash, randomUUID } from 'node:crypto';

/** Stable hash of a JSON-like value. Key order does not change the digest. */
export function payloadHash(value: unknown): string {
  return createHash('sha256').update(canonicalize(value)).digest('hex');
}

export function createTraceId(requested?: string): string {
  if (
    requested &&
    /^[A-Za-z0-9_.:-]{8,128}$/u.test(requested) &&
    !requested.includes(' ')
  ) {
    return requested;
  }
  return randomUUID();
}

function canonicalize(value: unknown): string {
  if (value === undefined) return 'null';
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value) ?? 'null';
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalize(item)).join(',')}]`;
  }
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, item]) => item !== undefined)
    .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0));
  return `{${entries
    .map(([key, item]) => `${JSON.stringify(key)}:${canonicalize(item)}`)
    .join(',')}}`;
}
