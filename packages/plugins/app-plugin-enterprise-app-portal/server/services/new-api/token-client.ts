import type { RemoteResult } from '../member-initialization/execute.js';
import {
  remainQuotaFromDisplayAmount,
  type QuotaDisplayRates,
  type TokenPolicy,
} from '../member-initialization/policy.js';

export const MEMBER_MODEL_KEY_PURPOSE = 'enterpriseAppPortal.memberModelKey';

export interface SealResult {
  readonly sealed: string;
  readonly keyVersion: number;
}

export type SealSecret = (plaintext: string) => SealResult | string;
export type UnsealSecret = (sealed: string) => string;

export interface IssuedTokenResult extends RemoteResult {
  readonly sealed?: string;
  readonly keyVersion?: number;
  readonly group?: string;
  readonly tokenName?: string;
}

export interface ExistingTokenBinding {
  readonly externalTokenId: string;
  readonly sealed: string | null;
  readonly keyVersion: number | null;
  readonly tokenName: string;
}

/** Groups currently assigned to the NEW-API issuer account. */
export async function fetchIssuerGroups(
  env: Readonly<Record<string, string | undefined>>,
  fetchImpl: typeof fetch = fetch,
): Promise<readonly string[]> {
  const base = env.NEW_API_BASE_URL?.trim().replace(/\/$/u, '');
  const access = env.NEW_API_ACCESS_TOKEN;
  const userId = env.NEW_API_USER_ID?.trim();
  if (!base || !access || !userId) return [];
  const response = await fetchImpl(`${base}/api/user/self/groups`, {
    headers: {
      accept: 'application/json',
      authorization: `Bearer ${access}`,
      'new-api-user': userId,
    },
  });
  if (!response.ok) return [];
  const body = (await response.json()) as { data?: unknown };
  const data = body.data;
  if (Array.isArray(data)) {
    return data.filter((item): item is string => typeof item === 'string');
  }
  if (data && typeof data === 'object') return Object.keys(data);
  return [];
}

export async function issueEmployeeToken(
  env: Readonly<Record<string, string | undefined>>,
  input: {
    readonly name: string;
    readonly policy: TokenPolicy;
    readonly existing?: ExistingTokenBinding | null;
  },
  fetchImpl: typeof fetch = fetch,
  seal?: SealSecret,
): Promise<IssuedTokenResult> {
  const base = env.NEW_API_BASE_URL?.trim().replace(/\/$/u, '');
  const access = env.NEW_API_ACCESS_TOKEN;
  const userId = env.NEW_API_USER_ID?.trim();
  if (!base || !access || !userId) {
    return { state: 'BLOCKED', errorCode: 'CONFIG_MISSING' };
  }
  if (input.existing?.externalTokenId) {
    return finishToken(
      base,
      access,
      userId,
      input.existing.externalTokenId,
      undefined,
      fetchImpl,
      seal,
      true,
      input.existing.sealed,
    );
  }
  const existing = await searchTokenByName(
    base,
    access,
    userId,
    input.name,
    fetchImpl,
  );
  if (existing === 'conflict') {
    return { state: 'BLOCKED', errorCode: 'TOKEN_CONFLICT' };
  }
  if (existing === 'unavailable') {
    return { state: 'UNKNOWN', errorCode: 'REMOTE_UNKNOWN' };
  }
  if (existing) {
    return finishToken(
      base,
      access,
      userId,
      existing.id,
      undefined,
      fetchImpl,
      seal,
      true,
      null,
    );
  }
  const remainQuota = await resolveRemainQuota(
    base,
    access,
    userId,
    input.policy,
    fetchImpl,
  );
  if (remainQuota === 'unavailable') {
    return { state: 'UNKNOWN', errorCode: 'REMOTE_UNKNOWN' };
  }
  if (remainQuota === 'invalid') {
    return { state: 'BLOCKED', errorCode: 'CONFIG_MISSING' };
  }
  const expired =
    input.policy.ttlDays === -1
      ? -1
      : Math.floor(Date.now() / 1000) + input.policy.ttlDays * 24 * 60 * 60;
  const response = await fetchImpl(`${base}/api/token/`, {
    method: 'POST',
    headers: authHeaders(access, userId),
    body: JSON.stringify({
      name: input.name,
      group: input.policy.group,
      unlimited_quota: input.policy.unlimited,
      remain_quota: remainQuota,
      expired_time: expired,
      model_limits_enabled: true,
      model_limits: input.policy.allowedModels.join(','),
    }),
  });
  const created = await readTokenBody(response);
  if (!response.ok || created.success === false) {
    return { state: 'FAILED', errorCode: 'REMOTE_UNKNOWN', posted: true };
  }
  if (created.data?.id !== undefined) {
    return finishToken(
      base,
      access,
      userId,
      String(created.data.id),
      secretOf(created.data),
      fetchImpl,
      seal,
      false,
      null,
    );
  }
  const adopted = await searchTokenByName(
    base,
    access,
    userId,
    input.name,
    fetchImpl,
  );
  if (adopted === 'conflict')
    return { state: 'BLOCKED', errorCode: 'TOKEN_CONFLICT', posted: true };
  if (adopted === 'unavailable' || !adopted)
    return { state: 'UNKNOWN', errorCode: 'REMOTE_UNKNOWN', posted: true };
  return finishToken(
    base,
    access,
    userId,
    adopted.id,
    undefined,
    fetchImpl,
    seal,
    false,
    null,
  );
}

export async function authenticateModelCatalog(
  env: Readonly<Record<string, string | undefined>>,
  apiKey: string,
  fetchImpl: typeof fetch = fetch,
): Promise<
  { ok: true; ids: readonly string[] } | { ok: false; errorCode: string }
> {
  const base = env.NEW_API_MODEL_BASE_URL?.trim().replace(/\/$/u, '');
  if (!base) return { ok: false, errorCode: 'CONFIG_MISSING' };
  const response = await fetchImpl(`${base}/models`, {
    headers: {
      accept: 'application/json',
      authorization: `Bearer ${apiKey}`,
    },
  });
  if (response.status === 401 || response.status === 403) {
    return { ok: false, errorCode: 'SECRET_UNAVAILABLE' };
  }
  if (!response.ok) return { ok: false, errorCode: 'REMOTE_UNKNOWN' };
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    return { ok: false, errorCode: 'REMOTE_UNKNOWN' };
  }
  const data = (body as { data?: unknown }).data;
  if (!Array.isArray(data)) return { ok: false, errorCode: 'REMOTE_UNKNOWN' };
  const ids = data
    .map((item) =>
      item && typeof item === 'object' && 'id' in item
        ? String((item as { id: unknown }).id)
        : '',
    )
    .filter((id) => id.length > 0);
  return { ok: true, ids: unique(ids) };
}

async function finishToken(
  base: string,
  access: string,
  userId: string,
  id: string,
  knownSecret: string | undefined,
  fetchImpl: typeof fetch,
  seal: SealSecret | undefined,
  reused: boolean,
  storedSealed: string | null | undefined,
): Promise<IssuedTokenResult> {
  let secret =
    knownSecret && !knownSecret.includes('*') ? knownSecret : undefined;
  if (!secret) {
    secret = await readTokenKey(base, access, userId, id, fetchImpl);
  }
  if (!secret) {
    if (storedSealed) {
      return {
        state: 'VERIFIED',
        remoteId: id,
        reused,
        sealed: storedSealed,
      };
    }
    return {
      state: 'BLOCKED',
      errorCode: 'SECRET_UNAVAILABLE',
      remoteId: id,
      reused,
    };
  }
  if (!seal) {
    return {
      state: 'BLOCKED',
      errorCode: 'SECRET_UNAVAILABLE',
      remoteId: id,
      reused,
    };
  }
  try {
    const sealed = normalizeSeal(seal(secret));
    return {
      state: 'VERIFIED',
      remoteId: id,
      reused,
      sealed: sealed.sealed,
      keyVersion: sealed.keyVersion,
    };
  } catch {
    return {
      state: 'BLOCKED',
      errorCode: 'SECRET_UNAVAILABLE',
      remoteId: id,
      reused,
    };
  }
}

export function normalizeSeal(value: SealResult | string): SealResult {
  if (typeof value === 'string') return { sealed: value, keyVersion: 1 };
  return value;
}

const TOKEN_SEARCH_PAGE_SIZE = 20;

async function searchTokenByName(
  base: string,
  access: string,
  userId: string,
  name: string,
  fetchImpl: typeof fetch,
): Promise<{ id: string } | 'conflict' | 'unavailable' | undefined> {
  const response = await fetchImpl(
    `${base}/api/token/search?keyword=${encodeURIComponent(name)}&page=1&page_size=${String(TOKEN_SEARCH_PAGE_SIZE)}`,
    { headers: authHeaders(access, userId) },
  );
  if (!response.ok) return 'unavailable';
  const body = await readTokenBody(response);
  const items = tokenSearchItems(body.data?.items);
  if (body.success === false || !items) return 'unavailable';
  const matches = items.filter(
    (item) => item.name === name && item.id !== undefined,
  );
  if (matches.length > 1) return 'conflict';
  const match = matches[0];
  if (match?.id !== undefined) return { id: String(match.id) };
  if (items.length >= TOKEN_SEARCH_PAGE_SIZE) return 'unavailable';
  return undefined;
}

function tokenSearchItems(
  value: unknown,
): Array<{ id?: number | string; name?: string }> | undefined {
  if (!Array.isArray(value)) return undefined;
  const items: Array<{ id?: number | string; name?: string }> = [];
  for (const item of value) {
    if (!item || typeof item !== 'object') continue;
    const record = item as Record<string, unknown>;
    items.push({
      id:
        typeof record.id === 'number' || typeof record.id === 'string'
          ? record.id
          : undefined,
      name: typeof record.name === 'string' ? record.name : undefined,
    });
  }
  return items;
}

async function resolveRemainQuota(
  base: string,
  access: string,
  userId: string,
  policy: TokenPolicy,
  fetchImpl: typeof fetch,
): Promise<number | 'unavailable' | 'invalid'> {
  if (policy.amountCny == null) return policy.quota;
  const response = await fetchImpl(`${base}/api/status`, {
    headers: authHeaders(access, userId),
  });
  if (!response.ok) return 'unavailable';
  let body: { data?: Record<string, unknown> };
  try {
    body = (await response.json()) as { data?: Record<string, unknown> };
  } catch {
    return 'unavailable';
  }
  const data = body.data ?? {};
  const rates: QuotaDisplayRates = {
    quotaPerUnit: Number(data.quota_per_unit),
    displayType:
      typeof data.quota_display_type === 'string'
        ? data.quota_display_type
        : '',
    usdExchangeRate: Number(data.usd_exchange_rate),
    customCurrencyExchangeRate: Number(data.custom_currency_exchange_rate ?? 1),
  };
  return remainQuotaFromDisplayAmount(policy.amountCny, rates) ?? 'invalid';
}

async function readTokenKey(
  base: string,
  access: string,
  userId: string,
  id: string,
  fetchImpl: typeof fetch,
): Promise<string | undefined> {
  for (const method of ['POST', 'GET'] as const) {
    const response = await fetchImpl(`${base}/api/token/${id}/key`, {
      method,
      headers: authHeaders(access, userId),
    });
    if (!response.ok) continue;
    const body = await readTokenBody(response);
    const secret =
      secretOf(body.data) ??
      (typeof body.key === 'string' ? body.key : undefined);
    if (secret && !secret.includes('*')) return secret;
  }
  return undefined;
}

function authHeaders(access: string, userId: string): Record<string, string> {
  return {
    accept: 'application/json',
    'content-type': 'application/json',
    authorization: `Bearer ${access}`,
    'new-api-user': userId,
  };
}

function secretOf(data: TokenBody['data']): string | undefined {
  if (!data) return undefined;
  if (typeof data.key === 'string' && data.key.length > 0) return data.key;
  if (typeof data.token === 'string' && data.token.length > 0)
    return data.token;
  return undefined;
}

interface TokenBody {
  readonly success?: boolean;
  readonly key?: string;
  readonly data?: {
    readonly id?: number | string;
    readonly key?: string;
    readonly token?: string;
    readonly items?: ReadonlyArray<{
      readonly id?: number | string;
      readonly name?: string;
    }>;
  };
}

async function readTokenBody(response: Response): Promise<TokenBody> {
  try {
    return (await response.json()) as TokenBody;
  } catch {
    return {};
  }
}

/** Reads the issuer token's group and model limits. Does not return the secret. */
export async function describeEmployeeToken(
  env: Readonly<Record<string, string | undefined>>,
  name: string,
  fetchImpl: typeof fetch = fetch,
  expectedTokenId?: string | null,
): Promise<
  | { ok: true; group: string | null; models: readonly string[] }
  | { ok: false; errorCode: string }
> {
  const base = env.NEW_API_BASE_URL?.trim().replace(/\/$/u, '');
  const access = env.NEW_API_ACCESS_TOKEN;
  const userId = env.NEW_API_USER_ID?.trim();
  if (!base || !access || !userId)
    return { ok: false, errorCode: 'CONFIG_MISSING' };
  const response = await fetchImpl(
    `${base}/api/token/search?keyword=${encodeURIComponent(name)}&page=1&page_size=${String(TOKEN_SEARCH_PAGE_SIZE)}`,
    { headers: authHeaders(access, userId) },
  );
  if (!response.ok) return { ok: false, errorCode: 'REMOTE_UNKNOWN' };
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    return { ok: false, errorCode: 'REMOTE_UNKNOWN' };
  }
  if (
    !body ||
    typeof body !== 'object' ||
    ('success' in body && body.success !== true)
  )
    return { ok: false, errorCode: 'REMOTE_UNKNOWN' };
  const data = (body as { data?: { items?: unknown } }).data;
  if (!Array.isArray(data?.items))
    return { ok: false, errorCode: 'REMOTE_UNKNOWN' };
  const items = data.items;
  const matches = items.filter((item) => {
    if (!item || typeof item !== 'object') return false;
    return (item as { name?: unknown }).name === name;
  });
  if (matches.length !== 1) return { ok: false, errorCode: 'TOKEN_CONFLICT' };
  const match = matches[0] as {
    id?: unknown;
    group?: unknown;
    model_limits_enabled?: unknown;
    model_limits?: unknown;
  };
  if (expectedTokenId && String(match.id) !== expectedTokenId)
    return { ok: false, errorCode: 'TOKEN_CONFLICT' };
  const limits =
    match.model_limits_enabled !== false &&
    typeof match.model_limits === 'string'
      ? match.model_limits
      : '';
  return {
    ok: true,
    group: typeof match.group === 'string' ? match.group : null,
    models: unique(limits.split(',').map((value) => value.trim())),
  };
}

function unique(values: readonly string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const value of values) {
    if (!value || seen.has(value)) continue;
    seen.add(value);
    result.push(value);
  }
  return result;
}
