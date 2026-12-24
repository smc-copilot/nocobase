const EMPLOYEE_NO = /^[A-Za-z0-9_-][A-Za-z0-9._-]{1,49}$/u;

/** Trim and validate an employee number, keeping the original case. */
export function normalizeGatewayEmployeeNo(
  value: string | null | undefined,
): string | null {
  const normalized = value?.trim() ?? '';
  if (!EMPLOYEE_NO.test(normalized)) return null;
  return normalized;
}

export interface WeKnoraGatewaySummary {
  readonly userState?: string | null;
  readonly businessKeyStored?: boolean;
  readonly modelState?: string | null;
  readonly confirmedDefaults?: number | null;
  readonly libraryReady?: boolean;
  readonly needsReconfigure?: boolean;
  readonly lastAction?: string | null;
  readonly lastResult?: string | null;
  readonly requestId?: string | null;
  readonly confirmedAt?: string | null;
}

export function weknoraGatewayReadyToRead(input: {
  readonly canPreview: boolean;
  readonly resourceFlagsReady: boolean;
  readonly configured: boolean;
  readonly summary: WeKnoraGatewaySummary | undefined;
}): boolean {
  return (
    input.canPreview &&
    input.resourceFlagsReady &&
    input.configured &&
    input.summary?.businessKeyStored === true &&
    input.summary.modelState === 'MODELS_READY'
  );
}

export function weknoraGatewayEntryLabel(
  summary: WeKnoraGatewaySummary | undefined,
  t: (key: string) => string,
): string {
  if (!summary?.userState && !summary?.modelState) {
    return t('settings.memberResourceGatewayOpen');
  }
  if (summary.needsReconfigure) {
    return t('settings.memberResourceGatewayReconfigure');
  }
  if (
    summary.lastResult === 'CONFIRM_PENDING' ||
    summary.lastResult === 'UNKNOWN'
  ) {
    return t('settings.memberResourceGatewayPending');
  }
  if (summary.modelState === 'MODELS_READY' && summary.businessKeyStored) {
    return t('settings.memberResourceGatewayReady');
  }
  if (summary.modelState === 'MODELS_READY' && !summary.businessKeyStored) {
    return t('settings.memberResourceGatewayNeedKey');
  }
  if (summary.businessKeyStored) {
    return t('settings.memberResourceGatewayNeedModels');
  }
  return t('settings.memberResourceGatewayOpen');
}
