import type { RemoteResult } from '../member-initialization/execute.js';
import type { TokenPolicy } from '../member-initialization/policy.js';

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
  input: { readonly name: string; readonly policy: TokenPolicy },
  fetchImpl: typeof fetch = fetch,
  seal?: (plaintext: string) => string,
): Promise<RemoteResult> {
  const base = env.NEW_API_BASE_URL?.trim().replace(/\/$/u, '');
  const access = env.NEW_API_ACCESS_TOKEN;
  const userId = env.NEW_API_USER_ID?.trim();
  if (!base || !access || !userId) {
    return { state: 'BLOCKED', errorCode: 'CONFIG_MISSING' };
  }
  const existing = await searchTokenByName(
    base,
    access,
    userId,
    input.name,
    fetchImpl,
  );
  if (existing === 'conflict')
    return { state: 'BLOCKED', errorCode: 'TOKEN_CONFLICT' };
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
    );
  }
  const expired =
    Math.floor(Date.now() / 1000) + input.policy.ttlDays * 24 * 60 * 60;
  const response = await fetchImpl(`${base}/api/token/`, {
    method: 'POST',
    headers: authHeaders(access, userId),
    body: JSON.stringify({
      name: input.name,
      group: input.policy.group,
      unlimited_quota: input.policy.unlimited,
      remain_quota: input.policy.quota,
      expired_time: expired,
      model_limits_enabled: true,
      model_limits: input.policy.allowedModels.join(','),
    }),
  });
  const created = await readTokenBody(response);
  if (!response.ok || created.success === false) {
    return { state: 'FAILED', errorCode: 'REMOTE_UNKNOWN' };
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
    return { state: 'BLOCKED', errorCode: 'TOKEN_CONFLICT' };
  if (!adopted) return { state: 'UNKNOWN', errorCode: 'REMOTE_UNKNOWN' };
  return finishToken(
    base,
    access,
    userId,
    adopted.id,
    undefined,
    fetchImpl,
    seal,
    false,
  );
}

async function finishToken(
  base: string,
  access: string,
  userId: string,
  id: string,
  knownSecret: string | undefined,
  fetchImpl: typeof fetch,
  seal: ((plaintext: string) => string) | undefined,
  reused: boolean,
): Promise<RemoteResult> {
  let secret = knownSecret;
  if (!secret) {
    const keyResponse = await fetchImpl(`${base}/api/token/${id}/key`, {
      headers: authHeaders(access, userId),
    });
    const keyBody = await readTokenBody(keyResponse);
    secret =
      secretOf(keyBody.data) ??
      (typeof keyBody.key === 'string' ? keyBody.key : undefined);
  }
  if (secret) {
    if (!seal)
      return {
        state: 'BLOCKED',
        errorCode: 'SECRET_UNAVAILABLE',
        remoteId: id,
        reused,
      };
    try {
      seal(secret);
    } catch {
      return {
        state: 'BLOCKED',
        errorCode: 'SECRET_UNAVAILABLE',
        remoteId: id,
        reused,
      };
    }
  }
  return { state: 'VERIFIED', remoteId: id, reused };
}

async function searchTokenByName(
  base: string,
  access: string,
  userId: string,
  name: string,
  fetchImpl: typeof fetch,
): Promise<{ id: string } | 'conflict' | undefined> {
  const response = await fetchImpl(
    `${base}/api/token/search?keyword=${encodeURIComponent(name)}&page=1&page_size=20`,
    { headers: authHeaders(access, userId) },
  );
  if (!response.ok) return undefined;
  const body = await readTokenBody(response);
  const items = body.data?.items ?? [];
  const matches = items.filter(
    (item) => item.name === name && item.id !== undefined,
  );
  if (matches.length > 1) return 'conflict';
  const match = matches[0];
  if (!match || match.id === undefined) return undefined;
  return { id: String(match.id) };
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
