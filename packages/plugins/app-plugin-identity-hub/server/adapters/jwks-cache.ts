import {
  createLocalJWKSet,
  errors,
  type JSONWebKeySet,
  type JWK,
  type JWTVerifyGetKey,
} from 'jose';

export const DEFAULT_OIDC_CACHE_TTL_MS: number = 5 * 60 * 1000;

export interface JwksCacheOptions<TDiscovery> {
  readonly ttlMs?: number;
  readonly now?: () => number;
  readonly fetchDiscovery: () => Promise<TDiscovery>;
  readonly fetchJwks: () => Promise<{ readonly keys: readonly unknown[] }>;
}

interface Timed<T> {
  readonly value: T;
  readonly expiresAt: number;
}

/**
 * TTL cache for a discovery document and a JWKS.
 * An unknown `kid` refreshes the JWKS once. A failed fetch leaves verification failed.
 */
export class JwksCache<TDiscovery = unknown> {
  readonly #ttlMs: number;
  readonly #now: () => number;
  #discovery?: Timed<TDiscovery>;
  #jwks?: Timed<JSONWebKeySet>;

  public constructor(private readonly options: JwksCacheOptions<TDiscovery>) {
    this.#ttlMs = options.ttlMs ?? DEFAULT_OIDC_CACHE_TTL_MS;
    this.#now = options.now ?? Date.now;
  }

  public async getDiscovery(): Promise<TDiscovery> {
    const cached = this.#discovery;
    if (cached && cached.expiresAt > this.#now()) return cached.value;
    const value = await this.options.fetchDiscovery();
    this.#discovery = { value, expiresAt: this.#now() + this.#ttlMs };
    return value;
  }

  public async getJwks(force = false): Promise<JSONWebKeySet> {
    const cached = this.#jwks;
    if (!force && cached && cached.expiresAt > this.#now()) return cached.value;
    const value = parseJwks(await this.options.fetchJwks());
    this.#jwks = { value, expiresAt: this.#now() + this.#ttlMs };
    return value;
  }

  public createVerifyKey(): JWTVerifyGetKey {
    return async (protectedHeader, token) => {
      const current = createLocalJWKSet(await this.getJwks(false));
      try {
        return await current(protectedHeader, token);
      } catch (error) {
        if (!(error instanceof errors.JWKSNoMatchingKey)) throw error;
        const refreshed = createLocalJWKSet(await this.getJwks(true));
        return refreshed(protectedHeader, token);
      }
    };
  }
}

function parseJwks(value: {
  readonly keys: readonly unknown[];
}): JSONWebKeySet {
  const keys: JWK[] = [];
  for (const key of value.keys) {
    if (!isRecord(key)) {
      throw new errors.JWKSInvalid('JSON Web Key Set malformed');
    }
    keys.push(key);
  }
  if (keys.length === 0 && value.keys.length > 0) {
    throw new errors.JWKSInvalid('JSON Web Key Set malformed');
  }
  return { keys };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
