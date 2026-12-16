import type { RemoteResult } from '../member-initialization/execute.js';
import type { WeKnoraInitClient } from './init-client.js';
import {
  asRecord,
  parseAdminUsers,
  parseAuthMe,
  parseModelList,
  parseTenantCurrent,
  parseTenantMembers,
  readNonEmptyString,
} from './native-contracts.js';
import { nativeUserId, positiveIntegerId } from './tenant-id.js';

export interface WeKnoraDirectoryUser {
  readonly id: string;
  readonly username: string;
  readonly email: string;
  readonly homeTenantId: string | null;
  readonly disabled?: boolean;
}

export interface SpaceVerificationResult extends RemoteResult {
  readonly employeeIsOwner?: boolean;
  readonly ownerUserId?: string;
  readonly targetTenantId?: string;
  readonly ownerIds?: readonly string[];
}

export interface ManagementIdentity {
  readonly userId: string | undefined;
  readonly isSystemAdmin: boolean;
  readonly canAccessAllTenants: boolean;
  readonly role: string | undefined;
}

export async function readManagementIdentity(
  client: WeKnoraInitClient,
): Promise<ManagementIdentity | { errorCode: string }> {
  const result = await client.get('/auth/me');
  const parsed = parseAuthMe({
    status: result.status,
    headers: result.headers,
    body: result.body,
  });
  if (!parsed.ok) {
    return {
      errorCode:
        parsed.reasonCode === 'AUTHENTICATION_FAILED' ||
        parsed.reasonCode === 'LOGIN_FAILED'
          ? 'WK_LOGIN_FAILED'
          : parsed.reasonCode === 'ACCESS_DENIED'
            ? 'WK_ACCESS_DENIED'
            : 'WK_LOGIN_FAILED',
    };
  }
  return parsed.value;
}

/**
 * Creates or reuses the employee WeKnora account and returns native user.id
 * and tenant_id. Never invents a user id from the employee number.
 */
export async function createWeKnoraAccount(
  client: WeKnoraInitClient,
  input: {
    readonly employeeNo: string;
    readonly email: string;
    readonly boundUserId?: string | null;
  },
): Promise<RemoteResult> {
  const username = input.employeeNo.trim();
  const email = input.email.trim().toLowerCase();
  if (input.boundUserId) {
    const bound = await findUserById(client, input.boundUserId);
    if (bound.state === 'VERIFIED') {
      if (bound.username !== username || bound.email !== email) {
        return { state: 'BLOCKED', errorCode: 'USER_CONFLICT' };
      }
      return {
        state: 'VERIFIED',
        reused: true,
        remoteId: bound.id,
        ...(bound.homeTenantId ? { homeTenantId: bound.homeTenantId } : {}),
      };
    }
    if (bound.state !== 'absent') return bound;
  }
  const existing = await findUserByEmployeeNo(client, username, email);
  if (!isAbsent(existing)) return existing;
  const created = await client.post('/system/admin/users/create', {
    username,
    email,
  });
  if (created.status === 409) {
    return { posted: true, state: 'BLOCKED', errorCode: 'USER_CONFLICT' };
  }
  if (created.status !== 201 && created.status !== 200) {
    if (created.status === 403) {
      return { posted: true, state: 'BLOCKED', errorCode: 'WK_CREATE_DENIED' };
    }
    if (created.status === 0 || created.status >= 500) {
      return { posted: true, state: 'UNKNOWN', errorCode: 'REMOTE_UNKNOWN' };
    }
    return { posted: true, state: 'FAILED', errorCode: 'WK_CREATE_DENIED' };
  }
  const user = firstUser([created.body, asRecord(created.body)?.data]);
  if (!user?.id) {
    const lookup = await findUserByEmployeeNo(client, username, email);
    if (!isAbsent(lookup)) {
      return { ...lookup, posted: true, reused: false };
    }
    return {
      posted: true,
      state: 'BLOCKED',
      errorCode: 'IDENTITY_UNVERIFIED',
    };
  }
  if (user.username !== username || user.email !== email) {
    return { posted: true, state: 'BLOCKED', errorCode: 'USER_CONFLICT' };
  }
  if (user.disabled) {
    return {
      posted: true,
      state: 'BLOCKED',
      errorCode: 'USER_DISABLED',
      remoteId: user.id,
    };
  }
  return {
    state: 'VERIFIED',
    reused: false,
    posted: true,
    remoteId: user.id,
    ...(user.homeTenantId ? { homeTenantId: user.homeTenantId } : {}),
  };
}

/**
 * Verifies the employee's personal space by native user id and home tenant
 * id. Does not search spaces by employee-number name.
 */
export async function verifyPersonalSpace(
  client: WeKnoraInitClient,
  input: {
    readonly weknoraUserId: string;
    readonly homeTenantId: string | null;
    readonly isNewAccount: boolean;
  },
): Promise<SpaceVerificationResult> {
  const homeTenantId = positiveIntegerId(input.homeTenantId);
  if (!homeTenantId) {
    return {
      state: 'BLOCKED',
      errorCode: input.isNewAccount ? 'PERSONAL_SPACE_MISSING' : 'WAIT_SPACE',
    };
  }
  const current = await client.get('/tenants/current', undefined, homeTenantId);
  const parsedCurrent = parseTenantCurrent({
    status: current.status,
    headers: current.headers,
    body: current.body,
  });
  if (!parsedCurrent.ok) {
    if (
      parsedCurrent.reasonCode === 'ACCESS_DENIED' ||
      parsedCurrent.httpStatus === 403
    ) {
      return {
        state: 'BLOCKED',
        errorCode: 'WK_ACCESS_DENIED',
        homeTenantId,
      };
    }
    return {
      state: 'BLOCKED',
      errorCode: 'SPACE_UNVERIFIED',
      homeTenantId,
    };
  }
  const currentId = positiveIntegerId(parsedCurrent.value.id);
  if (!currentId) {
    return { state: 'BLOCKED', errorCode: 'SPACE_UNVERIFIED', homeTenantId };
  }
  if (currentId !== homeTenantId) {
    return {
      state: 'BLOCKED',
      errorCode: 'TARGET_MISMATCH',
      homeTenantId,
      targetTenantId: currentId,
    };
  }
  const members = await listAllMembers(client, homeTenantId);
  if (members.status === 'denied') {
    return {
      state: 'BLOCKED',
      errorCode: 'WK_ACCESS_DENIED',
      homeTenantId,
      targetTenantId: homeTenantId,
    };
  }
  if (members.status !== 'ok') {
    return {
      state: 'BLOCKED',
      errorCode: 'SPACE_UNVERIFIED',
      homeTenantId,
      targetTenantId: homeTenantId,
    };
  }
  const employee = members.items.find(
    (member) => member.userId === input.weknoraUserId,
  );
  if (!employee || employee.status !== 'active' || employee.role !== 'owner') {
    return {
      state: 'BLOCKED',
      errorCode: 'SPACE_UNVERIFIED',
      homeTenantId,
      targetTenantId: homeTenantId,
      employeeIsOwner: employee?.role === 'owner',
    };
  }
  const strangers = members.items.filter(
    (member) => member.userId !== input.weknoraUserId,
  );
  if (strangers.length > 0) {
    return {
      state: 'BLOCKED',
      errorCode: 'SHARED_SPACE',
      homeTenantId,
      targetTenantId: homeTenantId,
      employeeIsOwner: true,
      ownerUserId: employee.userId,
    };
  }
  return {
    state: 'VERIFIED',
    reused: true,
    remoteId: homeTenantId,
    homeTenantId,
    targetTenantId: homeTenantId,
    employeeIsOwner: true,
    ownerUserId: employee.userId,
    ownerIds: [employee.userId],
  };
}

export function resolveManagementServiceRole(
  membership: 'owner' | 'admin' | 'none',
  canAccessAllTenants: boolean,
): 'admin' | 'owner' | 'none' {
  if (membership === 'owner') return 'owner';
  if (membership === 'admin' || canAccessAllTenants) return 'admin';
  return 'none';
}

export async function managementRoleInSpace(
  client: WeKnoraInitClient,
  tenantId: string,
  managementUserId: string | undefined,
): Promise<'owner' | 'admin' | 'none'> {
  if (!managementUserId) return 'none';
  const members = await listAllMembers(client, tenantId);
  if (members.status !== 'ok') return 'none';
  const self = members.items.find(
    (member) => member.userId === managementUserId,
  );
  if (!self || self.status !== 'active') return 'none';
  if (self.role === 'owner') return 'owner';
  if (self.role === 'admin') return 'admin';
  return 'none';
}

async function findUserById(
  client: WeKnoraInitClient,
  id: string,
): Promise<
  | (WeKnoraDirectoryUser & { state: 'VERIFIED' })
  | { state: 'BLOCKED' | 'FAILED'; errorCode: string }
  | { state: 'absent' }
> {
  const listed = await listDirectory(client);
  if (listed.state !== 'ok') return listed;
  const matches = listed.users.filter((user) => user.id === id);
  if (matches.length > 1)
    return { state: 'BLOCKED', errorCode: 'USER_CONFLICT' };
  const match = matches[0];
  if (!match) return { state: 'absent' };
  if (match.disabled) return { state: 'BLOCKED', errorCode: 'USER_DISABLED' };
  return { ...match, state: 'VERIFIED' };
}

async function findUserByEmployeeNo(
  client: WeKnoraInitClient,
  employeeNo: string,
  email: string,
): Promise<RemoteResult | { status: 'absent' }> {
  const listed = await listDirectory(client);
  if (listed.state !== 'ok') return listed;
  const matches = listed.users.filter((user) => user.username === employeeNo);
  if (matches.length > 1)
    return { state: 'BLOCKED', errorCode: 'USER_CONFLICT' };
  const match = matches[0];
  if (!match) {
    const emailMatches = listed.users.filter((user) => user.email === email);
    if (emailMatches.length > 0) {
      return { state: 'BLOCKED', errorCode: 'USER_CONFLICT' };
    }
    return { status: 'absent' };
  }
  if (match.email !== email) {
    return { state: 'BLOCKED', errorCode: 'USER_CONFLICT' };
  }
  if (match.disabled) {
    return {
      state: 'BLOCKED',
      errorCode: 'USER_DISABLED',
      remoteId: match.id,
    };
  }
  return {
    state: 'VERIFIED',
    reused: true,
    remoteId: match.id,
    ...(match.homeTenantId ? { homeTenantId: match.homeTenantId } : {}),
  };
}

async function listDirectory(
  client: WeKnoraInitClient,
): Promise<
  | { state: 'ok'; users: WeKnoraDirectoryUser[] }
  | { state: 'FAILED' | 'BLOCKED'; errorCode: string }
> {
  const users: WeKnoraDirectoryUser[] = [];
  let offset = 0;
  for (let page = 0; page < 50; page += 1) {
    const response = await client.get('/system/admin/users', {
      offset: String(offset),
      limit: '100',
    });
    if (response.status === 403) {
      return { state: 'BLOCKED', errorCode: 'WK_ACCESS_DENIED' };
    }
    if (response.status < 200 || response.status >= 300) {
      return { state: 'FAILED', errorCode: 'WK_LOGIN_FAILED' };
    }
    const parsed = parseAdminUsers({
      status: response.status,
      headers: response.headers,
      body: response.body,
    });
    const raw = parsed.ok ? parsed.value.users : usersIn(response.body);
    const mapped = raw
      .map((entry) => firstUser([entry]))
      .filter((user): user is WeKnoraDirectoryUser => Boolean(user));
    users.push(...mapped);
    if (!hasMore(response.body) || mapped.length === 0) {
      return { state: 'ok', users };
    }
    offset += mapped.length;
  }
  return { state: 'FAILED', errorCode: 'SPACE_UNVERIFIED' };
}

interface SpaceMember {
  readonly userId: string;
  readonly username: string;
  readonly role: string;
  readonly status: string;
}

async function listAllMembers(
  client: WeKnoraInitClient,
  tenantId: string,
): Promise<
  { status: 'ok'; items: SpaceMember[] } | { status: 'denied' | 'failed' }
> {
  const items: SpaceMember[] = [];
  let page = 1;
  let seen = 0;
  for (let n = 0; n < 50; n += 1) {
    const response = await client.get(
      `/tenants/${encodeURIComponent(tenantId)}/members`,
      { page: String(page), page_size: '100' },
      tenantId,
    );
    if (response.status === 403) return { status: 'denied' };
    const parsed = parseTenantMembers({
      status: response.status,
      headers: response.headers,
      body: response.body,
    });
    if (!parsed.ok) return { status: 'failed' };
    const mapped = parsed.value.members
      .map(memberOf)
      .filter((member): member is SpaceMember => Boolean(member));
    items.push(...mapped);
    seen += mapped.length;
    const total = parsed.value.total;
    const pageSize = parsed.value.pageSize ?? 100;
    if (total !== undefined) {
      if (seen >= total) return { status: 'ok', items };
    } else if (mapped.length < pageSize) {
      return { status: 'ok', items };
    }
    page += 1;
  }
  return { status: 'failed' };
}

function memberOf(value: unknown): SpaceMember | undefined {
  const row = asRecord(value);
  if (!row) return undefined;
  const userId =
    nativeUserId(row.user_id) ??
    nativeUserId(row.userId) ??
    nativeUserId(asRecord(row.user)?.id);
  if (!userId) return undefined;
  const username =
    readNonEmptyString(row.username) ??
    readNonEmptyString(asRecord(row.user)?.username) ??
    '';
  const role = (readNonEmptyString(row.role) ?? '').toLowerCase();
  const status = (readNonEmptyString(row.status) ?? 'active').toLowerCase();
  return { userId, username, role, status };
}

function usersIn(body: unknown): unknown[] {
  const root = asRecord(body);
  const data = root?.data;
  const lists = [
    data,
    asRecord(data)?.users,
    asRecord(data)?.items,
    root?.users,
    root?.items,
  ];
  for (const list of lists) {
    if (Array.isArray(list)) return list;
  }
  return [];
}

function firstUser(
  values: readonly unknown[],
): WeKnoraDirectoryUser | undefined {
  for (const value of values) {
    const row = asRecord(value);
    const nested = asRecord(row?.user) ?? asRecord(row?.data);
    const source = nested?.username || nested?.name ? nested : row;
    if (!source) continue;
    const username =
      readNonEmptyString(source.username) || readNonEmptyString(source.name);
    const id = nativeUserId(source.id);
    if (!username || !id) continue;
    const email = (readNonEmptyString(source.email) ?? '').trim().toLowerCase();
    const home =
      positiveIntegerId(source.tenant_id) ??
      positiveIntegerId(source.tenantId) ??
      positiveIntegerId(source.home_tenant_id);
    const disabled =
      source.is_active === false ||
      source.disabled === true ||
      source.status === 'disabled' ||
      source.status === 'deleted';
    return {
      id,
      username: username.trim(),
      email,
      homeTenantId: home,
      disabled,
    };
  }
  return undefined;
}

export async function findDirectoryUser(
  client: WeKnoraInitClient,
  userId: string,
): Promise<
  | { state: 'ok'; user: WeKnoraDirectoryUser }
  | { state: 'FAILED' | 'BLOCKED'; errorCode: string }
  | { state: 'absent' }
> {
  const listed = await listDirectory(client);
  if (listed.state !== 'ok') return listed;
  const matches = listed.users.filter((user) => user.id === userId);
  if (matches.length !== 1) return { state: 'absent' };
  const user = matches[0];
  if (!user) return { state: 'absent' };
  return { state: 'ok', user };
}

/** Enables or disables one WeKnora user. Does not create users or write models. */
export async function setDirectoryUserActive(
  client: WeKnoraInitClient,
  userId: string,
  active: boolean,
): Promise<{ ok: true } | { ok: false; errorCode: string }> {
  const response = await client.post('/system/admin/users/status', {
    user_id: userId,
    is_active: active,
  });
  if (response.status === 403)
    return { ok: false, errorCode: 'WK_ACCESS_DENIED' };
  if (response.status < 200 || response.status >= 300) {
    return { ok: false, errorCode: 'REMOTE_UNKNOWN' };
  }
  const body = asRecord(response.body);
  if (body?.success === false)
    return { ok: false, errorCode: 'REMOTE_UNKNOWN' };
  return { ok: true };
}

interface TenantModelSummary {
  id: string;
  name: string;
  type: string;
  supportsVision?: boolean;
  defaultFor?: readonly string[];
}

export async function listTenantModels(
  client: WeKnoraInitClient,
  tenantId: string,
): Promise<
  | { ok: true; models: readonly TenantModelSummary[] }
  | { ok: false; errorCode: string }
> {
  const result = await client.get('/models', undefined, tenantId);
  if (result.status === 401)
    return { ok: false, errorCode: 'WK_PLATFORM_KEY_INVALID' };
  if (result.status === 403)
    return { ok: false, errorCode: 'WK_ACCESS_DENIED' };
  const parsed = parseModelList({
    status: result.status,
    headers: result.headers,
    body: result.body,
  });
  if (!parsed.ok) return { ok: false, errorCode: 'REMOTE_UNKNOWN' };
  const models: TenantModelSummary[] = [];
  for (const item of parsed.value.items) {
    const row = asRecord(item);
    const id = readNonEmptyString(row?.id);
    const type = readNonEmptyString(row?.type);
    if (!row || !id?.trim() || !type?.trim())
      return { ok: false, errorCode: 'REMOTE_UNKNOWN' };
    if (
      row.tenant_id !== undefined &&
      row.is_builtin !== true &&
      positiveIntegerId(row.tenant_id) !== tenantId
    )
      return { ok: false, errorCode: 'TARGET_MISMATCH' };
    models.push({
      id,
      name: readNonEmptyString(row.name) ?? id,
      type,
      ...(Array.isArray(row.default_for)
        ? {
            defaultFor: row.default_for.filter(
              (value): value is string => typeof value === 'string',
            ),
          }
        : {}),
      ...(asRecord(row.parameters)?.supports_vision === true
        ? { supportsVision: true }
        : {}),
    });
  }
  return { ok: true, models };
}

function isAbsent(
  value: RemoteResult | { status: 'absent' },
): value is { status: 'absent' } {
  return 'status' in value && value.status === 'absent';
}

function hasMore(body: unknown): boolean {
  const root = asRecord(body);
  const data = asRecord(root?.data);
  return root?.has_more === true || data?.has_more === true;
}
