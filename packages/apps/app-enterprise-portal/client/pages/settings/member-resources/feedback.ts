export interface ResourceRunResult {
  readonly status?: string;
  readonly steps?: readonly {
    readonly stepKey: string;
    readonly state: string;
    readonly errorCode?: string;
  }[];
}

export function onlySpaceKeyPending(run?: ResourceRunResult): boolean {
  const steps = run?.steps;
  if (run?.status !== 'PARTIAL' || !steps) return false;
  const expected = new Set([
    'WK_USER',
    'WK_SPACE',
    'KEY',
    'MODEL_CHAT',
    'MODEL_VISION',
    'MODEL_EMBEDDING',
    'MODEL_RERANK',
    'DEFAULTS',
  ]);
  let pending = false;
  for (const step of steps) {
    if (
      (step.stepKey === 'OCTOP' || step.stepKey === 'CATALOG') &&
      step.state === 'SKIPPED'
    )
      continue;
    if (
      step.stepKey === 'WK_KEY' &&
      step.state === 'BLOCKED' &&
      step.errorCode === 'WAIT_OWNER'
    ) {
      if (pending) return false;
      pending = true;
    } else if (step.state !== 'VERIFIED' || !expected.delete(step.stepKey)) {
      return false;
    }
  }
  return pending && expected.size === 0;
}

export function newApiKeyVerified(run?: ResourceRunResult): boolean {
  return Boolean(
    run?.steps?.some(
      (step) => step.stepKey === 'KEY' && step.state === 'VERIFIED',
    ),
  );
}
