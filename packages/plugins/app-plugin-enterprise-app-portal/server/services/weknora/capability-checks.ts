import type {
  WeKnoraManagementClient,
  WeKnoraHttpResult,
} from './http-client.js';
import type { WeKnoraPrincipalKind } from './credentials.js';
import {
  NATIVE_REASON,
  WEKNORA_CAPABILITY_SCHEMA_VERSION,
  compareExpectedVersion,
  normalizeWeKnoraVersion,
  parseAdminUsers,
  parseAgentList,
  parseModelList,
  parseOrganizationList,
  parseSystemInfo,
  parseTenantsAll,
  type NativeContractResult,
} from './native-contracts.js';
import { probeTenantInScope } from './probe-tenant.js';
import { redactUnknown } from './redact.js';

export const WEKNORA_CAPABILITY_CATEGORIES = [
  'network',
  'version',
  'platformCredential',
  'userManagement',
  'spaceOperations',
  'rbacEnforcement',
  'modelsAgents',
  'sharing',
] as const;

export type WeKnoraCapabilityCategory =
  (typeof WEKNORA_CAPABILITY_CATEGORIES)[number];

export type WeKnoraCheckVerdict =
  | 'passed'
  | 'failed'
  | 'unknown'
  | 'notConfigured'
  | 'pendingExecutionVerification'
  | 'unavailable';

export interface WeKnoraCapabilitySubItem {
  readonly id: 'models' | 'agents' | 'organizations';
  readonly verdict: WeKnoraCheckVerdict;
  readonly reasonCode: string;
  readonly summary: string;
  readonly readAccess: WeKnoraCheckVerdict;
  readonly writeAccess: WeKnoraCheckVerdict;
}

export interface WeKnoraCapabilityCheckItem {
  readonly category: WeKnoraCapabilityCategory;
  readonly verdict: WeKnoraCheckVerdict;
  readonly reasonCode: string;
  readonly summary: string;
  readonly observedVersion?: string | null;
  readonly normalizedVersion?: string | null;
  readonly readAccess?: WeKnoraCheckVerdict;
  readonly writeAccess?: WeKnoraCheckVerdict;
  readonly rbacEnforced?: boolean | null;
  readonly principalKind?: WeKnoraPrincipalKind | 'anonymous' | null;
  readonly credentialRef?: string | null;
  readonly probeTenantId?: string | null;
  readonly subItems?: readonly WeKnoraCapabilitySubItem[];
}

export interface WeKnoraCapabilityReport {
  readonly checkId: string;
  readonly schemaVersion: number;
  readonly instanceId: string;
  readonly appCode: string;
  readonly configRevision: number;
  readonly checkedAt: string;
  readonly startedAt: string;
  readonly finishedAt: string;
  readonly expectedVersion: string;
  readonly probeTenantId: string | null;
  readonly identityFingerprint: string;
  readonly targetFingerprint: string;
  readonly policyFingerprint: string;
  readonly checks: readonly WeKnoraCapabilityCheckItem[];
  readonly evidence: Readonly<Record<string, unknown>>;
  readonly unknownTreatedAsNotPassed: true;
}

export interface CapabilityCheckClients {
  readonly anonymous: WeKnoraManagementClient;
  readonly platformKey?: WeKnoraManagementClient;
  readonly systemAdmin?: WeKnoraManagementClient;
  readonly tenantOperator?: WeKnoraManagementClient;
}

export interface PrincipalAvailability {
  readonly configured: boolean;
  readonly available: boolean;
  readonly reasonCode?: string;
  readonly summary?: string;
  readonly credentialRef?: string | null;
}

export interface CapabilityCheckContext {
  readonly checkId: string;
  readonly instanceId: string;
  readonly appCode: string;
  readonly configRevision: number;
  readonly expectedVersion: string;
  readonly probeTenantId: string | null;
  readonly identityFingerprint: string;
  readonly targetFingerprint: string;
  readonly policyFingerprint: string;
  readonly operatorSpaceIds: readonly string[];
  readonly allowCredentialedRequests: boolean;
  readonly platform: PrincipalAvailability;
  readonly systemAdmin: PrincipalAvailability;
  readonly tenantOperator: PrincipalAvailability;
  readonly clients: CapabilityCheckClients;
}

/**
 * Per-category capability checks. Never collapse into a single healthy flag.
 * Connection tests must not create or modify business resources.
 * Unknown RBAC is not treated as isolation already in effect.
 */
export async function runCapabilityChecks(
  context: CapabilityCheckContext,
): Promise<WeKnoraCapabilityReport> {
  const startedAt = new Date().toISOString();
  const network = await checkNetwork(context.clients.anonymous);
  const platform = await checkPlatformCredential(context);
  const users = await checkUserManagement(context);
  const version = await checkVersion(context);
  const spaces = await checkSpaceOperations(context);
  const rbac = await checkRbac(context);
  const modelsAgents = await checkModelsAgents(context);
  const sharing = await checkSharing(context);
  const checks = [
    network,
    version,
    platform,
    users,
    spaces,
    rbac,
    modelsAgents,
    sharing,
  ];
  const finishedAt = new Date().toISOString();
  return {
    checkId: context.checkId,
    schemaVersion: WEKNORA_CAPABILITY_SCHEMA_VERSION,
    instanceId: context.instanceId,
    appCode: context.appCode,
    configRevision: context.configRevision,
    checkedAt: finishedAt,
    startedAt,
    finishedAt,
    expectedVersion: context.expectedVersion,
    probeTenantId: context.probeTenantId,
    identityFingerprint: context.identityFingerprint,
    targetFingerprint: context.targetFingerprint,
    policyFingerprint: context.policyFingerprint,
    unknownTreatedAsNotPassed: true,
    checks,
    evidence: redactUnknown({
      schemaVersion: WEKNORA_CAPABILITY_SCHEMA_VERSION,
      categories: Object.fromEntries(
        checks.map((check) => [
          check.category,
          {
            verdict: check.verdict,
            reasonCode: check.reasonCode,
            readAccess: check.readAccess ?? null,
            writeAccess: check.writeAccess ?? null,
            rbacEnforced: check.rbacEnforced ?? null,
            observedVersion: check.observedVersion ?? null,
            normalizedVersion: check.normalizedVersion ?? null,
            principalKind: check.principalKind ?? null,
            credentialRef: check.credentialRef ?? null,
            probeTenantId: check.probeTenantId ?? null,
            subItems: check.subItems ?? null,
          },
        ]),
      ),
    }) as Record<string, unknown>,
  };
}

async function checkNetwork(
  client: WeKnoraManagementClient,
): Promise<WeKnoraCapabilityCheckItem> {
  try {
    const result = await client.get('/');
    if (result.status >= 300 && result.status < 400) {
      return item(
        'network',
        'failed',
        NATIVE_REASON.OUTBOUND_BLOCKED,
        'The management URL redirected. Redirects are rejected.',
        { principalKind: 'anonymous' },
      );
    }
    return item(
      'network',
      'passed',
      NATIVE_REASON.NETWORK_REACHABLE,
      'The allowlisted WeKnora management address responded. Network reachability does not prove application identity.',
      { principalKind: 'anonymous' },
    );
  } catch (error) {
    const reason = errorReason(error);
    if (reason === 'WEKNORA_API_URL_NOT_ALLOWED') {
      return item(
        'network',
        'failed',
        NATIVE_REASON.OUTBOUND_BLOCKED,
        'The management URL is forbidden or redirected.',
        { principalKind: 'anonymous' },
      );
    }
    return item(
      'network',
      'unavailable',
      NATIVE_REASON.REMOTE_UNAVAILABLE,
      'The WeKnora management address could not be reached.',
      { principalKind: 'anonymous' },
    );
  }
}

async function checkVersion(
  context: CapabilityCheckContext,
): Promise<WeKnoraCapabilityCheckItem> {
  const session = await authorizedSession(context);
  if (!session) {
    return {
      category: 'version',
      verdict: 'unknown',
      reasonCode: NATIVE_REASON.VERSION_UNKNOWN,
      summary:
        'No authorized user session could read /system/info. The version is unknown, not a pass, and is not inferred from health checks.',
      observedVersion: null,
      normalizedVersion: null,
      principalKind: null,
      credentialRef: null,
    };
  }
  try {
    const result = await session.client.get('/system/info');
    const parsed = parseSystemInfo(result);
    if (!parsed.ok) {
      return {
        category: 'version',
        verdict: verdictFromContract(parsed),
        reasonCode: parsed.reasonCode,
        summary: parsed.summary,
        observedVersion: null,
        normalizedVersion: null,
        principalKind: session.kind,
        credentialRef: session.ref,
      };
    }
    const observed = parsed.value.version;
    const comparison = compareExpectedVersion(
      observed,
      context.expectedVersion,
    );
    if (comparison === 'passed') {
      return {
        category: 'version',
        verdict: 'passed',
        reasonCode: NATIVE_REASON.READ_VERIFIED,
        summary: `Observed version ${observed} matches ${context.expectedVersion}.`,
        observedVersion: observed,
        normalizedVersion: normalizeWeKnoraVersion(observed ?? '') ?? null,
        principalKind: session.kind,
        credentialRef: session.ref,
      };
    }
    if (comparison === 'failed') {
      return {
        category: 'version',
        verdict: 'failed',
        reasonCode: NATIVE_REASON.VERSION_MISMATCH,
        summary: `Observed version ${observed} does not match expected ${context.expectedVersion}.`,
        observedVersion: observed,
        normalizedVersion: normalizeWeKnoraVersion(observed ?? '') ?? null,
        principalKind: session.kind,
        credentialRef: session.ref,
      };
    }
    return {
      category: 'version',
      verdict: 'unknown',
      reasonCode: NATIVE_REASON.VERSION_UNKNOWN,
      summary:
        'The observed version is missing or is a placeholder such as dev/unknown. Unknown is not a pass.',
      observedVersion: observed ?? null,
      normalizedVersion: null,
      principalKind: session.kind,
      credentialRef: session.ref,
    };
  } catch (error) {
    return fromError('version', error, session.kind, session.ref);
  }
}

async function checkPlatformCredential(
  context: CapabilityCheckContext,
): Promise<WeKnoraCapabilityCheckItem> {
  const blocked = credentialBlock(
    'platformCredential',
    context.platform,
    context,
  );
  if (blocked) return blocked;
  const client = context.clients.platformKey;
  if (!client) {
    return item(
      'platformCredential',
      'unavailable',
      NATIVE_REASON.PRINCIPAL_UNAVAILABLE,
      context.platform.summary ?? 'The platform API key client is unavailable.',
    );
  }
  try {
    const result = await client.get('/tenants/all');
    const parsed = parseTenantsAll(result);
    if (!parsed.ok) {
      return item(
        'platformCredential',
        verdictFromContract(parsed),
        parsed.reasonCode,
        parsed.summary,
        {
          principalKind: 'platformKey',
          credentialRef: context.platform.credentialRef,
          writeAccess: 'pendingExecutionVerification',
        },
      );
    }
    return item(
      'platformCredential',
      'passed',
      NATIVE_REASON.READ_VERIFIED,
      'The platform API key can read the tenant directory. Write rights are not proven by this check.',
      {
        principalKind: 'platformKey',
        credentialRef: context.platform.credentialRef,
        readAccess: 'passed',
        writeAccess: 'pendingExecutionVerification',
      },
    );
  } catch (error) {
    return fromError(
      'platformCredential',
      error,
      'platformKey',
      context.platform.credentialRef,
    );
  }
}

async function checkUserManagement(
  context: CapabilityCheckContext,
): Promise<WeKnoraCapabilityCheckItem> {
  const blocked = credentialBlock(
    'userManagement',
    context.systemAdmin,
    context,
  );
  if (blocked) return blocked;
  const client = context.clients.systemAdmin;
  if (!client) {
    return item(
      'userManagement',
      'unavailable',
      NATIVE_REASON.PRINCIPAL_UNAVAILABLE,
      context.systemAdmin.summary ??
        'The system-admin session client is unavailable.',
    );
  }
  try {
    const loggedIn = await client.loginSystemAdmin();
    if (!loggedIn) {
      return item(
        'userManagement',
        'failed',
        NATIVE_REASON.LOGIN_FAILED,
        'The system-admin session could not be established.',
        {
          principalKind: 'systemAdminSession',
          credentialRef: context.systemAdmin.credentialRef,
        },
      );
    }
    const result = await client.get('/system/admin/users', {
      offset: '0',
      limit: '1',
    });
    const parsed = parseAdminUsers(result);
    if (!parsed.ok) {
      return item(
        'userManagement',
        verdictFromContract(parsed),
        parsed.reasonCode,
        parsed.summary,
        {
          principalKind: 'systemAdminSession',
          credentialRef: context.systemAdmin.credentialRef,
          writeAccess: 'pendingExecutionVerification',
        },
      );
    }
    return item(
      'userManagement',
      'passed',
      NATIVE_REASON.READ_VERIFIED,
      'The system-admin session can read user records. Creating users is not proven by this check.',
      {
        principalKind: 'systemAdminSession',
        credentialRef: context.systemAdmin.credentialRef,
        readAccess: 'passed',
        writeAccess: 'pendingExecutionVerification',
      },
    );
  } catch (error) {
    return fromError(
      'userManagement',
      error,
      'systemAdminSession',
      context.systemAdmin.credentialRef,
    );
  }
}

async function checkSpaceOperations(
  context: CapabilityCheckContext,
): Promise<WeKnoraCapabilityCheckItem> {
  if (context.platform.configured) {
    const check = await checkPlatformCredential(context);
    return {
      ...check,
      category: 'spaceOperations',
      summary:
        check.verdict === 'passed'
          ? 'Spaces can be read from the tenant directory. Creating spaces or changing members is not proven by this check.'
          : check.summary,
    };
  }
  if (context.systemAdmin.configured) {
    if (!context.systemAdmin.available || !context.clients.systemAdmin) {
      return item(
        'spaceOperations',
        'unavailable',
        context.systemAdmin.reasonCode ?? NATIVE_REASON.PRINCIPAL_UNAVAILABLE,
        context.systemAdmin.summary ??
          'The configured principal for space reads is unavailable.',
        { credentialRef: context.systemAdmin.credentialRef },
      );
    }
    try {
      const loggedIn = await context.clients.systemAdmin.loginSystemAdmin();
      if (!loggedIn) {
        return item(
          'spaceOperations',
          'failed',
          NATIVE_REASON.LOGIN_FAILED,
          'The system-admin session could not be established for space reads.',
          {
            principalKind: 'systemAdminSession',
            credentialRef: context.systemAdmin.credentialRef,
          },
        );
      }
      const result = await context.clients.systemAdmin.get('/tenants/all');
      const parsed = parseTenantsAll(result);
      if (!parsed.ok) {
        return item(
          'spaceOperations',
          verdictFromContract(parsed),
          parsed.reasonCode,
          parsed.summary,
          {
            principalKind: 'systemAdminSession',
            credentialRef: context.systemAdmin.credentialRef,
            writeAccess: 'pendingExecutionVerification',
          },
        );
      }
      return item(
        'spaceOperations',
        'passed',
        NATIVE_REASON.READ_VERIFIED,
        'Spaces can be read. Creating spaces or changing members is not proven by this check.',
        {
          principalKind: 'systemAdminSession',
          credentialRef: context.systemAdmin.credentialRef,
          readAccess: 'passed',
          writeAccess: 'pendingExecutionVerification',
        },
      );
    } catch (error) {
      return fromError(
        'spaceOperations',
        error,
        'systemAdminSession',
        context.systemAdmin.credentialRef,
      );
    }
  }
  return item(
    'spaceOperations',
    'notConfigured',
    NATIVE_REASON.CREDENTIAL_NOT_CONFIGURED,
    'No approved credential can read spaces.',
  );
}

async function checkRbac(
  context: CapabilityCheckContext,
): Promise<WeKnoraCapabilityCheckItem> {
  if (!context.allowCredentialedRequests) {
    return {
      category: 'rbacEnforcement',
      verdict: 'unknown',
      reasonCode: NATIVE_REASON.IDENTITY_UNCONFIRMED,
      summary:
        'RBAC enforcement is unknown because credentialed requests are frozen. Unknown is not isolation in effect.',
      rbacEnforced: null,
    };
  }
  const client = context.clients.platformKey ?? context.clients.systemAdmin;
  if (!client) {
    return {
      category: 'rbacEnforcement',
      verdict: 'unknown',
      reasonCode: NATIVE_REASON.RBAC_UNKNOWN,
      summary:
        'RBAC enforcement evidence is missing. Unknown is not treated as isolation already in effect.',
      rbacEnforced: null,
    };
  }
  try {
    const result = await probeRbac(client);
    if (result === false) {
      return {
        category: 'rbacEnforcement',
        verdict: 'failed',
        reasonCode: NATIVE_REASON.RBAC_DISABLED,
        summary:
          'The instance reported RBAC enforcement as disabled. Isolation is not in effect.',
        rbacEnforced: false,
      };
    }
    if (result === true) {
      return {
        category: 'rbacEnforcement',
        verdict: 'pendingExecutionVerification',
        reasonCode: NATIVE_REASON.RBAC_UNVERIFIED,
        summary:
          'The instance declared RBAC enforcement, but a negative ordinary-user case was not executed. Isolation is not marked as already in effect.',
        rbacEnforced: null,
      };
    }
    return {
      category: 'rbacEnforcement',
      verdict: 'unknown',
      reasonCode: NATIVE_REASON.RBAC_UNKNOWN,
      summary:
        'RBAC enforcement evidence is missing. Unknown is not treated as isolation already in effect.',
      rbacEnforced: null,
    };
  } catch {
    return {
      category: 'rbacEnforcement',
      verdict: 'unknown',
      reasonCode: NATIVE_REASON.RBAC_UNKNOWN,
      summary:
        'RBAC enforcement could not be verified. Unknown is not treated as isolation already in effect.',
      rbacEnforced: null,
    };
  }
}

async function checkModelsAgents(
  context: CapabilityCheckContext,
): Promise<WeKnoraCapabilityCheckItem> {
  const space = spaceReadContext(context, 'modelsAgents');
  if ('item' in space) return space.item;
  const { client, kind, ref, probeTenantId } = space;
  try {
    const session = await ensureSpaceSession(space, 'modelsAgents');
    if (session) return session;
    const models = await client.get('/models', undefined, probeTenantId);
    const agents = await client.get('/agents', undefined, probeTenantId);
    const modelParsed = parseModelList(models);
    const agentParsed = parseAgentList(agents);
    const modelItem = subItem('models', modelParsed);
    const agentItem = subItem('agents', agentParsed);
    const verdict = combineSubVerdicts([modelItem.verdict, agentItem.verdict]);
    return {
      category: 'modelsAgents',
      verdict,
      reasonCode:
        verdict === 'passed'
          ? NATIVE_REASON.READ_VERIFIED
          : modelItem.reasonCode,
      summary:
        verdict === 'passed'
          ? 'Models and agents can be read in the probe space. Creating or updating them is not proven by this check.'
          : 'Model and agent reads were independent; one success does not cover the other.',
      readAccess: verdict === 'passed' ? 'passed' : verdict,
      writeAccess: 'pendingExecutionVerification',
      principalKind: kind,
      credentialRef: ref,
      probeTenantId,
      subItems: [modelItem, agentItem],
    };
  } catch (error) {
    return fromError('modelsAgents', error, kind, ref, probeTenantId);
  }
}

async function checkSharing(
  context: CapabilityCheckContext,
): Promise<WeKnoraCapabilityCheckItem> {
  const space = spaceReadContext(context, 'sharing');
  if ('item' in space) return space.item;
  const { client, kind, ref, probeTenantId } = space;
  try {
    const session = await ensureSpaceSession(space, 'sharing');
    if (session) return session;
    const result = await client.get('/organizations', undefined, probeTenantId);
    const parsed = parseOrganizationList(result);
    const orgItem = subItem('organizations', parsed);
    return {
      category: 'sharing',
      verdict: orgItem.verdict,
      reasonCode: orgItem.reasonCode,
      summary:
        orgItem.verdict === 'passed'
          ? 'Organizations can be read in the probe space. Publish and membership writes stay pending execution verification.'
          : orgItem.summary,
      readAccess: orgItem.readAccess,
      writeAccess: 'pendingExecutionVerification',
      principalKind: kind,
      credentialRef: ref,
      probeTenantId,
      subItems: [orgItem],
    };
  } catch (error) {
    return fromError('sharing', error, kind, ref, probeTenantId);
  }
}

function spaceReadContext(
  context: CapabilityCheckContext,
  category: WeKnoraCapabilityCategory,
):
  | {
      client: WeKnoraManagementClient;
      kind: WeKnoraPrincipalKind;
      ref: string | null;
      probeTenantId: string;
    }
  | { item: WeKnoraCapabilityCheckItem } {
  if (!context.probeTenantId) {
    return {
      item: item(
        category,
        'notConfigured',
        NATIVE_REASON.TENANT_CONTEXT_MISSING,
        'No probe space is saved. Space-level reads were not run and were not auto-selected from the tenant catalog.',
        { probeTenantId: null },
      ),
    };
  }
  if (!context.allowCredentialedRequests) {
    return {
      item: item(
        category,
        'failed',
        NATIVE_REASON.IDENTITY_UNCONFIRMED,
        'Credentialed space-level reads are frozen until identity is confirmed.',
        { probeTenantId: context.probeTenantId },
      ),
    };
  }
  if (context.tenantOperator.configured) {
    const operator = context.clients.tenantOperator;
    if (!context.tenantOperator.available || !operator) {
      return {
        item: item(
          category,
          'unavailable',
          context.tenantOperator.reasonCode ??
            NATIVE_REASON.PRINCIPAL_UNAVAILABLE,
          context.tenantOperator.summary ??
            'The tenant-operator principal is unavailable.',
          {
            principalKind: 'tenantOperator',
            credentialRef: context.tenantOperator.credentialRef,
            probeTenantId: context.probeTenantId,
          },
        ),
      };
    }
    if (!probeTenantInScope(context.probeTenantId, context.operatorSpaceIds)) {
      return {
        item: item(
          category,
          'failed',
          NATIVE_REASON.TENANT_SCOPE_DENIED,
          'The saved probe space is outside the tenant-operator reference spaceIds.',
          {
            principalKind: 'tenantOperator',
            credentialRef: context.tenantOperator.credentialRef,
            probeTenantId: context.probeTenantId,
          },
        ),
      };
    }
    return {
      client: operator,
      kind: 'tenantOperator',
      ref: context.tenantOperator.credentialRef ?? null,
      probeTenantId: context.probeTenantId,
    };
  }
  if (context.platform.configured) {
    if (!context.platform.available || !context.clients.platformKey) {
      return {
        item: item(
          category,
          'unavailable',
          context.platform.reasonCode ?? NATIVE_REASON.PRINCIPAL_UNAVAILABLE,
          context.platform.summary ?? 'The platform API key is unavailable.',
          {
            principalKind: 'platformKey',
            credentialRef: context.platform.credentialRef,
            probeTenantId: context.probeTenantId,
          },
        ),
      };
    }
    return {
      client: context.clients.platformKey,
      kind: 'platformKey',
      ref: context.platform.credentialRef ?? null,
      probeTenantId: context.probeTenantId,
    };
  }
  if (context.systemAdmin.configured) {
    if (!context.systemAdmin.available || !context.clients.systemAdmin) {
      return {
        item: item(
          category,
          'unavailable',
          context.systemAdmin.reasonCode ?? NATIVE_REASON.PRINCIPAL_UNAVAILABLE,
          context.systemAdmin.summary ??
            'The system-admin session is unavailable.',
          {
            principalKind: 'systemAdminSession',
            credentialRef: context.systemAdmin.credentialRef,
            probeTenantId: context.probeTenantId,
          },
        ),
      };
    }
    return {
      client: context.clients.systemAdmin,
      kind: 'systemAdminSession',
      ref: context.systemAdmin.credentialRef ?? null,
      probeTenantId: context.probeTenantId,
    };
  }
  return {
    item: item(
      category,
      'notConfigured',
      NATIVE_REASON.CREDENTIAL_NOT_CONFIGURED,
      'No approved credential is configured for space-level reads.',
      { probeTenantId: context.probeTenantId },
    ),
  };
}

async function ensureSpaceSession(
  space: {
    client: WeKnoraManagementClient;
    kind: WeKnoraPrincipalKind;
    ref: string | null;
    probeTenantId: string;
  },
  category: WeKnoraCapabilityCategory,
): Promise<WeKnoraCapabilityCheckItem | undefined> {
  if (space.kind === 'tenantOperator') {
    const loggedIn = await space.client.loginTenantOperator();
    if (!loggedIn) {
      return item(
        category,
        'failed',
        NATIVE_REASON.LOGIN_FAILED,
        'The tenant-operator session could not be established.',
        {
          principalKind: space.kind,
          credentialRef: space.ref,
          probeTenantId: space.probeTenantId,
        },
      );
    }
  }
  if (space.kind === 'systemAdminSession') {
    const loggedIn = await space.client.loginSystemAdmin();
    if (!loggedIn) {
      return item(
        category,
        'failed',
        NATIVE_REASON.LOGIN_FAILED,
        'The system-admin session could not be established.',
        {
          principalKind: space.kind,
          credentialRef: space.ref,
          probeTenantId: space.probeTenantId,
        },
      );
    }
  }
  return undefined;
}

async function authorizedSession(context: CapabilityCheckContext): Promise<
  | {
      client: WeKnoraManagementClient;
      kind: WeKnoraPrincipalKind;
      ref: string | null;
    }
  | undefined
> {
  if (!context.allowCredentialedRequests) return undefined;
  if (context.systemAdmin.available && context.clients.systemAdmin) {
    const loggedIn = await context.clients.systemAdmin.loginSystemAdmin();
    if (loggedIn) {
      return {
        client: context.clients.systemAdmin,
        kind: 'systemAdminSession',
        ref: context.systemAdmin.credentialRef ?? null,
      };
    }
  }
  if (context.tenantOperator.available && context.clients.tenantOperator) {
    const loggedIn = await context.clients.tenantOperator.loginTenantOperator();
    if (loggedIn) {
      return {
        client: context.clients.tenantOperator,
        kind: 'tenantOperator',
        ref: context.tenantOperator.credentialRef ?? null,
      };
    }
  }
  return undefined;
}

function credentialBlock(
  category: WeKnoraCapabilityCategory,
  principal: PrincipalAvailability,
  context: CapabilityCheckContext,
): WeKnoraCapabilityCheckItem | undefined {
  if (!context.allowCredentialedRequests) {
    return item(
      category,
      'failed',
      NATIVE_REASON.IDENTITY_UNCONFIRMED,
      'Credentialed checks are frozen until identity is confirmed. The unconfirmed target did not receive stored credentials.',
    );
  }
  if (!principal.configured) {
    return item(
      category,
      'notConfigured',
      NATIVE_REASON.CREDENTIAL_NOT_CONFIGURED,
      principal.summary ?? 'No approved credential reference is configured.',
    );
  }
  if (!principal.available) {
    return item(
      category,
      'unavailable',
      principal.reasonCode ?? NATIVE_REASON.PRINCIPAL_UNAVAILABLE,
      principal.summary ?? 'The configured principal is unavailable.',
      { credentialRef: principal.credentialRef },
    );
  }
  return undefined;
}

function subItem(
  id: WeKnoraCapabilitySubItem['id'],
  parsed: NativeContractResult<unknown>,
): WeKnoraCapabilitySubItem {
  if (!parsed.ok) {
    const verdict = verdictFromContract(parsed);
    return {
      id,
      verdict,
      reasonCode: parsed.reasonCode,
      summary: parsed.summary,
      readAccess: verdict,
      writeAccess: 'pendingExecutionVerification',
    };
  }
  return {
    id,
    verdict: 'passed',
    reasonCode: NATIVE_REASON.READ_VERIFIED,
    summary: `${id} can be read. Writes stay pending execution verification.`,
    readAccess: 'passed',
    writeAccess: 'pendingExecutionVerification',
  };
}

function combineSubVerdicts(
  verdicts: readonly WeKnoraCheckVerdict[],
): WeKnoraCheckVerdict {
  if (verdicts.every((entry) => entry === 'passed')) return 'passed';
  if (verdicts.some((entry) => entry === 'failed')) return 'failed';
  if (verdicts.some((entry) => entry === 'unavailable')) return 'unavailable';
  if (verdicts.some((entry) => entry === 'notConfigured'))
    return 'notConfigured';
  return 'unknown';
}

function verdictFromContract(
  parsed: NativeContractResult<unknown> & { ok: false },
): WeKnoraCheckVerdict {
  switch (parsed.reasonCode) {
    case NATIVE_REASON.AUTHENTICATION_FAILED:
    case NATIVE_REASON.ACCESS_DENIED:
    case NATIVE_REASON.RESPONSE_CONTRACT_MISMATCH:
    case NATIVE_REASON.TENANT_REQUIRED:
    case NATIVE_REASON.LOGIN_FAILED:
      return 'failed';
    case NATIVE_REASON.ENDPOINT_NOT_FOUND:
      return 'failed';
    case NATIVE_REASON.RATE_LIMITED:
    case NATIVE_REASON.REMOTE_UNAVAILABLE:
      return 'unavailable';
    default:
      return 'unknown';
  }
}

function item(
  category: WeKnoraCapabilityCategory,
  verdict: WeKnoraCheckVerdict,
  reasonCode: string,
  summary: string,
  extra: Partial<WeKnoraCapabilityCheckItem> = {},
): WeKnoraCapabilityCheckItem {
  return { category, verdict, reasonCode, summary, ...extra };
}

function fromError(
  category: WeKnoraCapabilityCategory,
  error: unknown,
  principalKind?: WeKnoraPrincipalKind | 'anonymous' | null,
  credentialRef?: string | null,
  probeTenantId?: string | null,
): WeKnoraCapabilityCheckItem {
  const reason = errorReason(error);
  if (reason === 'WEKNORA_API_URL_NOT_ALLOWED') {
    return item(
      category,
      'failed',
      NATIVE_REASON.OUTBOUND_BLOCKED,
      'The outbound request was blocked by the current allowlist or identity state.',
      { principalKind, credentialRef, probeTenantId },
    );
  }
  if (reason === 'WEKNORA_CHECK_CONTEXT_SUPERSEDED') {
    return item(
      category,
      'unavailable',
      NATIVE_REASON.CHECK_CONTEXT_SUPERSEDED,
      'This check context is no longer the current configuration. Remaining requests were stopped.',
      { principalKind, credentialRef, probeTenantId },
    );
  }
  if (reason === 'WEKNORA_IDENTITY_UNCONFIRMED') {
    return item(
      category,
      'failed',
      NATIVE_REASON.IDENTITY_UNCONFIRMED,
      'Credentialed requests to the unconfirmed target were blocked.',
      { principalKind, credentialRef, probeTenantId },
    );
  }
  return item(
    category,
    'unavailable',
    NATIVE_REASON.REMOTE_UNAVAILABLE,
    'The WeKnora request could not be completed.',
    { principalKind, credentialRef, probeTenantId },
  );
}

function errorReason(error: unknown): string | undefined {
  if (error && typeof error === 'object' && 'reason' in error) {
    const reason = Reflect.get(error, 'reason');
    return typeof reason === 'string' ? reason : undefined;
  }
  return undefined;
}

async function probeRbac(
  client: WeKnoraManagementClient,
): Promise<boolean | undefined> {
  for (const path of ['/system/config', '/config']) {
    try {
      const result = await client.get(path);
      const flag = rbacFlag(result);
      if (flag !== undefined) return flag;
    } catch {
      // Unknown until evidence exists.
    }
  }
  return undefined;
}

function rbacFlag(result: WeKnoraHttpResult): boolean | undefined {
  const body = result.body;
  const text = JSON.stringify(body ?? '');
  if (/"enable_?rbac"\s*:\s*false/iu.test(text)) return false;
  if (/"enable_?rbac"\s*:\s*true/iu.test(text)) return true;
  if (/"rbac_enforced"\s*:\s*false/iu.test(text)) return false;
  if (/"rbac_enforced"\s*:\s*true/iu.test(text)) return true;
  return undefined;
}

export function snapshotStatuses(report: WeKnoraCapabilityReport): {
  readonly networkStatus: string;
  readonly versionStatus: string;
  readonly platformCredentialStatus: string;
  readonly userManagementStatus: string;
  readonly spaceOperationsStatus: string;
  readonly rbacEnforcementStatus: string;
  readonly modelsAgentsStatus: string;
  readonly sharingStatus: string;
} {
  const byCategory = new Map(
    report.checks.map((check) => [check.category, check.verdict]),
  );
  return {
    networkStatus: byCategory.get('network') ?? 'unknown',
    versionStatus: byCategory.get('version') ?? 'unknown',
    platformCredentialStatus: byCategory.get('platformCredential') ?? 'unknown',
    userManagementStatus: byCategory.get('userManagement') ?? 'unknown',
    spaceOperationsStatus: byCategory.get('spaceOperations') ?? 'unknown',
    rbacEnforcementStatus: byCategory.get('rbacEnforcement') ?? 'unknown',
    modelsAgentsStatus: byCategory.get('modelsAgents') ?? 'unknown',
    sharingStatus: byCategory.get('sharing') ?? 'unknown',
  };
}

export { WEKNORA_CAPABILITY_SCHEMA_VERSION };
