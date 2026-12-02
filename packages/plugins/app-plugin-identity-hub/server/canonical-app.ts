/**
 * Frozen Identity Hub product identifiers (PRD NB-IAM-PRD-001 §15.1).
 * Old names are migration inputs and history-query aliases only.
 */
export const IDENTITY_HUB_APP_ID = 'identity-hub';
export const IDENTITY_HUB_PACKAGE_NAME = '@superice/app-identity-hub';
export const IDENTITY_HUB_SOURCE_PATH = 'packages/apps/app-identity-hub';
export const IDENTITY_HUB_DISPLAY_NAME = 'Identity Hub';
export const IDENTITY_HUB_DEPLOYMENT_PROFILE = 'identity-hub';
export const IDENTITY_HUB_DATABASE = 'nocobase_identity';

export const LEGACY_IDENTITY_HUB_APP_ID = 'identity-center';
export const LEGACY_IDENTITY_HUB_PACKAGE_NAME = '@superice/app-identity-center';
export const LEGACY_IDENTITY_HUB_SOURCE_PATH =
  'packages/apps/app-identity-center';
export const LEGACY_IDENTITY_HUB_DISPLAY_NAME = 'Identity Center';
export const LEGACY_IDENTITY_HUB_DEPLOYMENT_PROFILE = 'identity-center';

export interface CanonicalAppAlias {
  readonly aliasAppId: string;
  readonly canonicalAppId: string;
  readonly aliasPackageName: string;
  readonly canonicalPackageName: string;
  readonly aliasSourcePath: string;
  readonly canonicalSourcePath: string;
}

export const CANONICAL_APP_ALIASES: readonly CanonicalAppAlias[] = [
  {
    aliasAppId: LEGACY_IDENTITY_HUB_APP_ID,
    canonicalAppId: IDENTITY_HUB_APP_ID,
    aliasPackageName: LEGACY_IDENTITY_HUB_PACKAGE_NAME,
    canonicalPackageName: IDENTITY_HUB_PACKAGE_NAME,
    aliasSourcePath: LEGACY_IDENTITY_HUB_SOURCE_PATH,
    canonicalSourcePath: IDENTITY_HUB_SOURCE_PATH,
  },
];

export function canonicalAppIdOf(appId: string): string {
  const alias = CANONICAL_APP_ALIASES.find((item) => item.aliasAppId === appId);
  return alias?.canonicalAppId ?? appId;
}

export function isLegacyAppId(appId: string): boolean {
  return CANONICAL_APP_ALIASES.some((item) => item.aliasAppId === appId);
}

export function aliasForCanonical(
  appId: string,
): CanonicalAppAlias | undefined {
  return CANONICAL_APP_ALIASES.find((item) => item.canonicalAppId === appId);
}
