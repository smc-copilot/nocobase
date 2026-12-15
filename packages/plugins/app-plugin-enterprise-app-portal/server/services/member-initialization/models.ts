import type { WeKnoraInitClient } from '../weknora/init-client.js';
import {
  asRecord,
  parseDefaultSettings,
  parseModelList,
  readNonEmptyString,
} from '../weknora/native-contracts.js';
import { authenticateModelCatalog } from '../new-api/token-client.js';
import type { ModelNames } from './policy.js';
import type {
  DefaultsResult,
  ModelPortResult,
  PurposeResult,
  RemoteResult,
} from './execute.js';

export interface ConfigureModelsInput {
  readonly tenantId: string;
  readonly employeeKey: string;
  readonly modelBaseUrl: string;
  readonly names: ModelNames;
  readonly probeEnabled: boolean;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly fetchImpl: typeof fetch;
}

const PURPOSES = ['chat', 'vision', 'embedding', 'rerank'] as const;
type Purpose = (typeof PURPOSES)[number];

const TYPE_OF: Record<Purpose, string> = {
  chat: 'KnowledgeQA',
  vision: 'KnowledgeQA',
  embedding: 'Embedding',
  rerank: 'Rerank',
};

const DEFAULT_FIELD: Record<Purpose, string> = {
  chat: 'chat_model_id',
  vision: 'vlm_model_id',
  embedding: 'embedding_model_id',
  rerank: 'rerank_model_id',
};

export async function configureEmployeeModels(
  client: WeKnoraInitClient,
  input: ConfigureModelsInput,
): Promise<ModelPortResult> {
  const emptyPurpose = (errorCode: string): PurposeResult => ({
    verified: false,
    configured: false,
    reused: false,
    errorCode,
  });
  const blocked = (errorCode: string): ModelPortResult => ({
    catalog: { state: 'BLOCKED', errorCode },
    chat: emptyPurpose(errorCode),
    vision: emptyPurpose(errorCode),
    embedding: emptyPurpose(errorCode),
    rerank: emptyPurpose(errorCode),
    defaults: emptyDefaults(errorCode),
    createdModels: 0,
    modelWrites: 0,
    probeCalls: 0,
    sharedChatVision: false,
    chatVerified: false,
    visionVerified: false,
    embeddingVerified: false,
    rerankVerified: false,
  });

  const catalog = await authenticateModelCatalog(
    input.env,
    input.employeeKey,
    input.fetchImpl,
  );
  if (!catalog.ok) {
    return blocked(catalog.errorCode);
  }
  const catalogIds = new Set(catalog.ids);
  const catalogStep: RemoteResult = {
    state: PURPOSES.every((purpose) => catalogIds.has(input.names[purpose]))
      ? 'VERIFIED'
      : 'BLOCKED',
    errorCode: PURPOSES.every((purpose) => catalogIds.has(input.names[purpose]))
      ? undefined
      : 'MODEL_MISSING',
    reused: true,
  };

  let probeCalls = 0;
  let modelWrites = 0;
  const byPurpose: Record<Purpose, PurposeResult> = {
    chat: emptyPurpose('MODEL_MISSING'),
    vision: emptyPurpose('MODEL_MISSING'),
    embedding: emptyPurpose('MODEL_MISSING'),
    rerank: emptyPurpose('MODEL_MISSING'),
  };

  const chatName = input.names.chat;
  const visionName = input.names.vision;
  const shareName = chatName === visionName;

  if (!input.probeEnabled) {
    for (const purpose of PURPOSES) {
      byPurpose[purpose] = emptyPurpose('PROBE_DISABLED');
    }
    return resultOf(catalogStep, byPurpose, emptyDefaults('PROBE_DISABLED'), {
      createdModels: 0,
      modelWrites: 0,
      probeCalls: 0,
      sharedChatVision: false,
    });
  }

  const listed = await listSpaceModels(client, input.tenantId);
  if (!listed.ok) {
    for (const purpose of PURPOSES) {
      byPurpose[purpose] = emptyPurpose(listed.errorCode);
    }
    return resultOf(catalogStep, byPurpose, emptyDefaults(listed.errorCode), {
      createdModels: 0,
      modelWrites: 0,
      probeCalls: 0,
      sharedChatVision: false,
    });
  }
  const managed = new Map<string, SpaceModel>();
  for (const model of listed.models) {
    if (model.name) managed.set(model.name, model);
  }

  const ensure = async (
    purpose: Purpose,
    name: string,
    supportsVision: boolean,
    dimension?: number,
  ): Promise<{
    id: string | undefined;
    created: boolean;
    errorCode?: string;
  }> => {
    if (!catalogIds.has(name)) {
      return { id: undefined, created: false, errorCode: 'MODEL_MISSING' };
    }
    const found = managed.get(name);
    if (found) {
      const details = await resolveSpaceModel(client, input.tenantId, found);
      if (
        !modelMatchesPurpose(
          details,
          purpose,
          shareName,
          input.modelBaseUrl,
        )
      ) {
        return { id: undefined, created: false, errorCode: 'MODEL_CONFLICT' };
      }
      return { id: details.id, created: false };
    }
    const type = purpose === 'vision' && !shareName ? 'VLLM' : TYPE_OF[purpose];
    const body: Record<string, unknown> = {
      name,
      display_name: `Portal ${purpose}`,
      type,
      source: 'remote',
      parameters: {
        provider: 'generic',
        base_url: input.modelBaseUrl,
        api_key: input.employeeKey,
        supports_vision: supportsVision,
        ...(purpose === 'embedding' && dimension
          ? { embedding_parameters: { dimension } }
          : {}),
      },
    };
    const created = await client.post('/models', body, input.tenantId);
    modelWrites += 1;
    if (created.status < 200 || created.status >= 300) {
      return { id: undefined, created: false, errorCode: 'REMOTE_UNKNOWN' };
    }
    const id =
      readNonEmptyString(asRecord(asRecord(created.body)?.data)?.id) ??
      readNonEmptyString(asRecord(created.body)?.id);
    if (!id)
      return { id: undefined, created: true, errorCode: 'REMOTE_UNKNOWN' };
    managed.set(name, {
      id,
      name,
      type,
      source: 'remote',
      baseUrl: normalizeBase(input.modelBaseUrl),
    });
    return { id, created: true };
  };

  const chatProbe = await probeChat(input, chatName);
  probeCalls += chatProbe.calls;
  if (!catalogIds.has(chatName)) {
    byPurpose.chat = emptyPurpose('MODEL_MISSING');
  } else if (!chatProbe.ok) {
    byPurpose.chat = emptyPurpose('PROBE_FAILED');
  } else {
    const saved = await ensure('chat', chatName, false);
    byPurpose.chat = saved.id
      ? {
          verified: true,
          configured: true,
          reused: !saved.created,
          modelId: saved.id,
          name: chatName,
        }
      : emptyPurpose(saved.errorCode ?? 'PROBE_FAILED');
  }

  let visionOk = false;
  const visionProbe = await probeVision(input, visionName);
  probeCalls += visionProbe.calls;
  if (!catalogIds.has(visionName)) {
    byPurpose.vision = emptyPurpose('MODEL_MISSING');
  } else if (!visionProbe.ok) {
    byPurpose.vision = emptyPurpose('PROBE_FAILED');
  } else {
    visionOk = true;
    if (shareName && byPurpose.chat.modelId) {
      const current = await readModelRecord(
        client,
        input.tenantId,
        byPurpose.chat.modelId,
      );
      if (!current.ok) {
        byPurpose.vision = emptyPurpose(current.errorCode);
        visionOk = false;
      } else {
        const parameters = {
          ...(current.model.parameters ?? {}),
          provider:
            readNonEmptyString(current.model.parameters?.provider) ??
            'generic',
          base_url:
            readNonEmptyString(current.model.parameters?.base_url) ??
            input.modelBaseUrl,
          api_key: input.employeeKey,
          supports_vision: true,
        };
        const updated = await client.put(
          `/models/${byPurpose.chat.modelId}`,
          {
            name: current.model.name || chatName,
            type: current.model.type || TYPE_OF.chat,
            source: current.model.source ?? 'remote',
            parameters,
          },
          input.tenantId,
        );
        modelWrites += 1;
        if (updated.status >= 200 && updated.status < 300) {
          byPurpose.vision = {
            verified: true,
            configured: true,
            reused: true,
            modelId: byPurpose.chat.modelId,
            name: visionName,
          };
        } else {
          byPurpose.vision = emptyPurpose('PROBE_FAILED');
          visionOk = false;
        }
      }
    } else {
      const saved = await ensure('vision', visionName, true);
      byPurpose.vision = saved.id
        ? {
            verified: true,
            configured: true,
            reused: !saved.created,
            modelId: saved.id,
            name: visionName,
          }
        : emptyPurpose(saved.errorCode ?? 'PROBE_FAILED');
    }
  }

  const embeddingProbe = await probeEmbedding(input, input.names.embedding);
  probeCalls += embeddingProbe.calls;
  if (!catalogIds.has(input.names.embedding)) {
    byPurpose.embedding = emptyPurpose('MODEL_MISSING');
  } else if (!embeddingProbe.ok || !embeddingProbe.dimension) {
    byPurpose.embedding = emptyPurpose('PROBE_FAILED');
  } else {
    const saved = await ensure(
      'embedding',
      input.names.embedding,
      false,
      embeddingProbe.dimension,
    );
    byPurpose.embedding = saved.id
      ? {
          verified: true,
          configured: true,
          reused: !saved.created,
          modelId: saved.id,
          name: input.names.embedding,
        }
      : emptyPurpose(saved.errorCode ?? 'PROBE_FAILED');
  }

  const rerankProbe = await probeRerank(input, input.names.rerank);
  probeCalls += rerankProbe.calls;
  if (!catalogIds.has(input.names.rerank)) {
    byPurpose.rerank = emptyPurpose('MODEL_MISSING');
  } else if (!rerankProbe.ok) {
    byPurpose.rerank = emptyPurpose('PROBE_FAILED');
  } else {
    const saved = await ensure('rerank', input.names.rerank, false);
    byPurpose.rerank = saved.id
      ? {
          verified: true,
          configured: true,
          reused: !saved.created,
          modelId: saved.id,
          name: input.names.rerank,
        }
      : emptyPurpose(saved.errorCode ?? 'PROBE_FAILED');
  }

  const defaults = await writeDefaults(client, input.tenantId, byPurpose);
  const createdModels = [
    byPurpose.chat,
    byPurpose.vision,
    byPurpose.embedding,
    byPurpose.rerank,
  ].filter((item) => item.configured && !item.reused).length;

  return resultOf(catalogStep, byPurpose, defaults, {
    createdModels,
    modelWrites,
    probeCalls,
    sharedChatVision: shareName && visionOk && Boolean(byPurpose.chat.modelId),
  });
}

async function writeDefaults(
  client: WeKnoraInitClient,
  tenantId: string,
  byPurpose: Record<Purpose, PurposeResult>,
): Promise<DefaultsResult> {
  const read = async () => {
    const result = await client.get(
      '/tenants/kv/default-settings',
      undefined,
      tenantId,
    );
    return parseDefaultSettings({
      status: result.status,
      headers: result.headers,
      body: result.body,
    });
  };
  const first = await read();
  if (!first.ok) {
    return emptyDefaults(
      first.reasonCode === 'ACCESS_DENIED'
        ? 'WK_ACCESS_DENIED'
        : 'SPACE_UNVERIFIED',
    );
  }
  const snapshot = { ...first.value };
  const next = { ...snapshot };
  const managed: Purpose[] = [];
  for (const purpose of PURPOSES) {
    const field = DEFAULT_FIELD[purpose];
    const modelId = byPurpose[purpose].modelId;
    if (!byPurpose[purpose].verified || !modelId) continue;
    const current = next[field];
    if (current == null || current === '' || current === modelId) {
      next[field] = modelId;
      managed.push(purpose);
    }
  }
  const unchanged = PURPOSES.every(
    (purpose) =>
      snapshot[DEFAULT_FIELD[purpose]] === next[DEFAULT_FIELD[purpose]],
  );
  let defaultWrites = 0;
  if (!unchanged) {
    const mid = await read();
    if (!mid.ok) return emptyDefaults('DEFAULT_DRIFT');
    for (const key of Object.keys(snapshot)) {
      if (JSON.stringify(mid.value[key]) !== JSON.stringify(snapshot[key])) {
        return emptyDefaults('DEFAULT_DRIFT');
      }
    }
    const put = await client.put(
      '/tenants/kv/default-settings',
      next,
      tenantId,
    );
    defaultWrites += 1;
    if (put.status < 200 || put.status >= 300) {
      return emptyDefaults('REMOTE_UNKNOWN');
    }
  }
  const after = await read();
  if (!after.ok) return emptyDefaults('VERIFY_MISMATCH');
  const matches = {
    chat: after.value.chat_model_id === byPurpose.chat.modelId,
    vision: after.value.vlm_model_id === byPurpose.vision.modelId,
    embedding: after.value.embedding_model_id === byPurpose.embedding.modelId,
    rerank: after.value.rerank_model_id === byPurpose.rerank.modelId,
  };
  const configuredCount = PURPOSES.filter(
    (purpose) =>
      Boolean(byPurpose[purpose].modelId) &&
      after.value[DEFAULT_FIELD[purpose]] === byPurpose[purpose].modelId,
  ).length;
  const verifiedCount = PURPOSES.filter(
    (purpose) =>
      byPurpose[purpose].verified &&
      after.value[DEFAULT_FIELD[purpose]] === byPurpose[purpose].modelId,
  ).length;
  if (after.value.utility_model_id !== snapshot.utility_model_id) {
    return emptyDefaults('VERIFY_MISMATCH');
  }
  if (after.value.asr_model_id !== snapshot.asr_model_id) {
    return emptyDefaults('VERIFY_MISMATCH');
  }
  const all =
    verifiedCount === 4 &&
    matches.chat &&
    matches.vision &&
    matches.embedding &&
    matches.rerank;
  return {
    state: all ? 'VERIFIED' : 'BLOCKED',
    errorCode: all ? undefined : 'VERIFY_MISMATCH',
    matches,
    configuredCount,
    verifiedCount,
    defaultWrites,
  };
}

interface SpaceModel {
  readonly id: string;
  readonly name: string;
  readonly type: string;
  readonly source?: string;
  readonly baseUrl?: string;
  readonly parameters?: Record<string, unknown>;
}

async function listSpaceModels(
  client: WeKnoraInitClient,
  tenantId: string,
): Promise<
  { ok: true; models: SpaceModel[] } | { ok: false; errorCode: string }
> {
  const result = await client.get('/models', undefined, tenantId);
  if (result.status === 403) {
    return { ok: false, errorCode: 'WK_ACCESS_DENIED' };
  }
  const parsed = parseModelList({
    status: result.status,
    headers: result.headers,
    body: result.body,
  });
  if (!parsed.ok) return { ok: false, errorCode: 'REMOTE_UNKNOWN' };
  const models: SpaceModel[] = [];
  for (const item of parsed.value.items) {
    const parsedItem = spaceModelOf(item);
    if (parsedItem) models.push(parsedItem);
  }
  return { ok: true, models };
}

async function resolveSpaceModel(
  client: WeKnoraInitClient,
  tenantId: string,
  listed: SpaceModel,
): Promise<SpaceModel> {
  if (listed.type && listed.baseUrl !== undefined && listed.source) {
    return listed;
  }
  const result = await client.get(`/models/${listed.id}`, undefined, tenantId);
  if (result.status < 200 || result.status >= 300) return listed;
  const data =
    asRecord(asRecord(result.body)?.data) ?? asRecord(result.body) ?? {};
  return spaceModelOf({ ...listed, ...data }) ?? listed;
}

async function readModelRecord(
  client: WeKnoraInitClient,
  tenantId: string,
  id: string,
): Promise<
  { ok: true; model: SpaceModel } | { ok: false; errorCode: string }
> {
  const result = await client.get(`/models/${id}`, undefined, tenantId);
  if (result.status < 200 || result.status >= 300) {
    return { ok: false, errorCode: 'REMOTE_UNKNOWN' };
  }
  const data =
    asRecord(asRecord(result.body)?.data) ?? asRecord(result.body) ?? {};
  const model = spaceModelOf({ id, ...data });
  if (!model) return { ok: false, errorCode: 'REMOTE_UNKNOWN' };
  return { ok: true, model };
}

function spaceModelOf(item: unknown): SpaceModel | undefined {
  const row = asRecord(item);
  const id = readNonEmptyString(row?.id);
  if (!id) return undefined;
  const parameters = asRecord(row?.parameters);
  return {
    id,
    name: readNonEmptyString(row?.name) ?? '',
    type: readNonEmptyString(row?.type) ?? '',
    source: readNonEmptyString(row?.source),
    baseUrl: normalizeBase(readNonEmptyString(parameters?.base_url)),
    parameters,
  };
}

function modelMatchesPurpose(
  model: SpaceModel,
  purpose: Purpose,
  shareName: boolean,
  modelBaseUrl: string,
): boolean {
  const expectedType =
    purpose === 'vision' && !shareName ? 'VLLM' : TYPE_OF[purpose];
  if (model.type && model.type !== expectedType) return false;
  if (model.source && model.source !== 'remote') return false;
  const expectedBase = normalizeBase(modelBaseUrl);
  if (model.baseUrl && expectedBase && model.baseUrl !== expectedBase) {
    return false;
  }
  return Boolean(model.type);
}

function normalizeBase(value: string | undefined): string | undefined {
  return value ? value.replace(/\/$/u, '') : undefined;
}

async function probeChat(
  input: ConfigureModelsInput,
  name: string,
): Promise<{ ok: boolean; calls: number }> {
  const response = await input.fetchImpl(
    `${input.modelBaseUrl.replace(/\/$/u, '')}/chat/completions`,
    {
      method: 'POST',
      headers: {
        accept: 'application/json',
        'content-type': 'application/json',
        authorization: `Bearer ${input.employeeKey}`,
      },
      body: JSON.stringify({
        model: name,
        messages: [{ role: 'user', content: 'Reply with PORTAL_OK' }],
      }),
    },
  );
  if (!response.ok) return { ok: false, calls: 1 };
  const content = chatMessageContent(asRecord(await readJson(response)));
  return { ok: content.includes('PORTAL_OK'), calls: 1 };
}

async function probeVision(
  input: ConfigureModelsInput,
  name: string,
): Promise<{ ok: boolean; calls: number }> {
  const response = await input.fetchImpl(
    `${input.modelBaseUrl.replace(/\/$/u, '')}/chat/completions`,
    {
      method: 'POST',
      headers: {
        accept: 'application/json',
        'content-type': 'application/json',
        authorization: `Bearer ${input.employeeKey}`,
      },
      body: JSON.stringify({
        model: name,
        messages: [
          {
            role: 'user',
            content: [
              {
                type: 'image_url',
                image_url: { url: 'data:image/png;base64,portal-vision' },
              },
            ],
          },
        ],
      }),
    },
  );
  if (!response.ok) return { ok: false, calls: 1 };
  const content = chatMessageContent(asRecord(await readJson(response)));
  return { ok: content.length > 0 && content !== 'PORTAL_OK', calls: 1 };
}

async function probeEmbedding(
  input: ConfigureModelsInput,
  name: string,
): Promise<{ ok: boolean; calls: number; dimension?: number }> {
  const response = await input.fetchImpl(
    `${input.modelBaseUrl.replace(/\/$/u, '')}/embeddings`,
    {
      method: 'POST',
      headers: {
        accept: 'application/json',
        'content-type': 'application/json',
        authorization: `Bearer ${input.employeeKey}`,
      },
      body: JSON.stringify({ model: name, input: ['alpha', 'beta'] }),
    },
  );
  if (!response.ok) return { ok: false, calls: 1 };
  const body = asRecord(await readJson(response));
  const data = Array.isArray(body?.data) ? body.data : [];
  if (data.length !== 2) return { ok: false, calls: 1 };
  const vectors = data.map((item) => asRecord(item)?.embedding);
  if (
    !Array.isArray(vectors[0]) ||
    !Array.isArray(vectors[1]) ||
    vectors[0].length === 0 ||
    vectors[0].length !== vectors[1].length
  ) {
    return { ok: false, calls: 1 };
  }
  return { ok: true, calls: 1, dimension: vectors[0].length };
}

async function probeRerank(
  input: ConfigureModelsInput,
  name: string,
): Promise<{ ok: boolean; calls: number }> {
  const response = await input.fetchImpl(
    `${input.modelBaseUrl.replace(/\/$/u, '')}/rerank`,
    {
      method: 'POST',
      headers: {
        accept: 'application/json',
        'content-type': 'application/json',
        authorization: `Bearer ${input.employeeKey}`,
      },
      body: JSON.stringify({
        model: name,
        query: 'portal',
        documents: ['portal relevant', 'unrelated weather'],
      }),
    },
  );
  if (!response.ok) return { ok: false, calls: 1 };
  const body = asRecord(await readJson(response));
  const results = Array.isArray(body?.results) ? body.results : [];
  const first = asRecord(results[0]);
  return { ok: Boolean(first) && Number(first?.index) === 0, calls: 1 };
}

function emptyDefaults(errorCode: string): DefaultsResult {
  return {
    state: 'BLOCKED',
    errorCode,
    matches: { chat: false, vision: false, embedding: false, rerank: false },
    configuredCount: 0,
    verifiedCount: 0,
    defaultWrites: 0,
  };
}

function resultOf(
  catalog: RemoteResult,
  byPurpose: Record<Purpose, PurposeResult>,
  defaults: DefaultsResult,
  counts: {
    createdModels: number;
    modelWrites: number;
    probeCalls: number;
    sharedChatVision: boolean;
  },
): ModelPortResult {
  return {
    catalog,
    chat: byPurpose.chat,
    vision: byPurpose.vision,
    embedding: byPurpose.embedding,
    rerank: byPurpose.rerank,
    defaults,
    createdModels: counts.createdModels,
    modelWrites: counts.modelWrites,
    probeCalls: counts.probeCalls,
    sharedChatVision: counts.sharedChatVision,
    chatVerified: byPurpose.chat.verified,
    visionVerified: byPurpose.vision.verified,
    embeddingVerified: byPurpose.embedding.verified,
    rerankVerified: byPurpose.rerank.verified,
  };
}

function chatMessageContent(body: Record<string, unknown> | undefined): string {
  const choices = body?.choices;
  const first = Array.isArray(choices) ? asRecord(choices[0]) : undefined;
  const message = asRecord(first?.message);
  return typeof message?.content === 'string' ? message.content.trim() : '';
}

async function readJson(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return undefined;
  }
}
