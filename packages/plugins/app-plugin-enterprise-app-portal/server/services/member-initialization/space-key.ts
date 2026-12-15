import type { WeKnoraInitClient } from '../weknora/init-client.js';
import { asRecord, readNonEmptyString } from '../weknora/native-contracts.js';
import type { KeyPolicy } from './policy.js';
import type { RemoteResult } from './execute.js';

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
  if (list.status >= 200 && list.status < 300) {
    const keys = keysIn(list.body);
    const managed = keys.find((key) => key.id);
    if (managed) {
      return { state: 'VERIFIED', reused: true, remoteId: managed.id };
    }
  }
  const created = await client.post(
    `/tenants/${encodeURIComponent(input.tenantId)}/api-keys`,
    {
      name: 'portal-retrieve',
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

function keysIn(body: unknown): Array<{ id: string }> {
  const root = asRecord(body);
  const data = root?.data;
  const list = Array.isArray(data)
    ? data
    : (asRecord(data)?.items ?? asRecord(data)?.api_keys ?? root?.items);
  if (!Array.isArray(list)) return [];
  const keys: Array<{ id: string }> = [];
  for (const item of list) {
    const id = readNonEmptyString(asRecord(item)?.id);
    if (id) keys.push({ id });
  }
  return keys;
}
