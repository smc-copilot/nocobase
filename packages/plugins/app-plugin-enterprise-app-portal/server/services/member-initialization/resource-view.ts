export const MEMBER_RESOURCE_ROUTES = [
  '/memberResources/users',
  '/memberResources/users/:owner/:name/weknora',
  '/memberResources/users/:owner/:name/weknora/status',
  '/memberResources/users/:owner/:name/newApi',
  '/memberResources/users/:owner/:name/newApi/issue',
  '/memberResources/users/:owner/:name/weknora/ensure',
  '/memberResources/users/:owner/:name/weknora/models',
  '/memberResources/users/:owner/:name/weknora/knowledgeBases',
] as const;

export type ModelSlot = 'chat' | 'vision' | 'embedding' | 'rerank';

export function maskSecret(secret: string): string {
  const value = secret.trim();
  if (value.length < 8) return '••••••••';
  return `${value.slice(0, 3)}••••${value.slice(-4)}`;
}

export function modelSlotOf(type: string): ModelSlot | null {
  const value = type.trim().toLowerCase();
  if (value === 'knowledgeqa' || value === 'chat') return 'chat';
  if (value === 'vllm' || value === 'vision') return 'vision';
  if (value === 'embedding') return 'embedding';
  if (value === 'rerank') return 'rerank';
  return null;
}

type DisplayModel = { id: string; name: string; isDefault?: true };

export function groupModels(
  models: readonly {
    id: string;
    name: string;
    type: string;
    supportsVision?: boolean;
    defaultFor?: readonly string[];
  }[],
): Record<ModelSlot, DisplayModel[]> {
  const grouped: Record<ModelSlot, DisplayModel[]> = {
    chat: [],
    vision: [],
    embedding: [],
    rerank: [],
  };
  for (const model of models) {
    const slot = modelSlotOf(model.type);
    if (!slot) continue;
    // WeKnora marks defaults by purpose. A shared model can be the
    // default for chat only, vision only, both, or neither.
    const add = (purpose: ModelSlot) => {
      const isDefault = model.defaultFor?.some(
        (value) => modelSlotOf(value) === purpose,
      );
      grouped[purpose].push({
        id: model.id,
        name: model.name,
        ...(isDefault ? { isDefault: true as const } : {}),
      });
    };
    add(slot);
    if (slot === 'chat' && model.supportsVision) add('vision');
  }
  return grouped;
}
