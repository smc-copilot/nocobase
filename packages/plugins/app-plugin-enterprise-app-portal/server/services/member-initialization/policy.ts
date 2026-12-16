export interface TokenPolicy {
  readonly group: string;
  readonly unlimited: boolean;
  /** Quota units sent when `amountCny` is absent. */
  readonly quota: number;
  /**
   * Initial balance in the gateway's display currency.
   * NEW-API shows this as CNY when `quota_display_type` is `CNY`.
   */
  readonly amountCny?: number | null;
  /** Positive day count, or `-1` when the token never expires. */
  readonly ttlDays: number;
  readonly allowedModels: readonly string[];
}

export interface QuotaDisplayRates {
  readonly quotaPerUnit: number;
  readonly displayType: string;
  readonly usdExchangeRate: number;
  readonly customCurrencyExchangeRate: number;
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
  if (
    !Number.isInteger(policy.ttlDays) ||
    (policy.ttlDays !== -1 && policy.ttlDays <= 0)
  ) {
    return 'ISSUE_POLICY_BLOCKED';
  }
  const amount = policy.amountCny;
  if (amount != null) {
    if (policy.unlimited || !Number.isFinite(amount) || amount <= 0) {
      return 'ISSUE_POLICY_BLOCKED';
    }
  } else {
    const unlimitedOk = policy.unlimited === true && policy.quota === 0;
    const limitedOk = policy.unlimited === false && policy.quota > 0;
    if (!unlimitedOk && !limitedOk) return 'ISSUE_POLICY_BLOCKED';
  }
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

/**
 * Convert a display-currency amount into NEW-API `remain_quota`.
 * CNY and custom displays are converted back to USD before applying
 * `quota_per_unit`, matching the gateway's own token form.
 */
export function remainQuotaFromDisplayAmount(
  amount: number,
  rates: QuotaDisplayRates,
): number | null {
  if (!Number.isFinite(amount) || amount <= 0) return null;
  if (!Number.isFinite(rates.quotaPerUnit) || rates.quotaPerUnit <= 0) {
    return null;
  }
  let usdAmount = amount;
  if (rates.displayType === 'CNY') {
    if (!Number.isFinite(rates.usdExchangeRate) || rates.usdExchangeRate <= 0) {
      return null;
    }
    usdAmount = amount / rates.usdExchangeRate;
  } else if (rates.displayType === 'CUSTOM') {
    const factor = rates.usdExchangeRate * rates.customCurrencyExchangeRate;
    if (!Number.isFinite(factor) || factor <= 0) return null;
    usdAmount = amount / factor;
  } else if (rates.displayType !== 'USD') {
    return null;
  }
  const quota = Math.round(usdAmount * rates.quotaPerUnit);
  if (!Number.isSafeInteger(quota) || quota <= 0) return null;
  return quota;
}

export function tokenPolicyFromEnv(
  env: Readonly<Record<string, string | undefined>>,
  models: ModelNames | null,
): TokenPolicy | null {
  const group = env.NEW_API_TOKEN_GROUP?.trim() ?? '';
  const amount = Number(env.NEW_API_MODEL_AMOUNT ?? '');
  if (!group || !models) return null;
  if (!Number.isFinite(amount) || amount <= 0) return null;
  const cents = Math.round(amount * 100);
  if (cents <= 0 || Math.abs(amount * 100 - cents) > 1e-6) return null;
  return {
    group,
    unlimited: false,
    quota: 0,
    amountCny: cents / 100,
    ttlDays: -1,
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
