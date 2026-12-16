import { isDeepStrictEqual } from 'node:util';
import type { WeKnoraInitClient } from '../weknora/init-client.js';
import type { WeKnoraHttpResult } from '../weknora/http-client.js';
import {
  asRecord,
  parseDefaultSettings,
  parseModelList,
  readNonEmptyString,
} from '../weknora/native-contracts.js';
import { positiveIntegerId } from '../weknora/tenant-id.js';
import type { ModelNames } from './policy.js';
import type {
  DefaultsResult,
  ModelPortResult,
  PurposeResult,
} from './execute.js';

export const PURPOSES = ['chat', 'vision', 'embedding', 'rerank'] as const;
type Purpose = (typeof PURPOSES)[number];
type Results = Record<Purpose, PurposeResult>;
type Row = Record<string, unknown>;
type ConfigResult = ModelPortResult & Results & { defaults: DefaultsResult };
const TYPE_OF = {
  chat: 'KnowledgeQA',
  vision: 'VLLM',
  embedding: 'Embedding',
  rerank: 'Rerank',
} as const;
const DEFAULT_FIELD = {
  chat: 'chat_model_id',
  vision: 'vlm_model_id',
  embedding: 'embedding_model_id',
  rerank: 'rerank_model_id',
} as const;
const DEFAULTS = '/tenants/kv/default-settings';
export interface RecordedModel {
  readonly purpose: string;
  readonly name: string | null;
  readonly modelId: string | null;
}
interface Target {
  readonly tenantId: string;
  readonly modelBaseUrl: string;
  readonly known?: readonly RecordedModel[];
}
export interface ConfigureModelsInput extends Target {
  readonly names: ModelNames;
  readonly employeeKey: string;
}

class ConfigurationError extends Error {}
function requireConfig(value: unknown, code = 'REMOTE_UNKNOWN'): asserts value {
  if (!value) throw new ConfigurationError(code);
}
function failure(error: unknown): string {
  return error instanceof ConfigurationError ? error.message : 'REMOTE_UNKNOWN';
}
function checkHttp(result: WeKnoraHttpResult, expected = 200) {
  if (result.status === 401)
    throw new ConfigurationError('WK_PLATFORM_KEY_INVALID');
  if (result.status === 403) throw new ConfigurationError('WK_ACCESS_DENIED');
  if ([400, 422].includes(result.status))
    throw new ConfigurationError('MODEL_CONFIG_INVALID');
  requireConfig(
    result.status === expected && asRecord(result.body)?.success === true,
  );
}
function record(result: WeKnoraHttpResult, status = 200) {
  checkHttp(result, status);
  const row = asRecord(asRecord(result.body)?.data);
  requireConfig(row);
  return row;
}
function idOf(row: Row) {
  const id = readNonEmptyString(row.id);
  requireConfig(id && /^[a-zA-Z0-9_-]+$/u.test(id));
  return id;
}
function blocked(code: string, modelId?: string): PurposeResult {
  return {
    verified: false,
    configured: false,
    reused: false,
    errorCode: code,
    ...(modelId ? { modelId } : {}),
  };
}
function emptyDefaults(code: string, defaultWrites = 0): DefaultsResult {
  return {
    state: code === 'REMOTE_UNKNOWN' ? 'UNKNOWN' : 'BLOCKED',
    errorCode: code,
    matches: { chat: false, vision: false, embedding: false, rerank: false },
    configuredCount: 0,
    verifiedCount: 0,
    defaultWrites,
  };
}
export function unavailableModels(
  code = 'MODEL_EXECUTOR_UNAVAILABLE',
): ConfigResult {
  return {
    chat: blocked(code),
    vision: blocked(code),
    embedding: blocked(code),
    rerank: blocked(code),
    defaults: emptyDefaults(code),
    createdModels: 0,
    modelWrites: 0,
    probeCalls: 0,
    sharedChatVision: false,
    chatVerified: false,
    visionVerified: false,
    embeddingVerified: false,
    rerankVerified: false,
  };
}
function normalizedBase(value: unknown) {
  return readNonEmptyString(value)?.trim().replace(/\/+$/u, '');
}
function validBase(value: string) {
  try {
    const url = new URL(value);
    return (
      ['http:', 'https:'].includes(url.protocol) &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash
    );
  } catch {
    return false;
  }
}

// A GET must prove its own identity and metadata. Never synthesize an id,
// an empty parameter object or a credential from the outgoing request.
async function readModelRecord(
  client: WeKnoraInitClient,
  target: Target,
  id: string,
  name: string,
  type: string,
) {
  const row = record(
    await client.get(
      '/models/' + encodeURIComponent(id),
      undefined,
      target.tenantId,
    ),
  );
  const params = asRecord(row.parameters);
  requireConfig(
    idOf(row) === id &&
      positiveIntegerId(row.tenant_id) === target.tenantId &&
      params,
  );
  requireConfig(
    row.name === name &&
      row.type === type &&
      row.is_builtin === false &&
      row.source === 'remote' &&
      row.status === 'active',
    'MODEL_CONFLICT',
  );
  requireConfig(
    params.provider === 'generic' &&
      normalizedBase(params.base_url) === normalizedBase(target.modelBaseUrl) &&
      typeof params.supports_vision === 'boolean' &&
      asRecord(asRecord(row.credentials)?.api_key)?.configured === true,
  );
  return { row, params };
}

async function checkDefaults(
  client: WeKnoraInitClient,
  tenantId: string,
  results: Results,
  write: boolean,
): Promise<DefaultsResult> {
  const read = async () => {
    const response = await client.get(DEFAULTS, undefined, tenantId);
    checkHttp(response);
    const parsed = parseDefaultSettings(response);
    requireConfig(parsed.ok);
    const value = parsed.value;
    for (const key of [
      ...Object.values(DEFAULT_FIELD),
      'utility_model_id',
      'asr_model_id',
    ]) {
      requireConfig(typeof value[key] === 'string');
    }
    return value;
  };
  let defaultWrites = 0;
  try {
    const first = await read();
    const next = { ...first };
    for (const purpose of PURPOSES) {
      const key = DEFAULT_FIELD[purpose];
      const model = results[purpose];
      // Manual choices always win. Do not write a partial set after errors.
      if (first[key] === '' && model.verified && model.modelId)
        next[key] = model.modelId;
    }
    let current = first;
    if (
      write &&
      PURPOSES.every((p) => results[p].verified) &&
      !isDeepStrictEqual(next, first)
    ) {
      requireConfig(isDeepStrictEqual(first, await read()), 'DEFAULT_DRIFT');
      defaultWrites++;
      checkHttp(await client.put(DEFAULTS, next, tenantId));
      current = await read();
      for (const key of Object.keys(first)) {
        if (!Object.values<string>(DEFAULT_FIELD).includes(key)) {
          requireConfig(
            isDeepStrictEqual(first[key], current[key]),
            'VERIFY_MISMATCH',
          );
        }
      }
    }
    const matches = {
      chat: false,
      vision: false,
      embedding: false,
      rerank: false,
    };
    for (const p of PURPOSES) {
      matches[p] =
        Boolean(results[p].modelId) &&
        current[DEFAULT_FIELD[p]] === results[p].modelId;
    }
    const configuredCount = PURPOSES.filter(
      (p) => matches[p] && results[p].configured,
    ).length;
    const verifiedCount = PURPOSES.filter(
      (p) => matches[p] && results[p].verified,
    ).length;
    const unknown = PURPOSES.some(
      (p) => results[p].errorCode === 'REMOTE_UNKNOWN',
    );
    return {
      state: verifiedCount === 4 ? 'VERIFIED' : unknown ? 'UNKNOWN' : 'BLOCKED',
      errorCode:
        verifiedCount === 4
          ? undefined
          : unknown
            ? 'REMOTE_UNKNOWN'
            : 'VERIFY_MISMATCH',
      matches,
      configuredCount,
      verifiedCount,
      defaultWrites,
    };
  } catch (error) {
    return emptyDefaults(failure(error), defaultWrites);
  }
}

export function configureEmployeeModels(
  client: WeKnoraInitClient,
  input: ConfigureModelsInput,
): Promise<ConfigResult> {
  return processModels(client, input, input);
}
export function reconcileEmployeeModels(
  client: WeKnoraInitClient,
  input: Target & { known: readonly RecordedModel[] },
): Promise<ConfigResult> {
  return processModels(client, input);
}

// Only apply receives a write specification and the employee's NEW-API key.
// Reconcile accepts no secret, never calls a write method, and uses recorded IDs.
async function processModels(
  client: WeKnoraInitClient,
  target: Target,
  apply?: ConfigureModelsInput,
): Promise<ConfigResult> {
  if (client.principalKind() !== 'platformKey')
    return unavailableModels('WK_PLATFORM_KEY_UNAVAILABLE');
  if (
    positiveIntegerId(target.tenantId) !== target.tenantId ||
    !target.tenantId
  )
    return unavailableModels('WAIT_SPACE');
  if (
    !validBase(target.modelBaseUrl) ||
    (apply &&
      (!apply.employeeKey.trim() ||
        PURPOSES.some((p) => !apply.names[p]?.trim())))
  ) {
    return unavailableModels('MODEL_CONFIG_INVALID');
  }
  const listed = new Map<string, string>();
  try {
    const response = await client.get('/models', undefined, target.tenantId);
    checkHttp(response);
    const list = parseModelList(response);
    requireConfig(list.ok);
    for (const item of list.value.items) {
      const row = asRecord(item);
      const name = readNonEmptyString(row?.name);
      requireConfig(row && name && name.trim());
      const id = idOf(row);
      requireConfig(!listed.has(id));
      listed.set(id, name);
    }
  } catch (error) {
    return unavailableModels(failure(error));
  }
  const saved = (p: Purpose) =>
    target.known?.filter((item) => item.purpose === p) ?? [];
  const nameOf = (p: Purpose) => apply?.names[p] ?? saved(p)[0]?.name;
  const shared = Boolean(nameOf('chat')) && nameOf('chat') === nameOf('vision');
  const result: Results = {
    chat: blocked('REMOTE_UNKNOWN'),
    vision: blocked('REMOTE_UNKNOWN'),
    embedding: blocked('REMOTE_UNKNOWN'),
    rerank: blocked('REMOTE_UNKNOWN'),
  };
  let createdModels = 0;
  let modelWrites = 0;
  let stop: string | undefined;
  for (const purpose of PURPOSES) {
    if (stop) {
      result[purpose] = blocked(stop);
      continue;
    }
    const name = nameOf(purpose);
    const sharedVision = shared && purpose === 'vision';
    const type = sharedVision ? TYPE_OF.chat : TYPE_OF[purpose];
    let id: string | undefined;
    let posted = false;
    let updated = false;
    try {
      requireConfig(name && name.trim());
      const records = saved(purpose);
      requireConfig(records.length <= 1);
      const prior = records[0];
      if (!apply) requireConfig(prior?.modelId?.trim() && prior.name === name);
      if (sharedVision) {
        const chat = result.chat;
        requireConfig(chat.verified && chat.modelId, chat.errorCode);
        id = chat.modelId;
        requireConfig(
          !prior?.modelId || prior.modelId === id,
          'MODEL_CONFLICT',
        );
      } else if (prior?.modelId && prior.name === name) {
        id = prior.modelId;
      }
      const existing = [...listed].filter(([, n]) => n === name);
      if (id) {
        requireConfig(listed.get(id) === name, 'VERIFY_MISMATCH');
      } else {
        requireConfig(apply);
        requireConfig(!existing.length, 'MODEL_CONFLICT');
        modelWrites++;
        const created = record(
          await client.post(
            '/models',
            {
              name,
              display_name: `Portal ${purpose}`,
              type,
              source: 'remote',
              parameters: {
                provider: 'generic',
                base_url: target.modelBaseUrl,
                api_key: apply.employeeKey,
                supports_vision:
                  purpose === 'vision' || (shared && purpose === 'chat'),
              },
            },
            target.tenantId,
          ),
          201,
        );
        const newId = idOf(created);
        requireConfig(!listed.has(newId));
        id = newId;
        listed.set(id, name);
        posted = true;
        createdModels++;
      }
      const { row, params } = await readModelRecord(
        client,
        target,
        id,
        name,
        type,
      );
      if (purpose === 'vision' && !params.supports_vision) {
        requireConfig(
          apply && sharedVision && !result.chat.updated && result.chat.reused,
          'VERIFY_MISMATCH',
        );
        requireConfig(
          row.display_name === 'Portal chat' &&
            typeof row.description === 'string',
          'MODEL_CONFLICT',
        );
        requireConfig(!('api_key' in params) && !('app_secret' in params));
        const parameters = { ...params, supports_vision: true };
        modelWrites++;
        const written = record(
          await client.put(
            '/models/' + encodeURIComponent(id),
            {
              name,
              type,
              source: row.source,
              display_name: row.display_name,
              description: row.description,
              parameters,
            },
            target.tenantId,
          ),
        );
        requireConfig(idOf(written) === id);
        const after = await readModelRecord(client, target, id, name, type);
        requireConfig(
          isDeepStrictEqual(after.params, parameters) &&
            after.row.description === row.description &&
            after.row.display_name === row.display_name,
          'VERIFY_MISMATCH',
        );
        updated = true;
      }
      result[purpose] = {
        modelId: id,
        name,
        configured: true,
        verified: true,
        reused: !posted,
        updated,
      };
    } catch (error) {
      const code = failure(error);
      result[purpose] = blocked(code, id);
      if (
        code === 'WK_PLATFORM_KEY_INVALID' ||
        code === 'WK_ACCESS_DENIED' ||
        (apply && code === 'REMOTE_UNKNOWN')
      )
        stop = code;
    }
  }
  const defaults = stop
    ? emptyDefaults(stop)
    : await checkDefaults(client, target.tenantId, result, Boolean(apply));
  return {
    ...result,
    defaults,
    createdModels,
    modelWrites,
    probeCalls: 0,
    sharedChatVision: shared && result.chat.verified && result.vision.verified,
    chatVerified: result.chat.verified,
    visionVerified: result.vision.verified,
    embeddingVerified: result.embedding.verified,
    rerankVerified: result.rerank.verified,
  };
}
