export interface StepView {
  readonly stepKey: string;
  readonly action: 'CREATE' | 'REUSE' | 'UPDATE' | 'SKIP' | 'BLOCK';
  readonly state: string;
  readonly attempt: number;
  readonly errorCode?: string;
  readonly retryable: boolean;
  readonly nextAction: string;
}

const BUSINESS = new Set([
  'OCTOP',
  'KEY',
  'CATALOG',
  'WK_USER',
  'WK_SPACE',
  'WK_KEY',
  'MODEL_CHAT',
  'MODEL_VISION',
  'MODEL_EMBEDDING',
  'MODEL_RERANK',
  'DEFAULTS',
]);

/** First matching rule in PRD 8.3. Skipped steps are outside the denominator. */
export function aggregateStatus(steps: readonly StepView[]): string {
  const counted = steps.filter(
    (step) => BUSINESS.has(step.stepKey) && step.state !== 'SKIPPED',
  );
  if (counted.some((step) => step.state === 'UNKNOWN')) return 'UNKNOWN';
  if (
    counted.length > 0 &&
    counted.every((step) => step.state === 'VERIFIED')
  ) {
    return 'SUCCEEDED';
  }
  const progressed = counted.some(
    (step) => step.state === 'VERIFIED' || step.state === 'APPLIED',
  );
  const unfinished = counted.some(
    (step) => step.state !== 'VERIFIED' && step.state !== 'APPLIED',
  );
  if (progressed && unfinished) return 'PARTIAL';
  if (counted.some((step) => step.state === 'FAILED')) return 'FAILED';
  return 'BLOCKED';
}
