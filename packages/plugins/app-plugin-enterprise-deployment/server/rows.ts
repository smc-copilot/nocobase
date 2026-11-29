/** JSON columns come back parsed on some dialects and as text on others. */
export function readJson<T>(value: unknown, fallback: T): T {
  let current = value;
  for (
    let attempt = 0;
    attempt < 2 && typeof current === 'string';
    attempt += 1
  ) {
    try {
      current = JSON.parse(current) as unknown;
    } catch {
      return fallback;
    }
  }
  if (current == null) return fallback;
  return current as T;
}

export function writeJson(value: unknown): string {
  return JSON.stringify(value);
}

export function toDate(value: unknown): Date {
  if (value instanceof Date) return value;
  if (typeof value === 'number') return new Date(value);
  if (typeof value === 'string') {
    return new Date(/^-?\d+(?:\.\d+)?$/u.test(value) ? Number(value) : value);
  }
  return new Date(Number.NaN);
}

export function toDateOrNull(value: unknown): Date | null {
  return value == null ? null : toDate(value);
}

export function iso(value: Date): string {
  return value.toISOString();
}

export function isoOrNull(value: Date | null): string | null {
  return value == null ? null : value.toISOString();
}

export function toInt(value: unknown): number {
  if (typeof value === 'number') return value;
  if (typeof value === 'bigint') return Number(value);
  if (typeof value === 'string' && value.trim() !== '') return Number(value);
  return Number.NaN;
}

export function text(value: unknown): string {
  if (typeof value === 'string') return value;
  if (
    typeof value === 'number' ||
    typeof value === 'boolean' ||
    typeof value === 'bigint'
  ) {
    return String(value);
  }
  return '';
}

export function textOrNull(value: unknown): string | null {
  if (value == null) return null;
  const parsed = text(value);
  return parsed.length === 0 ? null : parsed;
}
