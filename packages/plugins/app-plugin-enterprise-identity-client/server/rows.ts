export function str(value: unknown): string {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'bigint') {
    return String(value);
  }
  return '';
}

export function strOrNull(value: unknown): string | null {
  if (value == null) return null;
  const text = str(value);
  return text.length > 0 ? text : null;
}

export function intOrNull(value: unknown): number | null {
  if (value == null || value === '') return null;
  const number = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(number) ? number : null;
}

export function toDate(value: unknown): Date {
  if (value instanceof Date) return value;
  const date = new Date(str(value));
  return date;
}

export function toDateOrNull(value: unknown): Date | null {
  if (value == null) return null;
  const date = value instanceof Date ? value : new Date(str(value));
  return Number.isNaN(date.getTime()) ? null : date;
}

/**
 * Whether `error`, or an error it wraps, is a unique-constraint violation.
 * The database package keeps its own detection private.
 */
export function isUniqueViolation(error: unknown): boolean {
  const visited = new Set<unknown>();
  let current: unknown = error;
  while (current && typeof current === 'object' && !visited.has(current)) {
    visited.add(current);
    const record = current as Record<string, unknown>;
    const code = record.code;
    const number = record.errno ?? record.number ?? record.errorNum;
    if (
      code === '23505' ||
      code === 'ER_DUP_ENTRY' ||
      code === 'SQLITE_CONSTRAINT' ||
      code === 'SQLITE_CONSTRAINT_UNIQUE' ||
      code === 'SQLITE_CONSTRAINT_PRIMARYKEY' ||
      number === 1 ||
      number === 1062 ||
      number === 2601 ||
      number === 2627
    ) {
      return true;
    }
    current = record.cause ?? record.originalError;
  }
  return false;
}

/** A same-origin path. Rejects protocol-relative and absolute URLs. */
export function safeReturnTo(
  value: string | undefined,
  fallback: string,
): string {
  const candidate = value?.trim() || fallback;
  return isSafePath(candidate) ? candidate : fallback;
}

function isSafePath(value: string): boolean {
  return (
    value.startsWith('/') &&
    !value.startsWith('//') &&
    !value.includes('\\') &&
    !value.includes('://')
  );
}
