import type { WeKnoraInitClient } from '../weknora/init-client.js';
import { asRecord, readNonEmptyString } from '../weknora/native-contracts.js';
import type { KeyPolicy } from './policy.js';
import type { RemoteResult } from './execute.js';

export const PORTAL_SPACE_KEY_NAME = 'portal-retrieve';

export async function issueDedicatedSpaceKey(
  client: WeKnoraInitClient,
  input: {
    readonly tenantId: string;
    readonly policy: KeyPolicy;
  },
): Promise<RemoteResult> {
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
  const managed = parsed.keys.find(isDedicatedRetrieveKey);
  if (managed) {
    return { state: 'VERIFIED', reused: true, remoteId: managed.id };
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
  const id =
    readNonEmptyString(asRecord(asRecord(created.body)?.data)?.id) ??
    readNonEmptyString(asRecord(created.body)?.id);
  return {
    state: id ? 'VERIFIED' : 'UNKNOWN',
    reused: false,
    posted: true,
    remoteId: id,
    errorCode: id ? undefined : 'REMOTE_UNKNOWN',
  };
}

interface ListedSpaceKey {
  readonly id: string;
  readonly name: string;
  readonly fullAccess: boolean | undefined;
  readonly capabilities: readonly string[];
}

function isDedicatedRetrieveKey(key: ListedSpaceKey): boolean {
  return (
    key.name === PORTAL_SPACE_KEY_NAME &&
    key.fullAccess === false &&
    key.capabilities.includes('retrieve')
  );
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
    const row = asRecord(item);
    const id = readNonEmptyString(row?.id);
    if (!id) continue;
    const capabilitiesRaw = row?.capabilities;
    const capabilities = Array.isArray(capabilitiesRaw)
      ? capabilitiesRaw.filter(
          (entry): entry is string => typeof entry === 'string',
        )
      : [];
    keys.push({
      id,
      name: readNonEmptyString(row?.name) ?? '',
      fullAccess:
        typeof row?.full_access === 'boolean' ? row.full_access : undefined,
      capabilities,
    });
  }
  return { ok: true, keys };
}
