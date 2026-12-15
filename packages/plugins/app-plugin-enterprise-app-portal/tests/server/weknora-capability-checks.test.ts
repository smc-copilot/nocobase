import { describe, expect, it } from 'vitest';

import {
  runCapabilityChecks,
  type CapabilityCheckClients,
  type CapabilityCheckContext,
  type PrincipalAvailability,
} from '../../server/services/weknora/capability-checks.js';
import type { WeKnoraManagementClient } from '../../server/services/weknora/http-client.js';

function client(
  handler: (
    path: string,
    tenantId?: string,
  ) => { status: number; body?: unknown; headers?: Record<string, string> },
) {
  return {
    get: async (path: string, _query?: unknown, tenantId?: string) => {
      const result = handler(path, tenantId);
      return {
        status: result.status,
        headers: result.headers ?? { 'content-type': 'application/json' },
        body: result.body ?? null,
      };
    },
    loginSystemAdmin: async () => true,
    loginTenantOperator: async () => true,
  } as unknown as WeKnoraManagementClient;
}

function principal(
  configured: boolean,
  available = configured,
  credentialRef: string | null = configured ? 'ref' : null,
): PrincipalAvailability {
  return { configured, available, credentialRef };
}

function context(
  clients: CapabilityCheckClients,
  patch: Partial<CapabilityCheckContext> = {},
): CapabilityCheckContext {
  return {
    checkId: 'check-1',
    instanceId: 'inst-1',
    appCode: 'weknora',
    configRevision: 1,
    expectedVersion: 'v0.9.0',
    probeTenantId: null,
    identityFingerprint: 'id-fp',
    targetFingerprint: 'https://wk.example.com',
    policyFingerprint: 'policy-fp',
    operatorSpaceIds: [],
    allowCredentialedRequests: true,
    platform: principal(false),
    systemAdmin: principal(false),
    tenantOperator: principal(false),
    clients,
    ...patch,
  };
}

describe('WeKnora per-category capability checks (isolation)', () => {
  it('never returns an overall healthy flag and does not treat unknown RBAC as isolation', async () => {
    const clients: CapabilityCheckClients = {
      anonymous: client(() => ({ status: 200, body: {} })),
      platformKey: client((path) => {
        if (path === '/tenants/all') {
          return { status: 200, body: { success: true, data: { items: [] } } };
        }
        if (path === '/system/config') {
          return { status: 200, body: { enable_rbac: true } };
        }
        return { status: 200, body: { success: true, data: [] } };
      }),
      systemAdmin: client((path) => {
        if (path === '/system/info') {
          return {
            status: 200,
            body: { success: true, data: { version: 'v0.9.0' } },
          };
        }
        return { status: 200, body: { users: [] } };
      }),
    };
    const report = await runCapabilityChecks(
      context(clients, {
        platform: principal(true, true, 'WEKNORA_PLATFORM_API_KEY'),
        systemAdmin: principal(true, true, 'weknora-sysadmin'),
      }),
    );
    expect(report).not.toHaveProperty('healthy');
    expect(report).not.toHaveProperty('ok');
    expect(report).not.toHaveProperty('overallHealthy');
    expect(report.checks.map((check) => check.category)).toEqual([
      'network',
      'version',
      'platformCredential',
      'userManagement',
      'spaceOperations',
      'rbacEnforcement',
      'modelsAgents',
      'sharing',
    ]);
    const rbac = report.checks.find(
      (check) => check.category === 'rbacEnforcement',
    );
    expect(rbac?.verdict).toBe('pendingExecutionVerification');
    expect(rbac?.rbacEnforced).not.toBe(true);
    expect(
      report.checks.find((check) => check.category === 'platformCredential')
        ?.writeAccess,
    ).toBe('pendingExecutionVerification');
    expect(
      report.checks.find((check) => check.category === 'version')?.verdict,
    ).toBe('passed');
    expect(
      report.checks.find((check) => check.category === 'modelsAgents')?.verdict,
    ).toBe('notConfigured');
  });

  it('keeps declared RBAC from being marked as isolation already in effect', async () => {
    const clients: CapabilityCheckClients = {
      anonymous: client(() => ({ status: 200 })),
      platformKey: client((path) => {
        if (path === '/system/config') {
          return { status: 200, body: { enable_rbac: true } };
        }
        return {
          status: 200,
          body: { success: true, data: { items: [] } },
        };
      }),
    };
    const report = await runCapabilityChecks(
      context(clients, {
        platform: principal(true, true, 'WEKNORA_PLATFORM_API_KEY'),
      }),
    );
    const rbac = report.checks.find(
      (check) => check.category === 'rbacEnforcement',
    );
    expect(rbac?.verdict).toBe('pendingExecutionVerification');
    expect(rbac?.rbacEnforced).not.toBe(true);
    expect(
      report.checks.find((check) => check.category === 'version')?.verdict,
    ).toBe('unknown');
  });

  it('marks HTTP 403 as failed, not pending execution verification', async () => {
    const clients: CapabilityCheckClients = {
      anonymous: client(() => ({ status: 200 })),
      platformKey: client(() => ({ status: 403, body: { error: 'denied' } })),
    };
    const report = await runCapabilityChecks(
      context(clients, {
        platform: principal(true, true, 'WEKNORA_PLATFORM_API_KEY'),
      }),
    );
    expect(
      report.checks.find((check) => check.category === 'platformCredential')
        ?.verdict,
    ).toBe('failed');
    expect(
      report.checks.find((check) => check.category === 'platformCredential')
        ?.reasonCode,
    ).toBe('ACCESS_DENIED');
  });

  it('treats HTTP 200 HTML as a protocol mismatch and continues other principals independently', async () => {
    const clients: CapabilityCheckClients = {
      anonymous: client(() => ({
        status: 200,
        headers: { 'content-type': 'text/html' },
        body: '<html>ok</html>',
      })),
      platformKey: client(() => ({
        status: 200,
        headers: { 'content-type': 'text/html' },
        body: '<html>ok</html>',
      })),
      systemAdmin: client((path) => {
        if (path === '/system/admin/users')
          return { status: 200, body: { users: [] } };
        if (path === '/system/info') {
          return {
            status: 200,
            body: { success: true, data: { version: 'v0.9.0' } },
          };
        }
        return { status: 200, body: { users: [] } };
      }),
    };
    const report = await runCapabilityChecks(
      context(clients, {
        platform: principal(true, true, 'WEKNORA_PLATFORM_API_KEY'),
        systemAdmin: principal(true, true, 'weknora-sysadmin'),
      }),
    );
    expect(
      report.checks.find((check) => check.category === 'platformCredential')
        ?.reasonCode,
    ).toBe('RESPONSE_CONTRACT_MISMATCH');
    expect(
      report.checks.find((check) => check.category === 'userManagement')
        ?.verdict,
    ).toBe('passed');
    expect(
      report.checks.find((check) => check.category === 'version')?.verdict,
    ).toBe('passed');
  });

  it('does not silently swap a failed platform principal for a more privileged one', async () => {
    const clients: CapabilityCheckClients = {
      anonymous: client(() => ({ status: 200 })),
      platformKey: client(() => ({ status: 403 })),
      systemAdmin: client((path) => {
        if (path === '/system/admin/users') {
          return { status: 200, body: { users: [] } };
        }
        return {
          status: 200,
          body: { success: true, data: { items: [{ id: '1' }] } },
        };
      }),
    };
    const report = await runCapabilityChecks(
      context(clients, {
        platform: principal(true, true, 'WEKNORA_PLATFORM_API_KEY'),
        systemAdmin: principal(true, true, 'weknora-sysadmin'),
      }),
    );
    expect(
      report.checks.find((check) => check.category === 'spaceOperations')
        ?.verdict,
    ).toBe('failed');
    expect(
      report.checks.find((check) => check.category === 'userManagement')
        ?.verdict,
    ).toBe('passed');
  });

  it('sends the saved probe space and does not auto-pick the first catalog tenant', async () => {
    const seen: string[] = [];
    const clients: CapabilityCheckClients = {
      anonymous: client(() => ({ status: 200 })),
      platformKey: client((path, tenantId) => {
        if (path === '/tenants/all') {
          return {
            status: 200,
            body: {
              success: true,
              data: { items: [{ id: '1' }, { id: '99' }] },
            },
          };
        }
        seen.push(`${path}:${tenantId ?? ''}`);
        return { status: 200, body: { success: true, data: [] } };
      }),
    };
    const report = await runCapabilityChecks(
      context(clients, {
        platform: principal(true, true, 'WEKNORA_PLATFORM_API_KEY'),
        probeTenantId: '99',
      }),
    );
    expect(seen).toContain('/models:99');
    expect(seen).toContain('/agents:99');
    expect(seen.some((entry) => entry.endsWith(':1'))).toBe(false);
    expect(
      report.checks.find((check) => check.category === 'modelsAgents')
        ?.probeTenantId,
    ).toBe('99');
  });
});
