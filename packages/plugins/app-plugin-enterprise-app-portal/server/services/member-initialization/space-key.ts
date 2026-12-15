import type { WeKnoraInitClient } from '../weknora/init-client.js';
import { asRecord, readNonEmptyString } from '../weknora/native-contracts.js';
import type { KeyPolicy } from './policy.js';
import type { RemoteResult } from './execute.js';

export const PORTAL_SPACE_KEY_NAME = 'portal-retrieve';
export const SPACE_API_KEY_SLOT = 'space-api-key';

export interface SpaceKeyIssueResult extends RemoteResult {
  /** One-time secret for server-side seal only. Never copy into receipts. */
  readonly secret?: string;
}

export async function issueDedicatedSpaceKey(
  client: WeKnoraInitClient,
  input: {
    readonly tenantId: string;
    readonly policy: KeyPolicy;
    readonly existingRemoteId?: string | null;
  },
): Promise<SpaceKeyIssueResult> {
  const list = await client.get(
    `/tenants/${encodeURIComponent(input.tenantId)}/api-keys`,
    undefined,
    input.tenantId,
  );
  if (list.status === 403) {
    return { state: 'BLOCKED', errorCode: 'WAIT_OWNER' };
  }
  if (list.status < 200 || list.status >= 300) {
    return { state: 'UNKNOWN', errorCode: 'REMOTE_UNKNOWN' };
  }
  const parsed = parseKeyList(list.body);
  if (!parsed.ok) {
    return { state: 'UNKNOWN', errorCode: 'REMOTE_UNKNOWN' };
  }
  const existingId = input.existingRemoteId?.trim() || undefined;
  const bound = existingId
    ? parsed.keys.find((key) => key.id === existingId)
    : undefined;
  const managed = bound ?? parsed.keys.find(isDedicatedRetrieveKey);
  if (managed) {
    if (!isUsableManagedKey(managed)) {
      return {
        state: 'UNKNOWN',
        errorCode: 'REMOTE_UNKNOWN',
        remoteId: managed.id,
        reused: true,
      };
    }
    return { state: 'VERIFIED', reused: true, remoteId: managed.id };
  }
  if (existingId || parsed.keys.some(isDedicatedRetrieveKey)) {
    return { state: 'UNKNOWN', errorCode: 'REMOTE_UNKNOWN', reused: true };
  }
  const created = await client.post(
    `/tenants/${encodeURIComponent(input.tenantId)}/api-keys`,
    {
      name: PORTAL_SPACE_KEY_NAME,
      full_access: false,
      capabilities: ['retrieve'],
      ttl_days: input.policy.ttlDays,
    },
    input.tenantId,
  );
  if (created.status === 403) {
    return { state: 'BLOCKED', errorCode: 'WAIT_OWNER', posted: true };
  }
  if (created.status < 200 || created.status >= 300) {
    return { state: 'UNKNOWN', errorCode: 'REMOTE_UNKNOWN', posted: true };
  }
  const data =
    asRecord(asRecord(created.body)?.data) ?? asRecord(created.body) ?? {};
  const id = readNonEmptyString(data.id);
  const secret = secretOf(data);
  if (!id) {
    return { state: 'UNKNOWN', errorCode: 'REMOTE_UNKNOWN', posted: true };
  }
  if (!secret) {
    return {
      state: 'BLOCKED',
      errorCode: 'SECRET_UNAVAILABLE',
      posted: true,
      remoteId: id,
    };
  }
  return {
    state: 'VERIFIED',
    reused: false,
    posted: true,
    remoteId: id,
    secret,
  };
}

interface ListedSpaceKey {
  readonly id: string;
  readonly name: string;
  readonly fullAccess: boolean | undefined;
  readonly capabilities: readonly string[];
  readonly status: string | undefined;
  readonly expired: boolean;
  readonly expiresAt: number | undefined;
}

function isDedicatedRetrieveKey(key: ListedSpaceKey): boolean {
  return (
    key.name === PORTAL_SPACE_KEY_NAME &&
    key.fullAccess === false &&
    key.capabilities.includes('retrieve')
  );
}

export function spaceKeyListedState(
  body: unknown,
  remoteId: string,
): { state: 'PRESENT' } | { state: 'UNKNOWN'; errorCode: 'REMOTE_UNKNOWN' } {
  const parsed = parseKeyList(body);
  if (!parsed.ok) {
    return { state: 'UNKNOWN', errorCode: 'REMOTE_UNKNOWN' };
  }
  const key = parsed.keys.find((item) => item.id === remoteId);
  if (!key || keyIsExpiredOrDisabled(key)) {
    return { state: 'UNKNOWN', errorCode: 'REMOTE_UNKNOWN' };
  }
  return { state: 'PRESENT' };
}

function isUsableManagedKey(key: ListedSpaceKey): boolean {
  return isDedicatedRetrieveKey(key) && !keyIsExpiredOrDisabled(key);
}

function keyIsExpiredOrDisabled(key: ListedSpaceKey): boolean {
  if (key.expired) return true;
  if (key.expiresAt !== undefined && key.expiresAt <= Date.now()) return true;
  if (key.status) {
    const status = key.status.toLowerCase();
    if (status === 'disabled' || status === 'revoked' || status === 'expired') {
      return true;
    }
    if (status !== 'active' && status !== 'enabled' && status !== 'valid') {
      return true;
    }
  }
  return false;
}

function parseKeyList(
  body: unknown,
): { ok: true; keys: ListedSpaceKey[] } | { ok: false } {
  const root = asRecord(body);
  const data = root?.data;
  const list = Array.isArray(data)
    ? data
    : (asRecord(data)?.items ?? asRecord(data)?.api_keys ?? root?.items);
  if (!Array.isArray(list)) return { ok: false };
  const keys: ListedSpaceKey[] = [];
  for (const item of list) {
    const parsed = listedKeyOf(item);
    if (parsed) keys.push(parsed);
  }
  return { ok: true, keys };
}

function listedKeyOf(item: unknown): ListedSpaceKey | undefined {
  const row = asRecord(item);
  const id = readNonEmptyString(row?.id);
  if (!row || !id) return undefined;
  const capabilitiesRaw = row?.capabilities;
  const capabilities = Array.isArray(capabilitiesRaw)
    ? capabilitiesRaw.filter(
        (entry): entry is string => typeof entry === 'string',
      )
    : [];
  const status =
    readNonEmptyString(row?.status) ?? readNonEmptyString(row?.state);
  const expiresAt = expiryOf(row);
  return {
    id,
    name: readNonEmptyString(row?.name) ?? '',
    fullAccess:
      typeof row?.full_access === 'boolean' ? row.full_access : undefined,
    capabilities,
    status,
    expired: row?.expired === true || row?.disabled === true,
    expiresAt,
  };
}

function expiryOf(row: Record<string, unknown>): number | undefined {
  const raw = row.expires_at ?? row.expired_at ?? row.expiresAt ?? row.ttl_at;
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return raw > 1_000_000_000_000 ? raw : raw * 1000;
  }
  if (typeof raw === 'string' && raw.trim()) {
    const asNumber = Number(raw);
    if (Number.isFinite(asNumber) && asNumber > 0) {
      return asNumber > 1_000_000_000_000 ? asNumber : asNumber * 1000;
    }
    const parsed = Date.parse(raw);
    return Number.isNaN(parsed) ? undefined : parsed;
  }
  return undefined;
}

function secretOf(data: Record<string, unknown>): string | undefined {
  for (const key of ['api_key', 'key', 'secret', 'token'] as const) {
    const value = data[key];
    if (typeof value === 'string' && value.length > 0) return value;
  }
  return undefined;
}
