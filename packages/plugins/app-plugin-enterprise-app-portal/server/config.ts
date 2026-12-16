export const ERROR_DOMAIN = 'enterpriseAppPortal';
export const SETTINGS_CATALOG = 'enterpriseAppPortal.catalog';
export const SETTINGS_AUDIT = 'enterpriseAppPortal.audit';
export const SETTINGS_CASDOOR = 'enterpriseAppPortal.casdoor';
export const SETTINGS_AGENT_GRANTS = 'enterpriseAppPortal.agentGrants';
export const SETTINGS_WEKNORA = 'enterpriseAppPortal.weknora';
export const PORTAL_SETTINGS_SECTION = 'enterprise-app-portal';

/** Frozen WeKnora management capability names (`enterpriseAppPortal.weknora.*`). */
export const WEKNORA_SETTINGS_ACTIONS = [
  'view',
  'connectionConfig',
  'accounts',
  'spaces',
  'models',
  'agents',
  'sharing',
  'grantExecution',
  'revoke',
  'accountDisable',
  'taskRecovery',
  'audit',
] as const;
export type WeKnoraSettingsAction = (typeof WEKNORA_SETTINGS_ACTIONS)[number];

export const APP_TYPES = ['octop', 'weknora', 'nocobase', 'https'] as const;
export type PortalAppType = (typeof APP_TYPES)[number];

export const AUTO_LAUNCH_MODES = [
  'disabled',
  'if_single',
  'default_if_valid',
] as const;
export type AutoLaunchMode = (typeof AUTO_LAUNCH_MODES)[number];

export const ACCESS_SOURCES = [
  'unconfigured',
  'verifiedClaims',
  'managementApi',
  'contractFixture',
] as const;
export type AccessSource = (typeof ACCESS_SOURCES)[number];

export const CASDOOR_AUTH_MODES = ['query', 'clientCredentials'] as const;
export type CasdoorManagementAuth = (typeof CASDOOR_AUTH_MODES)[number];

export const OCTOP_API_AUTH_MODES = [
  'bearer_env',
  'password_login_env',
] as const;
export type OctopApiAuthMode = (typeof OCTOP_API_AUTH_MODES)[number];

/** Comma-separated Octop management API host allowlist (no secrets). */
export const OCTOP_API_HOST_ALLOWLIST_ENV = 'OCTOP_API_HOST_ALLOWLIST';
/** When true, allowlisted Octop API hosts may use http://. */
export const OCTOP_API_ALLOW_HTTP_ENV = 'OCTOP_API_ALLOW_HTTP';
/** When true, skip private/link-local DNS rejection for allowlisted Octop API hosts. */
export const OCTOP_API_ALLOW_PRIVATE_DNS_ENV = 'OCTOP_API_ALLOW_PRIVATE_DNS';

/** Comma-separated WeKnora management API host allowlist (independent of Octop). */
export const WEKNORA_API_HOST_ALLOWLIST_ENV = 'WEKNORA_API_HOST_ALLOWLIST';
/** When true, allowlisted WeKnora API hosts may use http://. */
export const WEKNORA_API_ALLOW_HTTP_ENV = 'WEKNORA_API_ALLOW_HTTP';
/** When true, skip private/link-local DNS rejection for allowlisted WeKnora API hosts. */
export const WEKNORA_API_ALLOW_PRIVATE_DNS_ENV =
  'WEKNORA_API_ALLOW_PRIVATE_DNS';
/** Remote WeKnora HTTP timeout in milliseconds (clamped 3000–60000). */
export const WEKNORA_REMOTE_TIMEOUT_MS_ENV = 'WEKNORA_REMOTE_TIMEOUT_MS';
/** Max concurrent remote write tasks per instance (clamped 1–3). */
export const WEKNORA_MAX_WRITE_TASKS_ENV =
  'WEKNORA_MAX_WRITE_TASKS_PER_INSTANCE';
/** Comma-separated approved platform API key environment variable names. */
export const WEKNORA_PLATFORM_API_KEY_REFS_ENV =
  'WEKNORA_PLATFORM_API_KEY_REFS';
/** Portal server env that holds the WeKnora platform API key for employee model configuration. */
export const WEKNORA_API_PLATFORM_KEY_ENV = 'WEKNORA_API_PLATFORM_KEY';
/** Former env-only alias. Member-init still maps this stored ref to WEKNORA_API_PLATFORM_KEY. */
export const LEGACY_WEKNORA_PORTAL_MODEL_KEY_ENV = 'WEKNORA_PORTAL_MODEL_KEY';

export const DEFAULT_WEKNORA_REMOTE_TIMEOUT_MS = 15_000;
export const MIN_WEKNORA_REMOTE_TIMEOUT_MS = 3_000;
export const MAX_WEKNORA_REMOTE_TIMEOUT_MS = 60_000;
export const DEFAULT_WEKNORA_MAX_WRITE_TASKS = 3;
export const MAX_WEKNORA_WRITE_TASKS_PER_INSTANCE = 3;
export const WEKNORA_EXPECTED_VERSION = 'v0.9.0';
export const WEKNORA_ACCOUNT_CONTROL_MODES = [
  'observe',
  'managedExclusive',
] as const;
export type WeKnoraAccountControlMode =
  (typeof WEKNORA_ACCOUNT_CONTROL_MODES)[number];

export const AGENT_GRANT_STATUSES = [
  'PREFLIGHTING',
  'SUBMITTING',
  'ACCOUNT_EXISTS',
  'USER_CREATED',
  'BOOTSTRAP_PENDING',
  'COMPLETED',
  'PARTIAL',
  'EXPERT_INSTALL_FAILED',
  'BOOTSTRAP_FAILED',
  'FAILED_NO_MUTATION',
  'OUTCOME_UNKNOWN',
  'ACCOUNT_EXISTS_UNATTRIBUTED',
  'SAFE_TO_RETRY',
  'MANUAL_REVIEW',
  'BLOCKED',
] as const;
export type AgentGrantStatus = (typeof AGENT_GRANT_STATUSES)[number];

export const AGENT_GRANT_OPERATION_MODES = [
  'CREATE_USER_AND_INSTALL',
  'INSTALL_ONLY',
] as const;
export type AgentGrantOperationMode =
  (typeof AGENT_GRANT_OPERATION_MODES)[number];

export const AGENT_GRANT_EXPERT_ITEM_STATUSES = [
  'PENDING',
  'SUBMITTING',
  'COMPLETED',
  'BOOTSTRAP_PENDING',
  'FAILED',
  'OUTCOME_UNKNOWN',
  'ALREADY_INSTALLED',
] as const;
export type AgentGrantExpertItemStatus =
  (typeof AGENT_GRANT_EXPERT_ITEM_STATUSES)[number];

/**
 * Statuses that always release the per-employee create lock.
 * `BOOTSTRAP_PENDING` also drops the lock: waiting on Octop is not a write.
 */
export const AGENT_GRANT_TERMINAL_STATUSES = [
  'ACCOUNT_EXISTS',
  'COMPLETED',
  'PARTIAL',
  'EXPERT_INSTALL_FAILED',
  'BOOTSTRAP_FAILED',
  'FAILED_NO_MUTATION',
  'ACCOUNT_EXISTS_UNATTRIBUTED',
  'SAFE_TO_RETRY',
  'MANUAL_REVIEW',
  'BLOCKED',
] as const;

/** Casdoor Permission.name prefix. The remainder is the Casdoor application name. */
export const DEFAULT_CASDOOR_PERMISSION_PREFIX = 'nocobase-portal-app-';

export const CASDOOR_ENDPOINT_ENV = 'CASDOOR_ENDPOINT';
export const CASDOOR_CLIENT_ID_ENV = 'CASDOOR_CLIENT_ID';
export const CASDOOR_CLIENT_SECRET_ENV = 'CASDOOR_CLIENT_SECRET';
export const CASDOOR_ORGANIZATION_ENV = 'CASDOOR_ORGANIZATION';
export const CASDOOR_APPLICATION_OWNER_ENV = 'CASDOOR_APPLICATION_OWNER';
export const CASDOOR_PERMISSION_OWNER_ENV = 'CASDOOR_PERMISSION_OWNER';
export const DEFAULT_CASDOOR_APPLICATION_OWNER = 'admin';

const PERMISSION_PREFIX_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]*-$/u;

export interface ContractFixtureGrant {
  readonly userId?: string;
  readonly username?: string;
  readonly appCodes: readonly string[];
}

export interface CasdoorManagementConfig {
  /** Casdoor origin, for example `http://casdoor.internal:8000`. No `/api` suffix. */
  readonly endpoint?: string;
  /** Env var for the origin when `endpoint` is unset. Default `CASDOOR_ENDPOINT`. */
  readonly endpointEnv?: string;
  /**
   * Env var holding the management client id. Default `CASDOOR_CLIENT_ID`.
   * The id itself is not stored here.
   */
  readonly clientIdEnv?: string;
  /** Env var holding the management client secret. Default `CASDOOR_CLIENT_SECRET`. */
  readonly clientSecretEnv?: string;
  /**
   * Optional client id copied by the application env mapping. The named env var wins.
   * Do not commit a real value.
   */
  readonly clientId?: string;
  /** Optional client secret copied by the application env mapping. The named env var wins. */
  readonly clientSecret?: string;
  /** Casdoor organization that owns users and, by default, permissions. */
  readonly organization?: string;
  readonly organizationEnv?: string;
  /** Owner of Casdoor application records. Default `admin`. */
  readonly applicationOwner?: string;
  readonly applicationOwnerEnv?: string;
  /** Owner of portal Permission records. Default: the organization. */
  readonly permissionOwner?: string;
  readonly permissionOwnerEnv?: string;
  /**
   * `query` sends clientId and clientSecret on each request.
   * `clientCredentials` exchanges them for a bearer token.
   */
  readonly auth?: CasdoorManagementAuth;
  /** Must end with `-`. Default `nocobase-portal-app-`. */
  readonly permissionNamePrefix?: string;
}

export interface EnterpriseAppPortalAccessConfig {
  /**
   * How Casdoor application access is read. Default `unconfigured` fails closed.
   * `contractFixture` is isolation-only and must never be used against a real IdP.
   */
  readonly source?: AccessSource;
  /** Cache of authorized app keys, capped at 60 seconds. */
  readonly cacheTtlMs?: number;
  /** Dotted claim path used when `source` is `verifiedClaims`. */
  readonly claimPath?: string;
  /** Map a claim value (group/role/application key) to a catalog `appCode`. */
  readonly groupToApp?: Readonly<Record<string, string>>;
  readonly managementApi?: CasdoorManagementConfig;
  readonly fixtureGrants?: readonly ContractFixtureGrant[];
}

/** Trusted Octop Router Ticket routing (PRD Portal Routing). Default off. */
export interface EnterpriseAppPortalRoutingConfig {
  readonly enabled?: boolean;
  /** Absolute Router form action, e.g. `https://ai.superice.com:8090/api/entry`. */
  readonly publicRouterEntryUrl?: string;
  /** Portal path after Casdoor login for unified entry. */
  readonly loginEntryPath?: string;
  readonly issuer?: string;
  readonly audience?: string;
  /** Ticket lifetime in seconds (clamped 15–60). Default 30. */
  readonly ticketTtlSeconds?: number;
  /** Env var holding the Ed25519 PKCS8 private key (PEM or base64). */
  readonly signingKeyEnv?: string;
  readonly signingKeyId?: string;
  /** Env var holding the Router→Portal redeem Bearer token. */
  readonly redeemServiceCredentialEnv?: string;
  /** When true, refuse username-based Casdoor subject fallback. Default true. */
  readonly requireBinding?: boolean;
  /** When true, redeem re-runs Casdoor enforce without cache. Default true. */
  readonly recheckEnforceOnRedeem?: boolean;
  /** Casdoor issuer used to look up `externalIdentities` rows. */
  readonly identityIssuer?: string;
  readonly identityIssuerEnv?: string;
}

export interface EnterpriseAppPortalConfig {
  /**
   * Hostnames the deployment already trusts for launch and health. Saving an
   * application URL never adds to this list.
   */
  readonly launchHostAllowlist?: readonly string[];
  /**
   * When true, allowlisted hosts may use `http://` launch URLs (intranet).
   * Default remains HTTPS-only.
   */
  readonly launchAllowHttp?: boolean;
  /**
   * When true, skip private/link-local DNS rejection for allowlisted hosts.
   * Use only on trusted intranet deployments.
   */
  readonly launchAllowPrivateDns?: boolean;
  /**
   * Hosts the deployment trusts for server-side Octop management API calls.
   * Independent of `launchHostAllowlist`. Empty denies every API URL.
   */
  readonly octopApiHostAllowlist?: readonly string[];
  /** When true, allowlisted Octop API hosts may use `http://`. */
  readonly octopApiAllowHttp?: boolean;
  /**
   * When true, skip private/link-local DNS rejection for allowlisted Octop API hosts.
   */
  readonly octopApiAllowPrivateDns?: boolean;
  readonly health?: {
    readonly timeoutMs?: number;
    readonly concurrency?: number;
    readonly cacheTtlMs?: number;
  };
  readonly access?: EnterpriseAppPortalAccessConfig;
  readonly routing?: EnterpriseAppPortalRoutingConfig;
  /**
   * Identity Hub Membership admission for internal NocoBase apps.
   * External HTTPS/Octop/Weknora apps keep their own Casdoor rules.
   */
  readonly identityHub?: HubAdmissionConfig;
  /** Independent WeKnora resource-management runtime. Default: writes off. */
  readonly weknora?: WeKnoraRuntimeConfig;
  /**
   * Employee resource initialization. Disabled until a deployment sets
   * `enabled` and a per-application binding. Token and space-key policies
   * have no silent defaults.
   */
  readonly memberInitialization?: MemberInitializationConfig;
}

export interface MemberInitializationBinding {
  readonly gatewayId: string;
  readonly weknoraInstanceId: string;
  readonly revision: string;
}

export interface MemberInitializationConfig {
  readonly enabled?: boolean;
  readonly bindings?: Readonly<
    Record<string, MemberInitializationBinding | undefined>
  >;
  readonly tokenPolicy?: {
    readonly group: string;
    readonly unlimited: boolean;
    readonly quota: number;
    readonly ttlDays: number;
    readonly allowedModels: readonly string[];
  } | null;
  readonly keyPolicy?: {
    readonly coverage: string;
    readonly knowledgeBaseIds: readonly string[];
    readonly ttlDays: number;
  } | null;
  readonly allowModelProbe?: boolean;
  readonly revision?: string;
  /** Groups currently visible on the NEW-API issuer account. */
  readonly issuerGroups?: readonly string[];
}

export interface HubAdmissionConfig {
  readonly identityHubUrl?: string;
  readonly admissionKey?: string;
  /** Environment variable holding the portal admission key. */
  readonly admissionKeyRef?: string;
}

export interface WeKnoraSystemAdminCredentialRef {
  /** Stable name shown in the connection-config dropdown. Not a secret. */
  readonly name: string;
  readonly emailEnv: string;
  readonly passwordEnv: string;
}

export interface WeKnoraTenantOperatorCredentialRef {
  readonly name: string;
  readonly emailEnv?: string;
  readonly passwordEnv?: string;
  readonly tokenEnv?: string;
  /** Optional native space ids this operator may be used for. */
  readonly spaceIds?: readonly string[];
}

export interface WeKnoraSourceTenantKeyRef {
  readonly name: string;
  readonly apiKeyEnv: string;
  /** Must bind a single source space. */
  readonly spaceId: string;
}

/**
 * Independent WeKnora management runtime. Never reuse or loosen Octop URL
 * validation. Credential refs are declared here; the UI must not offer an
 * unrestricted environment-variable dropdown.
 */
export interface WeKnoraRuntimeConfig {
  /**
   * Hosts trusted for server-side WeKnora management API calls.
   * Independent of launch and Octop allowlists. Empty denies every API URL.
   */
  readonly apiHostAllowlist?: readonly string[];
  /** When true, allowlisted WeKnora API hosts may use `http://`. Default HTTPS. */
  readonly apiAllowHttp?: boolean;
  /**
   * When true, skip private/link-local DNS rejection for allowlisted WeKnora
   * API hosts. Default false.
   */
  readonly apiAllowPrivateDns?: boolean;
  /** Remote HTTP timeout in milliseconds. Default 15000, clamped 3000–60000. */
  readonly remoteTimeoutMs?: number;
  /** Concurrent remote write tasks per instance. Default 3, max 3. */
  readonly maxWriteTasksPerInstance?: number;
  /** Approved platform API key environment variable names. */
  readonly platformApiKeyRefs?: readonly string[];
  readonly systemAdminCredentialRefs?: readonly WeKnoraSystemAdminCredentialRef[];
  readonly tenantOperatorCredentialRefs?: readonly WeKnoraTenantOperatorCredentialRef[];
  readonly sourceTenantKeyRefs?: readonly WeKnoraSourceTenantKeyRef[];
}

export const PORTAL_ROUTE_SIGNING_KEY_ENV = 'PORTAL_ROUTE_ED25519_PRIVATE_KEY';
export const PORTAL_ROUTE_REDEEM_TOKEN_ENV =
  'PORTAL_ROUTE_REDEEM_SERVICE_TOKEN';
export const CASDOOR_ISSUER_ENV = 'CASDOOR_ISSUER';
export const IDENTITY_HUB_URL_ENV = 'IDENTITY_HUB_URL';
export const IDENTITY_HUB_PORTAL_ADMISSION_KEY_ENV =
  'IDENTITY_HUB_PORTAL_ADMISSION_KEY';
export const DEFAULT_ROUTE_ISSUER = 'nocobase-enterprise-portal';
export const DEFAULT_ROUTE_AUDIENCE = 'octop-router';
export const DEFAULT_ROUTE_ENTRY_PATH = '/main/route-entry';
export const DEFAULT_ROUTE_TICKET_TTL_SECONDS = 30;
export const MIN_ROUTE_TICKET_TTL_SECONDS = 15;
export const MAX_ROUTE_TICKET_TTL_SECONDS = 60;

export interface ResolvedCasdoorManagement {
  readonly endpoint: string;
  readonly clientId: string;
  readonly clientSecret: string;
  readonly organization: string;
  readonly applicationOwner: string;
  readonly permissionOwner: string;
  readonly auth: CasdoorManagementAuth;
  readonly permissionNamePrefix: string;
}

export const MAX_ACCESS_CACHE_TTL_MS = 60_000;
export const DEFAULT_HEALTH_TIMEOUT_MS = 3_000;
export const DEFAULT_HEALTH_CONCURRENCY = 3;
export const DEFAULT_HEALTH_CACHE_TTL_MS = 30_000;

function trimmed(value: string | undefined): string | undefined {
  const text = value?.trim();
  return text ? text : undefined;
}

function envValue(
  env: Readonly<Record<string, string | undefined>>,
  name: string | undefined,
): string | undefined {
  if (!name) return undefined;
  return trimmed(env[name]);
}

function httpEndpoint(value: string | undefined): string | undefined {
  const text = trimmed(value);
  if (!text) return undefined;
  try {
    const url = new URL(text);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return undefined;
    url.search = '';
    url.hash = '';
    url.username = '';
    url.password = '';
    return url.toString().replace(/\/$/u, '');
  } catch {
    return undefined;
  }
}

/**
 * Resolves the management client settings. Returns undefined when the endpoint,
 * organization, or either credential is missing, or when the prefix or auth mode
 * is not usable. Callers fail closed on undefined.
 */
export function resolveCasdoorManagement(
  access: EnterpriseAppPortalAccessConfig | undefined,
  env: Readonly<Record<string, string | undefined>>,
): ResolvedCasdoorManagement | undefined {
  const api = access?.managementApi;
  const endpoint = httpEndpoint(
    api?.endpoint ?? envValue(env, api?.endpointEnv ?? CASDOOR_ENDPOINT_ENV),
  );
  const clientId =
    envValue(env, api?.clientIdEnv ?? CASDOOR_CLIENT_ID_ENV) ??
    trimmed(api?.clientId);
  const clientSecret =
    envValue(env, api?.clientSecretEnv ?? CASDOOR_CLIENT_SECRET_ENV) ??
    trimmed(api?.clientSecret);
  const organization =
    trimmed(api?.organization) ??
    envValue(env, api?.organizationEnv ?? CASDOOR_ORGANIZATION_ENV);
  if (!endpoint || !clientId || !clientSecret || !organization)
    return undefined;
  if (organization.includes('/')) return undefined;
  const auth = api?.auth ?? 'query';
  if (!CASDOOR_AUTH_MODES.includes(auth)) return undefined;
  const prefix = api?.permissionNamePrefix ?? DEFAULT_CASDOOR_PERMISSION_PREFIX;
  if (!PERMISSION_PREFIX_PATTERN.test(prefix) || prefix.length > 40) {
    return undefined;
  }
  const applicationOwner =
    trimmed(api?.applicationOwner) ??
    envValue(env, api?.applicationOwnerEnv ?? CASDOOR_APPLICATION_OWNER_ENV) ??
    DEFAULT_CASDOOR_APPLICATION_OWNER;
  const permissionOwner =
    trimmed(api?.permissionOwner) ??
    envValue(env, api?.permissionOwnerEnv ?? CASDOOR_PERMISSION_OWNER_ENV) ??
    organization;
  if (applicationOwner.includes('/') || permissionOwner.includes('/')) {
    return undefined;
  }
  return {
    endpoint,
    clientId,
    clientSecret,
    organization,
    applicationOwner,
    permissionOwner,
    auth,
    permissionNamePrefix: prefix,
  };
}
