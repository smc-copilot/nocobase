/**
 * Shows the last four characters of an identity subject.
 * A shorter subject is already those characters, so it stays visible.
 */
export function maskSubject(subject: string, reveal: boolean): string {
  if (reveal || subject.length <= 4) return subject;
  return `••••${subject.slice(-4)}`;
}

export function blankToNull(value: string): string | null {
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}
