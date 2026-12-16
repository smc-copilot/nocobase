import type { MiddlewareHandler } from 'hono';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import {
  findUndeclaredApiRoutes,
  type AppApiRouter,
} from '@nocobase/app-server/router';

import { SETTINGS_WEKNORA } from '../../server/config.js';
import { createPortalRouter } from '../../server/routes/portal.js';
import {
  createPortalHarness,
  PUBLIC_LOOKUP,
  type PortalHarness,
} from '../helpers/harness.js';

const PLATFORM_KEY = 'wk-platform-key-value';
const ADMIN_PASSWORD = 'wk-admin-password';

function weknoraFetch(): typeof fetch {
  const posts: string[] = [];
  const tenantHeaders: string[] = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    const method = (init?.method ?? 'GET').toUpperCase();
    if (method === 'POST') posts.push(url.pathname);
    if (init && 'redirect' in init && init.redirect !== 'manual') {
      throw new Error('WeKnora client must not follow redirects');
    }
    if (url.hostname !== 'wk.example.com') {
      return new Response('cross-host', { status: 500 });
    }
    if (url.pathname === '/api/v1/redirect') {
      return new Response(null, {
        status: 302,
        headers: { location: 'https://evil.test/steal' },
      });
    }
    const headers = new Headers(init?.headers);
    if (headers.get('authorization') === 'Bearer [redacted]') {
      throw new Error('login token was redacted before the next request');
    }
    if (url.pathname === '/api/v1/auth/login') {
      const body = JSON.parse(String(init?.body ?? '{}')) as {
        email?: string;
        password?: string;
      };
      if (body.password === ADMIN_PASSWORD) {
        return Response.json({
          success: true,
          token: 'wk-admin-session',
          refresh_token: 'wk-refresh',
        });
      }
      return new Response('unauthorized', { status: 401 });
    }
    if (url.pathname === '/api/v1/system/info') {
      if (headers.get('authorization') !== 'Bearer wk-admin-session') {
        return new Response('unauthorized', { status: 401 });
      }
      return Response.json({
        success: true,
        data: { version: 'v0.9.0' },
      });
    }
    if (url.pathname === '/api/v1/tenants/all') {
      if (headers.get('X-API-Key') !== PLATFORM_KEY) {
        return new Response('unauthorized', { status: 401 });
      }
      if (headers.get('authorization')) {
        throw new Error('platform API key must not use Bearer');
      }
      return Response.json({ success: true, data: { items: [] } });
    }
    if (url.pathname === '/api/v1/system/admin/users') {
      if (headers.get('authorization') !== 'Bearer wk-admin-session') {
        return new Response('unauthorized', { status: 401 });
      }
      return Response.json({ users: [], has_more: false });
    }
    if (
      url.pathname === '/api/v1/models' ||
      url.pathname === '/api/v1/agents'
    ) {
      if (headers.get('X-API-Key') !== PLATFORM_KEY) {
        return new Response('unauthorized', { status: 401 });
      }
      tenantHeaders.push(headers.get('X-Tenant-ID') ?? '');
      return Response.json({ success: true, data: [] });
    }
    if (url.pathname === '/api/v1/organizations') {
      return Response.json({
        success: true,
        data: { organizations: [], total: 0 },
      });
    }
    if (url.pathname === '/api/v1/system/config') {
      return Response.json({ enable_rbac: true });
    }
    if (
      url.pathname.includes('/users/create') ||
      url.pathname === '/api/v1/tenants' ||
      url.pathname.includes('/shares')
    ) {
      throw new Error(`unexpected write ${url.pathname}`);
    }
    return new Response('ok', { status: 200 });
  };
  Object.defineProperty(fetchImpl, 'posts', { get: () => posts });
  Object.defineProperty(fetchImpl, 'tenantHeaders', {
    get: () => tenantHeaders,
  });
  return fetchImpl;
}

describe('WeKnora D1 portal APIs', () => {
  let harness: PortalHarness;
  let granted: Set<string>;
  let signedIn: boolean;
  let router: ReturnType<typeof createPortalRouter>;
  let fetchImpl: typeof fetch;

  beforeAll(async () => {
    fetchImpl = weknoraFetch();
    harness = await createPortalHarness(
      {
        launchHostAllowlist: ['example.com'],
        access: {
          source: 'contractFixture',
          fixtureGrants: [{ userId: 'user-1', appCodes: ['octop', 'weknora'] }],
        },
        weknora: {
          apiHostAllowlist: ['wk.example.com'],
          platformApiKeyRefs: ['WEKNORA_PLATFORM_API_KEY'],
          systemAdminCredentialRefs: [
            {
              name: 'weknora-sysadmin',
              emailEnv: 'WEKNORA_SYSADMIN_EMAIL',
              passwordEnv: 'WEKNORA_SYSADMIN_PASSWORD',
            },
          ],
        },
      },
      {
        lookup: PUBLIC_LOOKUP,
        fetchImpl,
        env: {
          WEKNORA_API_PLATFORM_KEY: PLATFORM_KEY,
          WEKNORA_PLATFORM_API_KEY: 'unused-stored-ref-key',
          WEKNORA_SYSADMIN_EMAIL: 'admin@example.com',
          WEKNORA_SYSADMIN_PASSWORD: ADMIN_PASSWORD,
        },
      },
    );
    const authenticate: MiddlewareHandler = async (context, next) => {
      if (!signedIn) {
        return context.json(
          {
            error: {
              code: 401,
              status: 'UNAUTHENTICATED',
              reason: 'AUTH_REQUIRED',
            },
          },
          401,
        );
      }
      context.set('auth', {
        user: { id: 'user-1', username: '10001' },
      } as never);
      await next();
    };
    router = createPortalRouter({
      services: () => harness.services,
      authenticate: [authenticate],
      authorize: (_context, item, action) =>
        Promise.resolve(granted.has(`${item}:${action}`)),
    });
  });
  afterAll(async () => {
    await harness.close();
  });
  beforeEach(async () => {
    signedIn = true;
    granted = new Set();
    const { query } = harness.database.connection();
    for (const table of [
      'enterprisePortalWeKnoraCapabilityChecks',
      'enterprisePortalWeKnoraTargetOccupancy',
      'enterprisePortalWeKnoraInstances',
      'enterprisePortalAuditEvents',
      'enterprisePortalApplications',
    ]) {
      await query.deleteFrom(table).allowAllRows().execute();
    }
  });

  const send = (method: string, path: string, body?: unknown) =>
    router.request(path, {
      method,
      headers: { 'content-type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });

  async function seedCatalog(appCode = 'weknora', name = 'WeKnora') {
    return harness.services.catalog.create(
      {
        appCode,
        name,
        appType: 'weknora',
        baseUrl: 'https://example.com/apps/weknora',
      },
      'user-1',
    );
  }

  it('declares every WeKnora route', () => {
    expect(findUndeclaredApiRoutes(router as unknown as AppApiRouter)).toEqual(
      [],
    );
  });

  it('refuses WeKnora APIs without the matching settings grant', async () => {
    await seedCatalog();
    const denied = await send('GET', '/weknora/applications');
    expect(denied.status).toBe(403);
    granted.add(`${SETTINGS_WEKNORA}:view`);
    const allowed = await send('GET', '/weknora/applications');
    expect(allowed.status).toBe(200);
    const write = await send(
      'PUT',
      '/weknora/applications/weknora/instanceConfig',
      {
        deploymentKey: 'wk-prod',
        apiBaseUrl: 'https://wk.example.com',
        managementEnabled: false,
      },
    );
    expect(write.status).toBe(403);
  });

  it('adopts a catalog WeKnora app and rejects a second adopt of the same URL or key', async () => {
    await seedCatalog('weknora-a', 'WeKnora A');
    await seedCatalog('weknora-b', 'WeKnora B');
    granted.add(`${SETTINGS_WEKNORA}:view`);
    granted.add(`${SETTINGS_WEKNORA}:connectionConfig`);
    const created = await send(
      'PUT',
      '/weknora/applications/weknora-a/instanceConfig',
      {
        deploymentKey: 'wk-prod',
        apiBaseUrl: 'https://wk.example.com/api',
        managementEnabled: false,
        platformApiKeyRef: 'WEKNORA_PLATFORM_API_KEY',
      },
    );
    expect(created.status).toBe(200);
    const body = (await created.json()) as {
      data: { managementEnabled: boolean; platformApiKeyRef: string };
    };
    expect(body.data.managementEnabled).toBe(false);
    expect(body.data.platformApiKeyRef).toBe('WEKNORA_PLATFORM_API_KEY');
    expect(JSON.stringify(body)).not.toContain(PLATFORM_KEY);

    const duplicateUrl = await send(
      'PUT',
      '/weknora/applications/weknora-b/instanceConfig',
      {
        deploymentKey: 'wk-other',
        apiBaseUrl: 'https://wk.example.com/api',
        managementEnabled: false,
      },
    );
    expect(duplicateUrl.status).toBe(409);
    const duplicateUrlBody = (await duplicateUrl.json()) as {
      error: { reason: string };
    };
    expect(duplicateUrlBody.error.reason).toBe(
      'WEKNORA_INSTANCE_ALREADY_ADOPTED',
    );

    const duplicateKey = await send(
      'PUT',
      '/weknora/applications/weknora-b/instanceConfig',
      {
        deploymentKey: 'wk-prod',
        apiBaseUrl: 'https://wk.example.com/other',
        managementEnabled: false,
      },
    );
    expect(duplicateKey.status).toBe(409);
  });

  it('rejects unapproved destination URLs and unapproved credential refs', async () => {
    await seedCatalog();
    granted.add(`${SETTINGS_WEKNORA}:connectionConfig`);
    const forbidden = await send(
      'PUT',
      '/weknora/applications/weknora/instanceConfig',
      {
        deploymentKey: 'wk-prod',
        apiBaseUrl: 'https://evil.test',
        managementEnabled: false,
      },
    );
    expect(forbidden.status).toBe(403);
    const forbiddenBody = (await forbidden.json()) as {
      error: { reason: string };
    };
    expect(forbiddenBody.error.reason).toBe('WEKNORA_API_URL_NOT_ALLOWED');

    const badRef = await send(
      'PUT',
      '/weknora/applications/weknora/instanceConfig',
      {
        deploymentKey: 'wk-prod',
        apiBaseUrl: 'https://wk.example.com',
        managementEnabled: false,
        platformApiKeyRef: 'UNRESTRICTED_ENV',
      },
    );
    expect(badRef.status).toBe(400);
    const badRefBody = (await badRef.json()) as { error: { reason: string } };
    expect(badRefBody.error.reason).toBe('WEKNORA_CREDENTIAL_REF_NOT_ALLOWED');
  });

  it('returns per-capability checks without an overall healthy flag and does not write remote resources', async () => {
    await seedCatalog();
    granted.add(`${SETTINGS_WEKNORA}:view`);
    granted.add(`${SETTINGS_WEKNORA}:connectionConfig`);
    const saved = await send(
      'PUT',
      '/weknora/applications/weknora/instanceConfig',
      {
        deploymentKey: 'wk-prod',
        apiBaseUrl: 'https://wk.example.com',
        managementEnabled: false,
        platformApiKeyRef: 'WEKNORA_PLATFORM_API_KEY',
        systemAdminCredentialRef: 'weknora-sysadmin',
      },
    );
    expect(saved.status).toBe(200);
    const tested = await send(
      'POST',
      '/weknora/applications/weknora/testConnection',
    );
    expect(tested.status).toBe(200);
    const payload = (await tested.json()) as {
      data: {
        checkId: string;
        checks: {
          category: string;
          verdict: string;
          reasonCode?: string;
          credentialRef?: string | null;
        }[];
        healthy?: boolean;
        ok?: boolean;
        overallHealthy?: boolean;
      };
    };
    expect(payload.data.healthy).toBeUndefined();
    expect(payload.data.ok).toBeUndefined();
    expect(payload.data.overallHealthy).toBeUndefined();
    expect(payload.data.checks.map((check) => check.category)).toEqual([
      'network',
      'version',
      'platformCredential',
      'userManagement',
      'spaceOperations',
      'rbacEnforcement',
      'modelsAgents',
      'sharing',
    ]);
    const rbac = payload.data.checks.find(
      (check) => check.category === 'rbacEnforcement',
    );
    expect(rbac?.verdict).not.toBe('passed');
    expect(JSON.stringify(payload)).not.toContain(PLATFORM_KEY);
    expect(JSON.stringify(payload)).not.toContain(ADMIN_PASSWORD);
    expect(
      (fetchImpl as typeof fetch & { posts: string[] }).posts.filter((path) =>
        /create|tenants$|shares/.test(path),
      ),
    ).toEqual([]);
    const snapshot = await send(
      'GET',
      '/weknora/applications/weknora/capabilities',
    );
    expect(snapshot.status).toBe(200);
    const stored = (await snapshot.json()) as {
      data: {
        checkId: string;
        currentness: string;
        unknownTreatedAsNotPassed: true;
        healthy?: boolean;
        checks: { category: string; verdict: string }[];
      };
    };
    expect(stored.data.unknownTreatedAsNotPassed).toBe(true);
    expect(stored.data.healthy).toBeUndefined();
    expect(stored.data.checks).toHaveLength(8);
    expect(stored.data.checkId).toBe(payload.data.checkId);
    expect(stored.data.currentness).toBe('current');
    expect(stored.data.checks.map((check) => check.category)).toEqual(
      payload.data.checks.map((check) => check.category),
    );
    const version = payload.data.checks.find(
      (check) => check.category === 'version',
    );
    expect(version?.verdict).toBe('passed');
    const platformCredential = payload.data.checks.find(
      (check) => check.category === 'platformCredential',
    );
    expect(platformCredential?.verdict).toBe('passed');
    expect(platformCredential?.credentialRef).toBe('WEKNORA_API_PLATFORM_KEY');
    const models = payload.data.checks.find(
      (check) => check.category === 'modelsAgents',
    );
    expect(models?.verdict).toBe('notConfigured');
    expect(models?.reasonCode).toBe('TENANT_CONTEXT_MISSING');
  });

  it('blocks remote writes when management is disabled and freezes on deployment identity drift', async () => {
    await seedCatalog();
    granted.add(`${SETTINGS_WEKNORA}:view`);
    granted.add(`${SETTINGS_WEKNORA}:connectionConfig`);
    const saved = await send(
      'PUT',
      '/weknora/applications/weknora/instanceConfig',
      {
        deploymentKey: 'wk-prod',
        apiBaseUrl: 'https://wk.example.com',
        managementEnabled: false,
      },
    );
    expect(saved.status).toBe(200);
    const instance = await harness.services.weknora.requireInstance('weknora');
    expect(() =>
      harness.services.weknora.assertRemoteWriteAllowed(instance),
    ).toThrowError(/disabled/i);

    const drifted = await send(
      'PUT',
      '/weknora/applications/weknora/instanceConfig',
      {
        deploymentKey: 'wk-prod',
        apiBaseUrl: 'https://wk.example.com:8443',
        managementEnabled: true,
        revision: 1,
      },
    );
    expect(drifted.status).toBe(200);
    const driftedBody = (await drifted.json()) as {
      data: { writeFrozen: boolean; freezeReason: string; revision: number };
    };
    expect(driftedBody.data.writeFrozen).toBe(true);
    expect(driftedBody.data.freezeReason).toBe('DEPLOYMENT_IDENTITY_DRIFT');
    const frozen = await harness.services.weknora.requireInstance('weknora');
    expect(() =>
      harness.services.weknora.assertRemoteWriteAllowed(frozen),
    ).toThrowError(/frozen/i);
  });

  it('answers 401 without a session', async () => {
    signedIn = false;
    const response = await send('GET', '/weknora/applications');
    expect(response.status).toBe(401);
  });

  it('lists only catalog appType=weknora and defaults management writes off', async () => {
    await seedCatalog();
    await harness.services.catalog.create(
      {
        appCode: 'octop',
        name: 'Octop',
        appType: 'octop',
        baseUrl: 'https://example.com/apps/octop',
      },
      'user-1',
    );
    granted.add(`${SETTINGS_WEKNORA}:view`);
    const listed = await send('GET', '/weknora/applications');
    expect(listed.status).toBe(200);
    const body = (await listed.json()) as {
      data: { appCode: string; managementEnabled: boolean; adopted: boolean }[];
    };
    expect(body.data.map((row) => row.appCode)).toEqual(['weknora']);
    expect(body.data[0]?.managementEnabled).toBe(false);
    expect(body.data[0]?.adopted).toBe(false);
    const unread = await send(
      'GET',
      '/weknora/applications/weknora/instanceConfig',
    );
    expect(unread.status).toBe(200);
    const config = (await unread.json()) as {
      data: { managementEnabled: boolean; instanceId: string | null };
    };
    expect(config.data.managementEnabled).toBe(false);
    expect(config.data.instanceId).toBeNull();
    expect(JSON.stringify(config)).not.toContain(PLATFORM_KEY);
  });

  it('freezes writes when the Casdoor application mapping drifts', async () => {
    await harness.services.catalog.create(
      {
        appCode: 'weknora',
        name: 'WeKnora',
        appType: 'weknora',
        baseUrl: 'https://example.com/apps/weknora',
        casdoorAppKey: 'weknora-casdoor',
      },
      'user-1',
    );
    granted.add(`${SETTINGS_WEKNORA}:view`);
    granted.add(`${SETTINGS_WEKNORA}:connectionConfig`);
    const saved = await send(
      'PUT',
      '/weknora/applications/weknora/instanceConfig',
      {
        deploymentKey: 'wk-prod',
        apiBaseUrl: 'https://wk.example.com',
        managementEnabled: true,
      },
    );
    expect(saved.status).toBe(200);
    await harness.services.catalog.update(
      'weknora',
      { casdoorAppKey: 'other-casdoor-app' },
      'user-1',
    );
    const read = await send(
      'GET',
      '/weknora/applications/weknora/instanceConfig',
    );
    const body = (await read.json()) as {
      data: { writeFrozen: boolean; freezeReason: string | null };
    };
    expect(body.data.writeFrozen).toBe(true);
    expect(body.data.freezeReason).toBe('CASDOOR_MAPPING_DRIFT');
    const instance = await harness.services.weknora.requireInstance('weknora');
    const app = await harness.services.catalog.requireByCode('weknora');
    expect(() =>
      harness.services.weknora.assertRemoteWriteAllowed(instance, app),
    ).toThrowError(/frozen/i);
    const confirmSame = await send(
      'PUT',
      '/weknora/applications/weknora/instanceConfig',
      {
        expectedVersion: 'v0.9.0',
        revision: 1,
        confirmSameDeployment: true,
      },
    );
    expect(confirmSame.status).toBe(400);
    const confirmSameBody = (await confirmSame.json()) as {
      error: { reason: string };
    };
    expect(confirmSameBody.error.reason).toBe(
      'WEKNORA_CONFIRM_IDENTITY_REQUIRED',
    );
    const afterIgnored = await send(
      'GET',
      '/weknora/applications/weknora/instanceConfig',
    );
    const afterIgnoredBody = (await afterIgnored.json()) as {
      data: { writeFrozen: boolean; revision: number };
    };
    expect(afterIgnoredBody.data.writeFrozen).toBe(true);
    expect(afterIgnoredBody.data.revision).toBe(1);
  });

  it('rejects a stale revision with 409 and preserves omitted credential refs (isolation)', async () => {
    await seedCatalog();
    granted.add(`${SETTINGS_WEKNORA}:view`);
    granted.add(`${SETTINGS_WEKNORA}:connectionConfig`);
    const saved = await send(
      'PUT',
      '/weknora/applications/weknora/instanceConfig',
      {
        deploymentKey: 'wk-prod',
        apiBaseUrl: 'https://wk.example.com',
        managementEnabled: false,
        platformApiKeyRef: 'WEKNORA_PLATFORM_API_KEY',
        systemAdminCredentialRef: 'weknora-sysadmin',
      },
    );
    expect(saved.status).toBe(200);
    const first = (await saved.json()) as { data: { revision: number } };
    const [winner, loser] = await Promise.all([
      send('PUT', '/weknora/applications/weknora/instanceConfig', {
        expectedVersion: 'v0.9.1',
        revision: first.data.revision,
      }),
      send('PUT', '/weknora/applications/weknora/instanceConfig', {
        expectedVersion: 'v0.9.2',
        revision: first.data.revision,
      }),
    ]);
    const statuses = [winner.status, loser.status].sort();
    expect(statuses).toEqual([200, 409]);
    const conflict = winner.status === 409 ? winner : loser;
    const conflictBody = (await conflict.json()) as {
      error: { reason: string };
    };
    expect(conflictBody.error.reason).toBe('STALE_PREVIEW');
    const latest = await send(
      'GET',
      '/weknora/applications/weknora/instanceConfig',
    );
    const latestBody = (await latest.json()) as {
      data: {
        revision: number;
        platformApiKeyRef: string | null;
        systemAdminCredentialRef: string | null;
        expectedVersion: string;
      };
    };
    expect(latestBody.data.revision).toBe(2);
    expect(latestBody.data.platformApiKeyRef).toBe('WEKNORA_PLATFORM_API_KEY');
    expect(latestBody.data.systemAdminCredentialRef).toBe('weknora-sysadmin');
  });

  it('occupies confirmed and candidate URLs, confirms identity, and disables writes locally (isolation)', async () => {
    await seedCatalog('weknora-a', 'WeKnora A');
    await seedCatalog('weknora-b', 'WeKnora B');
    granted.add(`${SETTINGS_WEKNORA}:view`);
    granted.add(`${SETTINGS_WEKNORA}:connectionConfig`);
    const created = await send(
      'PUT',
      '/weknora/applications/weknora-a/instanceConfig',
      {
        deploymentKey: 'wk-prod',
        apiBaseUrl: 'https://wk.example.com/api/v1',
        managementEnabled: true,
        platformApiKeyRef: 'WEKNORA_PLATFORM_API_KEY',
      },
    );
    expect(created.status).toBe(200);
    const createdBody = (await created.json()) as {
      data: {
        instanceId: string;
        revision: number;
        apiBaseUrl: string;
        managementEnabled: boolean;
        writeFrozen: boolean;
        confirmedIdentity: { fingerprint: string } | null;
        candidateIdentity: { fingerprint: string } | null;
      };
    };
    expect(createdBody.data.apiBaseUrl).toBe('https://wk.example.com');
    expect(createdBody.data.writeFrozen).toBe(false);
    const moved = await send(
      'PUT',
      '/weknora/applications/weknora-a/instanceConfig',
      {
        apiBaseUrl: 'https://wk.example.com/team-b',
        revision: createdBody.data.revision,
      },
    );
    expect(moved.status).toBe(200);
    const movedBody = (await moved.json()) as {
      data: {
        revision: number;
        writeFrozen: boolean;
        freezeReason: string;
        managementEnabled: boolean;
        confirmedIdentity: { fingerprint: string };
        candidateIdentity: { fingerprint: string };
      };
    };
    expect(movedBody.data.writeFrozen).toBe(true);
    expect(movedBody.data.freezeReason).toBe('DEPLOYMENT_IDENTITY_DRIFT');
    expect(movedBody.data.managementEnabled).toBe(true);
    const occupyOld = await send(
      'PUT',
      '/weknora/applications/weknora-b/instanceConfig',
      {
        deploymentKey: 'wk-other',
        apiBaseUrl: 'https://wk.example.com',
        managementEnabled: false,
      },
    );
    expect(occupyOld.status).toBe(409);
    const occupyNew = await send(
      'PUT',
      '/weknora/applications/weknora-b/instanceConfig',
      {
        deploymentKey: 'wk-other',
        apiBaseUrl: 'https://wk.example.com/team-b',
        managementEnabled: false,
      },
    );
    expect(occupyNew.status).toBe(409);
    const disabledWhileFrozen = await send(
      'POST',
      `/weknora/instances/${createdBody.data.instanceId}/disableManagement`,
      { revision: movedBody.data.revision, reason: 'Local rollback.' },
    );
    expect(disabledWhileFrozen.status).toBe(200);
    const disabledBody = (await disabledWhileFrozen.json()) as {
      data: { managementEnabled: false; changed: boolean; revision: number };
    };
    expect(disabledBody.data.managementEnabled).toBe(false);
    expect(disabledBody.data.changed).toBe(true);
    const confirmed = await send(
      'POST',
      `/weknora/instances/${createdBody.data.instanceId}/confirmIdentity`,
      {
        revision: disabledBody.data.revision,
        expectedIdentityFingerprint:
          movedBody.data.confirmedIdentity.fingerprint,
        candidateIdentityFingerprint:
          movedBody.data.candidateIdentity.fingerprint,
        reason: 'Same logical deployment after mount-path change.',
        evidenceSummary: 'Administrator compared normalized targets.',
      },
    );
    expect(confirmed.status).toBe(200);
    const confirmedBody = (await confirmed.json()) as {
      data: {
        writeFrozen: boolean;
        managementEnabled: boolean;
      };
    };
    expect(confirmedBody.data.writeFrozen).toBe(false);
    expect(confirmedBody.data.managementEnabled).toBe(false);
  });

  it('sends X-Tenant-ID for space-level reads and does not auto-pick a catalog tenant (isolation)', async () => {
    await seedCatalog();
    granted.add(`${SETTINGS_WEKNORA}:view`);
    granted.add(`${SETTINGS_WEKNORA}:connectionConfig`);
    const saved = await send(
      'PUT',
      '/weknora/applications/weknora/instanceConfig',
      {
        deploymentKey: 'wk-prod',
        apiBaseUrl: 'https://wk.example.com',
        managementEnabled: false,
        platformApiKeyRef: 'WEKNORA_PLATFORM_API_KEY',
        probeTenantId: '42',
      },
    );
    expect(saved.status).toBe(200);
    const tested = await send(
      'POST',
      '/weknora/applications/weknora/testConnection',
    );
    expect(tested.status).toBe(200);
    const payload = (await tested.json()) as {
      data: {
        checks: {
          category: string;
          verdict: string;
          credentialRef?: string | null;
          probeTenantId?: string | null;
        }[];
      };
    };
    expect(
      payload.data.checks.find(
        (check) => check.category === 'platformCredential',
      )?.verdict,
    ).toBe('passed');
    expect(
      payload.data.checks.find(
        (check) => check.category === 'platformCredential',
      )?.credentialRef,
    ).toBe('WEKNORA_API_PLATFORM_KEY');
    expect(
      payload.data.checks.find((check) => check.category === 'modelsAgents')
        ?.verdict,
    ).toBe('passed');
    expect(
      payload.data.checks.find((check) => check.category === 'modelsAgents')
        ?.credentialRef,
    ).toBe('WEKNORA_API_PLATFORM_KEY');
    expect(
      (fetchImpl as typeof fetch & { tenantHeaders: string[] }).tenantHeaders,
    ).toContain('42');
    expect(
      (
        fetchImpl as typeof fetch & { tenantHeaders: string[] }
      ).tenantHeaders.every((id) => id === '42'),
    ).toBe(true);
  });
});
