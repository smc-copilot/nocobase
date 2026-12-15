/**
 * WeKnora tenant ids are native positive integers. Portal stores them as
 * lossless decimal strings so large ids are not rounded by IEEE-754.
 * 0, null, and empty values are not a valid personal space.
 */
export function positiveIntegerId(value: unknown): string | null {
  if (typeof value === 'bigint') {
    return value > 0n ? value.toString() : null;
  }
  if (typeof value === 'number') {
    if (
      !Number.isInteger(value) ||
      value <= 0 ||
      !Number.isSafeInteger(value)
    ) {
      return null;
    }
    return String(value);
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!/^[1-9]\d*$/u.test(trimmed)) return null;
    return trimmed;
  }
  return null;
}

export function nativeUserId(value: unknown): string | null {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed === '' ? null : trimmed;
  }
  if (typeof value === 'number' && Number.isSafeInteger(value) && value > 0) {
    return String(value);
  }
  return null;
}
