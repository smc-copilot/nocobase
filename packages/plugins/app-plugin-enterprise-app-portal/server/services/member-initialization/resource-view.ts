export const MEMBER_RESOURCE_ROUTES = [
  '/memberResources/users',
  '/memberResources/users/:owner/:name/weknora',
  '/memberResources/users/:owner/:name/weknora/status',
  '/memberResources/users/:owner/:name/newApi',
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

export function groupModels(
  models: readonly { id: string; name: string; type: string }[],
): Record<ModelSlot, { id: string; name: string }[]> {
  const grouped: Record<ModelSlot, { id: string; name: string }[]> = {
    chat: [],
    vision: [],
    embedding: [],
    rerank: [],
  };
  for (const model of models) {
    const slot = modelSlotOf(model.type);
    if (!slot) continue;
    grouped[slot].push({ id: model.id, name: model.name });
  }
  return grouped;
}
