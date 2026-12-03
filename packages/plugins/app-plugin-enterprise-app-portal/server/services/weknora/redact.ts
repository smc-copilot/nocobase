const SECRET_KEYS = new Set([
  'password',
  'token',
  'access_token',
  'accessToken',
  'refresh_token',
  'refreshToken',
  'apiKey',
  'api_key',
  'authorization',
  'secret',
  'clientSecret',
  'generatedPassword',
]);

const BEARER = /Bearer\s+[A-Za-z0-9._\-+=/]+/giu;
const JWT = /\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9._-]+\.[A-Za-z0-9._-]+\b/gu;
const API_KEYISH = /\b(?:sk|wk|key)-[A-Za-z0-9]{8,}\b/gu;

export function redactText(value: string): string {
  return value
    .replace(BEARER, 'Bearer [redacted]')
    .replace(JWT, '[redacted-jwt]')
    .replace(API_KEYISH, '[redacted-key]');
}

export function redactUnknown(value: unknown): unknown {
  if (typeof value === 'string') return redactText(value);
  if (Array.isArray(value)) return value.map(redactUnknown);
  if (value && typeof value === 'object') {
    const result: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value)) {
      result[key] = SECRET_KEYS.has(key) ? '[redacted]' : redactUnknown(entry);
    }
    return result;
  }
  return value;
}

export function containsSecret(
  value: unknown,
  secrets: readonly string[],
): boolean {
  if (secrets.length === 0) return false;
  const serialized = JSON.stringify(value) ?? '';
  return secrets.some((secret) => secret && serialized.includes(secret));
}

export function assertNoSecrets(
  value: unknown,
  secrets: readonly string[],
  context: string,
): void {
  if (containsSecret(value, secrets)) {
    throw new Error(`${context} contained a credential value.`);
  }
}
