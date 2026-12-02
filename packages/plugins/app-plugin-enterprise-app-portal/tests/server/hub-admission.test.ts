import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { createPortalHarness, type PortalHarness } from '../helpers/harness.js';

const MEETING = {
  appCode: 'meeting',
  name: 'Meeting',
  appType: 'nocobase' as const,
  hubAppId: 'meeting',
  baseUrl: 'https://example.com/apps/meeting',
  targetPath: '/',
  healthUrl: 'https://example.com/',
};

const OCTOP = {
  appCode: 'octop',
  name: 'Octop',
  appType: 'octop' as const,
  baseUrl: 'https://example.com/apps/octop',
  targetPath: '/',
  healthUrl: 'https://example.com/',
};

describe('Hub Membership admission for internal apps', () => {
  let harness: PortalHarness;

  beforeAll(async () => {
    harness = await createPortalHarness(
      {
        launchHostAllowlist: ['example.com'],
        access: {
          source: 'contractFixture',
          fixtureGrants: [{ userId: 'user-1', appCodes: ['octop'] }],
        },
        identityHub: {
          identityHubUrl: 'https://hub.example/main',
          admissionKey: 'portal-key',
        },
      },
      {
        fetchImpl: async (url) => {
          const href = String(url);
          if (href.includes('/identityHub/portal/authorizedApps')) {
            return new Response(
              JSON.stringify({
                data: [
                  {
                    appId: 'meeting',
                    deploymentId: 'meeting-prod',
                    displayName: 'Meeting',
                    publicOrigin: 'https://example.com/apps/meeting',
                    membershipStatus: 'active',
                    personStatus: 'active',
                  },
                ],
              }),
              { status: 200, headers: { 'content-type': 'application/json' } },
            );
          }
          return new Response('ok', { status: 200 });
        },
      },
    );
  });
  afterAll(async () => {
    await harness.close();
  });
  beforeEach(async () => {
    const { query } = harness.database.connection();
    for (const table of [
      'enterprisePortalAuditEvents',
      'enterprisePortalUserPreferences',
      'enterprisePortalApplications',
    ]) {
      await query.deleteFrom(table).allowAllRows().execute();
    }
    harness.services.access.clearCache();
    harness.services.health.clearCache();
  });

  it('admits internal NocoBase apps from Hub Membership and keeps Casdoor for external apps', async () => {
    await harness.services.catalog.create(MEETING, 'admin-1');
    await harness.services.catalog.create(OCTOP, 'admin-1');
    const listed = await harness.services.launch.listAuthorized({
      userId: 'user-1',
      personId: 'person-1',
    });
    expect(listed.applications.map((row) => row.appCode).sort()).toEqual([
      'meeting',
      'octop',
    ]);
    const stranger = await harness.services.launch.listAuthorized({
      userId: 'stranger',
      personId: 'person-1',
    });
    expect(stranger.applications.map((row) => row.appCode)).toEqual([
      'meeting',
    ]);
  });

  it('does not treat catalog registration as access', async () => {
    await harness.services.catalog.create(MEETING, 'admin-1');
    const listed = await harness.services.launch.listAuthorized({
      userId: 'user-1',
    });
    expect(listed.applications.map((row) => row.appCode)).toEqual([]);
  });
});
