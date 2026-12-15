import { extractNativeLoginToken } from './native-contracts.js';
import type { RemoteResult } from '../member-initialization/execute.js';

export interface WeKnoraDirectoryUser {
  readonly id: string;
  readonly username: string;
  readonly email: string;
  readonly homeTenantId: string | null;
}

/**
 * Logs in with the system-admin email, then lists users with that token.
 * An existing employee-number username is adopted. Create runs only when
 * the token is present and the directory has no matching user.
 */
export async function createWeKnoraAccount(
  env: Readonly<Record<string, string | undefined>>,
  input: { readonly employeeNo: string; readonly email: string },
  fetchImpl: typeof fetch = fetch,
): Promise<RemoteResult> {
  const host = env.WEKNORA_API_HOST?.trim().replace(/\/$/u, '');
  const adminEmail = env.WEKNORA_API_USERNAME?.trim();
  const password = env.WEKNORA_API_PASSWORD;
  if (!host || !adminEmail || !password) {
    return { state: 'BLOCKED', errorCode: 'CONFIG_MISSING' };
  }
  if (!adminEmail.includes('@')) {
    return { state: 'FAILED', errorCode: 'WK_LOGIN_FAILED' };
  }
  const token = await loginForToken(host, adminEmail, password, fetchImpl);
  if (!token) return { state: 'FAILED', errorCode: 'WK_LOGIN_FAILED' };
  const existing = await findUserByEmployeeNo(
    host,
    token,
    input.employeeNo,
    input.email,
    fetchImpl,
  );
  if (existing.status !== 'absent') return existing;
  const created = await fetchImpl(`${host}/api/v1/system/admin/users/create`, {
    method: 'POST',
    headers: bearerHeaders(token),
    body: JSON.stringify({ username: input.employeeNo, email: input.email }),
  });
  if (created.status === 409)
    return { state: 'BLOCKED', errorCode: 'USER_CONFLICT' };
  if (created.status !== 201 && created.status !== 200) {
    return { state: 'FAILED', errorCode: 'WK_CREATE_DENIED' };
  }
  const body = await readJson(created);
  const user = firstUser([body, record(body)?.data]);
  return {
    state: 'VERIFIED',
    reused: false,
    ...(user?.id ? { remoteId: user.id } : {}),
    ...(user?.homeTenantId ? { homeTenantId: user.homeTenantId } : {}),
  };
}

async function loginForToken(
  host: string,
  email: string,
  password: string,
  fetchImpl: typeof fetch,
): Promise<string | undefined> {
  const login = await fetchImpl(`${host}/api/v1/auth/login`, {
    method: 'POST',
    headers: { accept: 'application/json', 'content-type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  const body = await readJson(login);
  return extractNativeLoginToken(login.status, body);
}

/** Looks up one employee's personal space with the admin session token. */
export async function findPersonalSpace(
  env: Readonly<Record<string, string | undefined>>,
  employeeNo: string,
  fetchImpl: typeof fetch = fetch,
): Promise<RemoteResult & { employeeIsOwner?: boolean; ownerUserId?: string }> {
  const host = env.WEKNORA_API_HOST?.trim().replace(/\/$/u, '');
  const adminEmail = env.WEKNORA_API_USERNAME?.trim();
  const password = env.WEKNORA_API_PASSWORD;
  if (!host || !adminEmail || !password) {
    return { state: 'BLOCKED', errorCode: 'CONFIG_MISSING' };
  }
  const token = await loginForToken(host, adminEmail, password, fetchImpl);
  if (!token) return { state: 'FAILED', errorCode: 'WK_LOGIN_FAILED' };
  const wanted = employeeNo.trim().toLowerCase();
  const search = await fetchImpl(
    `${host}/api/v1/tenants/search?keyword=${encodeURIComponent(employeeNo)}&page=1&page_size=20`,
    { headers: bearerHeaders(token) },
  );
  if (!search.ok) return { state: 'BLOCKED', errorCode: 'WAIT_SPACE' };
  const body = await readJson(search);
  const items = tenantItems(body).filter((item) => {
    const name = item.name.trim().toLowerCase();
    return name === `${wanted}'s workspace` || name.startsWith(`${wanted}'s`);
  });
  if (items.length !== 1 || !items[0])
    return { state: 'BLOCKED', errorCode: 'WAIT_SPACE' };
  const tenantId = String(items[0].id);
  const membersResponse = await fetchImpl(
    `${host}/api/v1/tenants/${encodeURIComponent(tenantId)}/members`,
    { headers: bearerHeaders(token) },
  );
  if (!membersResponse.ok)
    return { state: 'BLOCKED', errorCode: 'SPACE_UNVERIFIED' };
  const membersBody = await readJson(membersResponse);
  const members = memberItems(membersBody);
  const employee = members.find(
    (member) => member.username.trim().toLowerCase() === wanted,
  );
  if (!employee || employee.role !== 'owner') {
    return {
      state: 'BLOCKED',
      errorCode: 'WAIT_SPACE',
      employeeIsOwner: false,
    };
  }
  const strangers = members.filter(
    (member) => member.username.trim().toLowerCase() !== wanted,
  );
  if (strangers.length > 0) {
    return {
      state: 'BLOCKED',
      errorCode: 'SHARED_SPACE',
      employeeIsOwner: true,
    };
  }
  return {
    state: 'VERIFIED',
    reused: true,
    remoteId: tenantId,
    homeTenantId: tenantId,
    employeeIsOwner: true,
    ownerUserId: employee.userId,
  };
}

async function findUserByEmployeeNo(
  host: string,
  token: string,
  employeeNo: string,
  email: string,
  fetchImpl: typeof fetch,
): Promise<RemoteResult | { status: 'absent' }> {
  let offset = 0;
  for (let page = 0; page < 20; page += 1) {
    const response = await fetchImpl(
      `${host}/api/v1/system/admin/users?offset=${offset}&limit=100`,
      { headers: bearerHeaders(token) },
    );
    if (!response.ok) return { state: 'FAILED', errorCode: 'WK_LOGIN_FAILED' };
    const body = await readJson(response);
    const users = usersIn(body);
    const matches = users.filter((user) => user.username === employeeNo);
    if (matches.length > 1)
      return { state: 'BLOCKED', errorCode: 'USER_CONFLICT' };
    const match = matches[0];
    if (match) {
      if (match.email !== email) {
        return { state: 'BLOCKED', errorCode: 'USER_CONFLICT' };
      }
      return {
        state: 'VERIFIED',
        reused: true,
        remoteId: match.id,
        ...(match.homeTenantId ? { homeTenantId: match.homeTenantId } : {}),
      };
    }
    const more = hasMore(body);
    if (!more || users.length === 0) return { status: 'absent' };
    offset += users.length;
  }
  return { status: 'absent' };
}

function tenantItems(body: unknown): Array<{ id: string; name: string }> {
  const root = record(body);
  const data = record(root?.data);
  const list = data?.items ?? root?.items;
  if (!Array.isArray(list)) return [];
  const items: Array<{ id: string; name: string }> = [];
  for (const item of list) {
    const row = record(item);
    const id = text(row?.id);
    const name = text(row?.name);
    if (id && name) items.push({ id, name });
  }
  return items;
}

function memberItems(
  body: unknown,
): Array<{ username: string; role: string; userId: string }> {
  const root = record(body);
  const data = record(root?.data);
  const list = data?.members ?? root?.members;
  if (!Array.isArray(list)) return [];
  const members: Array<{ username: string; role: string; userId: string }> = [];
  for (const item of list) {
    const row = record(item);
    const username = text(row?.username);
    const role = text(row?.role) ?? '';
    const userId = text(row?.user_id) ?? text(row?.userId) ?? username ?? '';
    if (username) members.push({ username, role, userId });
  }
  return members;
}

function bearerHeaders(token: string): Record<string, string> {
  return {
    accept: 'application/json',
    'content-type': 'application/json',
    authorization: `Bearer ${token}`,
  };
}

function usersIn(body: unknown): WeKnoraDirectoryUser[] {
  const root = record(body);
  const data = root?.data;
  const lists = [
    data,
    record(data)?.users,
    record(data)?.items,
    root?.users,
    root?.items,
  ];
  const users: WeKnoraDirectoryUser[] = [];
  for (const list of lists) {
    if (!Array.isArray(list)) continue;
    for (const item of list) {
      const user = firstUser([item]);
      if (user) users.push(user);
    }
    if (users.length > 0) return users;
  }
  return users;
}

function firstUser(
  values: readonly unknown[],
): WeKnoraDirectoryUser | undefined {
  for (const value of values) {
    const row = record(value);
    const nested = record(row?.user) ?? record(row?.data);
    const source = nested?.username || nested?.name ? nested : row;
    if (!source) continue;
    const username = text(source.username) || text(source.name);
    const id = text(source.id);
    if (!username || !id) continue;
    const email = (text(source.email) ?? '').trim().toLowerCase();
    const home =
      text(source.tenant_id) ||
      text(source.tenantId) ||
      text(source.home_tenant_id) ||
      null;
    return { id, username: username.trim(), email, homeTenantId: home };
  }
  return undefined;
}

function hasMore(body: unknown): boolean {
  const root = record(body);
  const data = record(root?.data);
  return root?.has_more === true || data?.has_more === true;
}

function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function text(value: unknown): string | undefined {
  if (typeof value === 'string' && value.trim() !== '') return value;
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return undefined;
}

async function readJson(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return undefined;
  }
}
