import type {
  WeKnoraManagementClient,
  WeKnoraHttpResult,
} from './http-client.js';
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

export interface WeKnoraCapabilityCheckItem {
  readonly category: WeKnoraCapabilityCategory;
  readonly verdict: WeKnoraCheckVerdict;
  readonly summary: string;
  readonly observedVersion?: string | null;
  readonly writeAccess?: WeKnoraCheckVerdict;
  readonly rbacEnforced?: boolean | null;
}

export interface WeKnoraCapabilityReport {
  readonly checkedAt: string;
  readonly expectedVersion: string;
  readonly checks: readonly WeKnoraCapabilityCheckItem[];
  readonly evidence: Readonly<Record<string, unknown>>;
}

export interface CapabilityCheckClients {
  readonly anonymous: WeKnoraManagementClient;
  readonly platformKey?: WeKnoraManagementClient;
  readonly systemAdmin?: WeKnoraManagementClient;
  readonly tenantOperator?: WeKnoraManagementClient;
}

export interface CapabilityCheckContext {
  readonly expectedVersion: string;
  readonly platformKeyConfigured: boolean;
  readonly systemAdminConfigured: boolean;
  readonly tenantOperatorConfigured: boolean;
  readonly clients: CapabilityCheckClients;
}

/**
 * Per-category capability checks. Never collapse into a single healthy flag.
 * Connection tests must not create users, spaces, models, or shares.
 * Unknown RBAC is not treated as isolation already in effect.
 */
export async function runCapabilityChecks(
  context: CapabilityCheckContext,
): Promise<WeKnoraCapabilityReport> {
  const network = await checkNetwork(context.clients.anonymous);
  const version = await checkVersion(
    context.clients.anonymous,
    context.expectedVersion,
  );
  const platform = await checkPlatformCredential(
    context.platformKeyConfigured,
    context.clients.platformKey,
  );
  const users = await checkUserManagement(
    context.systemAdminConfigured,
    context.clients.systemAdmin,
  );
  const spaces = await checkSpaceOperations(
    context.clients.platformKey ?? context.clients.systemAdmin,
    context.platformKeyConfigured || context.systemAdminConfigured,
  );
  const rbac = await checkRbac(context.clients.platformKey);
  const modelsAgents = await checkModelsAgents(context.clients.platformKey);
  const sharing = await checkSharing(
    context.clients.platformKey,
    context.clients.tenantOperator,
  );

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
  return {
    checkedAt: new Date().toISOString(),
    expectedVersion: context.expectedVersion,
    checks,
    evidence: redactUnknown({
      categories: Object.fromEntries(
        checks.map((check) => [
          check.category,
          {
            verdict: check.verdict,
            writeAccess: check.writeAccess ?? null,
            rbacEnforced: check.rbacEnforced ?? null,
            observedVersion: check.observedVersion ?? null,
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
        'The management URL redirected. Redirects are rejected.',
      );
    }
    return item(
      'network',
      'passed',
      'The allowlisted WeKnora management address responded.',
    );
  } catch (error) {
    const reason = errorReason(error);
    if (reason === 'WEKNORA_API_URL_NOT_ALLOWED') {
      return item(
        'network',
        'failed',
        'The management URL is forbidden or redirected.',
      );
    }
    return item(
      'network',
      'unavailable',
      'The WeKnora management address could not be reached.',
    );
  }
}

async function checkVersion(
  client: WeKnoraManagementClient,
  expectedVersion: string,
): Promise<WeKnoraCapabilityCheckItem> {
  const observed = await readVersion(client);
  if (!observed) {
    return {
      category: 'version',
      verdict: 'unknown',
      summary:
        'No version endpoint returned evidence. The version is not guessed.',
      observedVersion: null,
    };
  }
  const normalized = observed.replace(/^v/u, '');
  const expected = expectedVersion.replace(/^v/u, '');
  if (normalized.startsWith(expected) || observed.includes(expectedVersion)) {
    return {
      category: 'version',
      verdict: 'passed',
      summary: `Observed version ${observed} matches ${expectedVersion}.`,
      observedVersion: observed,
    };
  }
  return {
    category: 'version',
    verdict: 'failed',
    summary: `Observed version ${observed} does not match expected ${expectedVersion}.`,
    observedVersion: observed,
  };
}

async function checkPlatformCredential(
  configured: boolean,
  client: WeKnoraManagementClient | undefined,
): Promise<WeKnoraCapabilityCheckItem> {
  if (!configured || !client) {
    return item(
      'platformCredential',
      'notConfigured',
      'No approved platform API key reference is configured.',
    );
  }
  try {
    const result = await client.get('/tenants/all');
    if (result.status === 401) {
      return item(
        'platformCredential',
        'failed',
        'The platform API key was rejected.',
      );
    }
    if (result.status === 403) {
      return {
        category: 'platformCredential',
        verdict: 'pendingExecutionVerification',
        summary:
          'The platform API key authenticated but lacks a proven write capability. Write rights stay pending execution verification.',
        writeAccess: 'pendingExecutionVerification',
      };
    }
    if (result.status >= 200 && result.status < 300) {
      return {
        category: 'platformCredential',
        verdict: 'passed',
        summary:
          'The platform API key can read tenant directory data. Write rights are not proven by this check.',
        writeAccess: 'pendingExecutionVerification',
      };
    }
    return item(
      'platformCredential',
      'unknown',
      `The platform API key check returned HTTP ${result.status}.`,
    );
  } catch {
    return item(
      'platformCredential',
      'unavailable',
      'The platform API key could not be verified.',
    );
  }
}

async function checkUserManagement(
  configured: boolean,
  client: WeKnoraManagementClient | undefined,
): Promise<WeKnoraCapabilityCheckItem> {
  if (!configured || !client) {
    return item(
      'userManagement',
      'notConfigured',
      'No approved system-admin session reference is configured.',
    );
  }
  try {
    const loggedIn = await client.loginSystemAdmin();
    if (!loggedIn) {
      return item(
        'userManagement',
        'failed',
        'The system-admin session could not be established.',
      );
    }
    const result = await client.get('/system/admin/users', {
      offset: '0',
      limit: '1',
    });
    if (result.status === 401 || result.status === 403) {
      return item(
        'userManagement',
        'failed',
        'The system-admin session cannot read user management APIs.',
      );
    }
    if (result.status >= 200 && result.status < 300) {
      return {
        category: 'userManagement',
        verdict: 'passed',
        summary:
          'The system-admin session can read user records. Creating users is not proven by this check.',
        writeAccess: 'pendingExecutionVerification',
      };
    }
    return item(
      'userManagement',
      'unknown',
      `User management returned HTTP ${result.status}.`,
    );
  } catch {
    return item(
      'userManagement',
      'unavailable',
      'User management could not be verified.',
    );
  }
}

async function checkSpaceOperations(
  client: WeKnoraManagementClient | undefined,
  configured: boolean,
): Promise<WeKnoraCapabilityCheckItem> {
  if (!configured || !client) {
    return item(
      'spaceOperations',
      'notConfigured',
      'No approved credential can read spaces.',
    );
  }
  try {
    const result = await client.get('/tenants/all');
    if (result.status === 401 || result.status === 403) {
      return item(
        'spaceOperations',
        'failed',
        'The current principal cannot read spaces.',
      );
    }
    if (result.status >= 200 && result.status < 300) {
      return {
        category: 'spaceOperations',
        verdict: 'passed',
        summary:
          'Spaces can be read. Creating spaces or changing members is not proven by this check.',
        writeAccess: 'pendingExecutionVerification',
      };
    }
    return item(
      'spaceOperations',
      'unknown',
      `Space operations returned HTTP ${result.status}.`,
    );
  } catch {
    return item(
      'spaceOperations',
      'unavailable',
      'Space operations could not be verified.',
    );
  }
}

async function checkRbac(
  client: WeKnoraManagementClient | undefined,
): Promise<WeKnoraCapabilityCheckItem> {
  if (!client) {
    return {
      category: 'rbacEnforcement',
      verdict: 'unknown',
      summary:
        'RBAC enforcement is unknown. Viewer/contributor isolation is not treated as already in effect.',
      rbacEnforced: null,
    };
  }
  try {
    const result = await probeRbac(client);
    if (result === false) {
      return {
        category: 'rbacEnforcement',
        verdict: 'failed',
        summary:
          'The instance reported RBAC enforcement as disabled. Isolation is not in effect.',
        rbacEnforced: false,
      };
    }
    if (result === true) {
      return {
        category: 'rbacEnforcement',
        verdict: 'pendingExecutionVerification',
        summary:
          'The instance declared RBAC enforcement, but a negative ordinary-user case was not executed. Isolation is not marked as already in effect.',
        rbacEnforced: null,
      };
    }
    return {
      category: 'rbacEnforcement',
      verdict: 'unknown',
      summary:
        'RBAC enforcement evidence is missing. Unknown is not treated as isolation already in effect.',
      rbacEnforced: null,
    };
  } catch {
    return {
      category: 'rbacEnforcement',
      verdict: 'unknown',
      summary:
        'RBAC enforcement could not be verified. Unknown is not treated as isolation already in effect.',
      rbacEnforced: null,
    };
  }
}

async function checkModelsAgents(
  client: WeKnoraManagementClient | undefined,
): Promise<WeKnoraCapabilityCheckItem> {
  if (!client) {
    return item(
      'modelsAgents',
      'notConfigured',
      'No approved platform credential is configured for models or agents.',
    );
  }
  try {
    const models = await client.get('/models');
    const agents = await client.get('/agents');
    if (models.status === 401 && agents.status === 401) {
      return item(
        'modelsAgents',
        'failed',
        'The platform credential cannot read models or agents.',
      );
    }
    if (
      (models.status >= 200 && models.status < 300) ||
      (agents.status >= 200 && agents.status < 300)
    ) {
      return {
        category: 'modelsAgents',
        verdict: 'passed',
        summary:
          'Models or agents can be read. Creating or updating them is not proven by this check.',
        writeAccess: 'pendingExecutionVerification',
      };
    }
    if (models.status === 403 || agents.status === 403) {
      return {
        category: 'modelsAgents',
        verdict: 'pendingExecutionVerification',
        summary:
          'Model or agent writes are not proven. Insufficient write rights stay pending execution verification.',
        writeAccess: 'pendingExecutionVerification',
      };
    }
    return item(
      'modelsAgents',
      'unknown',
      'Model and agent capabilities could not be classified.',
    );
  } catch {
    return item(
      'modelsAgents',
      'unavailable',
      'Models and agents could not be verified.',
    );
  }
}

async function checkSharing(
  platform: WeKnoraManagementClient | undefined,
  operator: WeKnoraManagementClient | undefined,
): Promise<WeKnoraCapabilityCheckItem> {
  const client = operator ?? platform;
  if (!client) {
    return item(
      'sharing',
      'notConfigured',
      'No approved credential is configured for sharing.',
    );
  }
  try {
    if (operator) await operator.loginTenantOperator();
    const result = await client.get('/organizations');
    if (result.status === 401) {
      return item(
        'sharing',
        'failed',
        'Sharing APIs rejected the current principal.',
      );
    }
    if (result.status === 403) {
      return {
        category: 'sharing',
        verdict: 'pendingExecutionVerification',
        summary:
          'Sharing publish and organization membership are not proven. manage_spaces is not treated as publish permission.',
        writeAccess: 'pendingExecutionVerification',
      };
    }
    if (result.status >= 200 && result.status < 300) {
      return {
        category: 'sharing',
        verdict: 'passed',
        summary:
          'Organizations can be read. Publish and membership writes stay pending execution verification and are shown separately.',
        writeAccess: 'pendingExecutionVerification',
      };
    }
    return item(
      'sharing',
      'unknown',
      `Sharing returned HTTP ${result.status}.`,
    );
  } catch {
    return item('sharing', 'unavailable', 'Sharing could not be verified.');
  }
}

async function readVersion(
  client: WeKnoraManagementClient,
): Promise<string | null> {
  for (const path of ['/version', '/health', '/']) {
    try {
      const result = await client.get(path);
      const fromHeader =
        result.headers['x-weknora-version'] ?? result.headers['x-version'];
      if (fromHeader?.trim()) return fromHeader.trim();
      const fromBody = versionFromBody(result.body);
      if (fromBody) return fromBody;
    } catch {
      // Keep looking. Missing endpoints must not be guessed as a version.
    }
  }
  return null;
}

function versionFromBody(body: unknown): string | null {
  const record =
    body && typeof body === 'object' && !Array.isArray(body)
      ? (body as Record<string, unknown>)
      : undefined;
  if (!record) return null;
  const nested =
    record.data && typeof record.data === 'object'
      ? (record.data as Record<string, unknown>)
      : record;
  const value = nested.version ?? nested.release ?? nested.build;
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

async function probeRbac(
  client: WeKnoraManagementClient,
): Promise<boolean | undefined> {
  for (const path of ['/system/config', '/config', '/tenants/all']) {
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

function item(
  category: WeKnoraCapabilityCategory,
  verdict: WeKnoraCheckVerdict,
  summary: string,
): WeKnoraCapabilityCheckItem {
  return { category, verdict, summary };
}

function errorReason(error: unknown): string | undefined {
  if (error && typeof error === 'object' && 'reason' in error) {
    const reason = Reflect.get(error, 'reason');
    return typeof reason === 'string' ? reason : undefined;
  }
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
