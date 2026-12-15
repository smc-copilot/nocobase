export interface TokenPolicy {
  readonly group: string;
  readonly unlimited: boolean;
  readonly quota: number;
  readonly ttlDays: number;
  readonly allowedModels: readonly string[];
}

export interface KeyPolicy {
  readonly coverage: string;
  readonly knowledgeBaseIds: readonly string[];
  readonly ttlDays: number;
}

export interface ModelNames {
  readonly chat: string;
  readonly vision: string;
  readonly embedding: string;
  readonly rerank: string;
}

export type PolicyBlock =
  'ISSUE_POLICY_BLOCKED' | 'GROUP_MISSING' | 'KEY_SCOPE_REQUIRED';

export function tokenPolicyBlock(
  policy: TokenPolicy | null,
  issuerGroups: readonly string[],
  requiredModels: readonly string[],
): PolicyBlock | null {
  if (!policy) return 'ISSUE_POLICY_BLOCKED';
  const group = policy.group.trim();
  if (!group) return 'ISSUE_POLICY_BLOCKED';
  if (!issuerGroups.includes(group)) return 'GROUP_MISSING';
  if (!Number.isInteger(policy.ttlDays) || policy.ttlDays <= 0) {
    return 'ISSUE_POLICY_BLOCKED';
  }
  const unlimitedOk = policy.unlimited === true && policy.quota === 0;
  const limitedOk = policy.unlimited === false && policy.quota > 0;
  if (!unlimitedOk && !limitedOk) return 'ISSUE_POLICY_BLOCKED';
  if (policy.allowedModels.length === 0) return 'ISSUE_POLICY_BLOCKED';
  for (const name of requiredModels) {
    if (!policy.allowedModels.includes(name)) return 'ISSUE_POLICY_BLOCKED';
  }
  return null;
}

/** Period-1 space keys are dedicated personal-space retrieve only. */
export function keyPolicyBlock(policy: KeyPolicy | null): PolicyBlock | null {
  if (!policy) return 'KEY_SCOPE_REQUIRED';
  if (policy.coverage !== 'dedicated') return 'KEY_SCOPE_REQUIRED';
  if (policy.knowledgeBaseIds.length !== 0) return 'KEY_SCOPE_REQUIRED';
  if (!Number.isInteger(policy.ttlDays) || policy.ttlDays <= 0) {
    return 'KEY_SCOPE_REQUIRED';
  }
  return null;
}

export function tokenPolicyFromEnv(
  env: Readonly<Record<string, string | undefined>>,
  models: ModelNames | null,
): TokenPolicy | null {
  const group = env.NEW_API_TOKEN_GROUP?.trim() ?? '';
  const ttlDays = Number(env.NEW_API_TOKEN_TTL_DAYS);
  const unlimited = env.NEW_API_TOKEN_UNLIMITED === 'true';
  const quota = Number(env.NEW_API_TOKEN_QUOTA ?? '');
  if (!group || !models) return null;
  if (!Number.isInteger(ttlDays) || ttlDays <= 0) return null;
  if (unlimited) {
    return {
      group,
      unlimited: true,
      quota: 0,
      ttlDays,
      allowedModels: Object.values(models),
    };
  }
  if (!Number.isInteger(quota) || quota <= 0) return null;
  return {
    group,
    unlimited: false,
    quota,
    ttlDays,
    allowedModels: Object.values(models),
  };
}

export function modelNamesOf(
  env: Readonly<Record<string, string | undefined>>,
): ModelNames | null {
  const chat = env.NEW_API_MODEL_CHAT?.trim() ?? '';
  const vision = env.NEW_API_MODEL_VISION?.trim() ?? '';
  const embedding = env.NEW_API_MODEL_EMBEDDING?.trim() ?? '';
  const rerank = env.NEW_API_MODEL_RERANK?.trim() ?? '';
  if (!chat || !vision || !embedding || !rerank) return null;
  return { chat, vision, embedding, rerank };
}
