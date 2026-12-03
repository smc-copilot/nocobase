import { describe, expect, it } from 'vitest';

import {
  runCapabilityChecks,
  type CapabilityCheckClients,
} from '../../server/services/weknora/capability-checks.js';
import type { WeKnoraManagementClient } from '../../server/services/weknora/http-client.js';

function client(handler: (path: string) => { status: number; body?: unknown }) {
  return {
    get: async (path: string) => {
      const result = handler(path);
      return {
        status: result.status,
        headers: {},
        body: result.body ?? null,
      };
    },
    loginSystemAdmin: async () => true,
    loginTenantOperator: async () => true,
  } as unknown as WeKnoraManagementClient;
}

describe('WeKnora per-category capability checks (isolation)', () => {
  it('never returns an overall healthy flag and does not treat unknown RBAC as isolation', async () => {
    const clients: CapabilityCheckClients = {
      anonymous: client((path) =>
        path === '/version'
          ? { status: 200, body: { version: 'v0.9.0' } }
          : { status: 200, body: {} },
      ),
      platformKey: client((path) => {
        if (path === '/system/config') return { status: 200, body: {} };
        return { status: 200, body: { data: [] } };
      }),
      systemAdmin: client(() => ({ status: 200, body: { users: [] } })),
    };
    const report = await runCapabilityChecks({
      expectedVersion: 'v0.9.0',
      platformKeyConfigured: true,
      systemAdminConfigured: true,
      tenantOperatorConfigured: false,
      clients,
    });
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
    expect(rbac?.verdict).toBe('unknown');
    expect(rbac?.rbacEnforced).not.toBe(true);
    expect(
      report.checks.find((check) => check.category === 'platformCredential')
        ?.writeAccess,
    ).toBe('pendingExecutionVerification');
  });

  it('keeps declared RBAC from being marked as isolation already in effect', async () => {
    const clients: CapabilityCheckClients = {
      anonymous: client(() => ({ status: 200, body: { version: 'v0.9.0' } })),
      platformKey: client((path) => {
        if (path === '/system/config') {
          return { status: 200, body: { enable_rbac: true } };
        }
        return { status: 200, body: { data: [] } };
      }),
    };
    const report = await runCapabilityChecks({
      expectedVersion: 'v0.9.0',
      platformKeyConfigured: true,
      systemAdminConfigured: false,
      tenantOperatorConfigured: false,
      clients,
    });
    const rbac = report.checks.find(
      (check) => check.category === 'rbacEnforcement',
    );
    expect(rbac?.verdict).toBe('pendingExecutionVerification');
    expect(rbac?.rbacEnforced).not.toBe(true);
  });

  it('marks insufficient write rights as pending execution verification, not verified', async () => {
    const clients: CapabilityCheckClients = {
      anonymous: client(() => ({ status: 200 })),
      platformKey: client(() => ({ status: 403 })),
    };
    const report = await runCapabilityChecks({
      expectedVersion: 'v0.9.0',
      platformKeyConfigured: true,
      systemAdminConfigured: false,
      tenantOperatorConfigured: false,
      clients,
    });
    expect(
      report.checks.find((check) => check.category === 'platformCredential')
        ?.verdict,
    ).toBe('pendingExecutionVerification');
    expect(
      report.checks.find((check) => check.category === 'modelsAgents')?.verdict,
    ).toBe('pendingExecutionVerification');
  });
});
