import { apiClientToken } from '@nocobase/app-client';
import {
  AuthorizationClient,
  authorizationClientToken,
} from '@nocobase/app-plugin-authorization/client';
import { answerApi, renderWithApp } from '@nocobase/app-testing/client';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import packageMetadata from '../../package.json' with { type: 'json' };
import enUS from '../../client/locales/en-US.js';
import PortalWeknoraPage from '../../client/pages/settings/portal-weknora.js';
import {
  buildInstanceConfigBody,
  emptyWeKnoraDraft,
  hasOverallHealthyFlag,
  isDraftDirty,
  readApplications,
} from '../../client/pages/settings/portal-weknora-model.js';

const copy = enUS.settings;

describe('WeKnora instance settings model', () => {
  it('never treats an overall healthy flag as displayable', () => {
    expect(hasOverallHealthyFlag({ checks: [] })).toBe(false);
    expect(hasOverallHealthyFlag({ healthy: true, checks: [] })).toBe(true);
    expect(hasOverallHealthyFlag({ overallHealthy: true })).toBe(true);
    expect(hasOverallHealthyFlag({ status: 'healthy' })).toBe(true);
  });

  it('sends only credential reference names, never secret values', () => {
    const body = buildInstanceConfigBody(
      {
        ...emptyWeKnoraDraft,
        deploymentKey: 'wk-prod',
        apiBaseUrl: 'https://wk.example.com',
        platformApiKeyRef: 'WEKNORA_PLATFORM_API_KEY',
      },
      null,
    );
    expect(body.platformApiKeyRef).toBe('WEKNORA_PLATFORM_API_KEY');
    expect(JSON.stringify(body)).not.toContain('sk-');
    expect(body.managementEnabled).toBe(false);
  });

  it('reads catalog WeKnora applications without inventing a second catalog', () => {
    expect(
      readApplications({
        data: [
          { appCode: 'weknora', name: 'WeKnora', adopted: false },
          { name: 'missing-code' },
        ],
      }).map((row) => row.appCode),
    ).toEqual(['weknora']);
  });

  it('omits unchanged fields so a version-only save cannot wipe refs', () => {
    const saved = {
      appCode: 'weknora',
      instanceId: 'inst-1',
      deploymentKey: 'wk-prod',
      apiBaseUrl: 'https://wk.example.com',
      expectedVersion: 'v0.9.0',
      managementEnabled: false,
      platformApiKeyRef: 'WEKNORA_PLATFORM_API_KEY',
      systemAdminCredentialRef: 'weknora-sysadmin',
      tenantOperatorCredentialRefs: ['wk-operator'],
      sourceTenantKeyRefs: ['wk-source'],
      accountControlMode: 'observe' as const,
      probeTenantId: '42',
      revision: 1,
      writeFrozen: false,
      freezeReason: null,
      catalogState: 'current',
      catalogAppType: 'weknora',
      casdoorAppKey: 'wk',
      confirmedIdentity: null,
      candidateIdentity: null,
      availableCredentialRefs: {
        platformApiKeyRefs: ['WEKNORA_PLATFORM_API_KEY'],
        systemAdminCredentialRefs: ['weknora-sysadmin'],
        tenantOperatorCredentialRefs: ['wk-operator'],
        sourceTenantKeyRefs: ['wk-source'],
      },
    };
    const body = buildInstanceConfigBody(
      {
        ...emptyWeKnoraDraft,
        deploymentKey: 'wk-prod',
        apiBaseUrl: 'https://wk.example.com',
        expectedVersion: 'v0.9.1',
        platformApiKeyRef: 'WEKNORA_PLATFORM_API_KEY',
        systemAdminCredentialRef: 'weknora-sysadmin',
        tenantOperatorCredentialRef: 'wk-operator',
        probeTenantId: '42',
      },
      saved,
    );
    expect(body).toEqual({ revision: 1, expectedVersion: 'v0.9.1' });
    expect(
      isDraftDirty(
        {
          ...emptyWeKnoraDraft,
          deploymentKey: 'wk-prod',
          apiBaseUrl: 'https://wk.example.com',
          expectedVersion: 'v0.9.1',
          platformApiKeyRef: 'WEKNORA_PLATFORM_API_KEY',
          systemAdminCredentialRef: 'weknora-sysadmin',
          tenantOperatorCredentialRef: 'wk-operator',
          probeTenantId: '42',
        },
        saved,
      ),
    ).toBe(true);
  });
});

describe('WeKnora instance settings page', () => {
  it('lists WeKnora applications and hides secrets on save (isolation)', async () => {
    const user = userEvent.setup();
    const puts: unknown[] = [];
    await renderWithApp(<PortalWeknoraPage />, {
      namespace: packageMetadata.name,
      namespaces: { [packageMetadata.name]: enUS },
      fetch: answerApi(async ({ method, path, json }) => {
        if (path === 'authorization/permissions') {
          return { data: { unrestricted: true, permissions: [] } };
        }
        if (path === 'enterpriseAppPortal/weknora/applications') {
          return {
            data: [
              {
                appCode: 'weknora',
                name: 'WeKnora',
                appType: 'weknora',
                casdoorAppKey: 'wk',
                enabled: true,
                adopted: true,
                managementEnabled: false,
                writeFrozen: false,
                freezeReason: null,
                deploymentKey: 'wk-prod',
                expectedVersion: 'v0.9.0',
                lastCheckedAt: null,
                instanceId: 'inst-1',
              },
            ],
          };
        }
        if (
          path ===
          'enterpriseAppPortal/weknora/applications/weknora/instanceConfig'
        ) {
          if (method === 'PUT') {
            puts.push(json);
            return {
              data: {
                appCode: 'weknora',
                instanceId: 'inst-1',
                deploymentKey: 'wk-prod',
                apiBaseUrl: 'https://wk.example.com',
                expectedVersion: 'v0.9.0',
                managementEnabled: false,
                platformApiKeyRef: 'WEKNORA_PLATFORM_API_KEY',
                systemAdminCredentialRef: null,
                tenantOperatorCredentialRefs: [],
                sourceTenantKeyRefs: [],
                accountControlMode: 'observe',
                revision: 2,
                writeFrozen: false,
                freezeReason: null,
                catalogAppType: 'weknora',
                casdoorAppKey: 'wk',
                probeTenantId: null,
                catalogState: 'current',
                confirmedIdentity: null,
                candidateIdentity: null,
                availableCredentialRefs: {
                  platformApiKeyRefs: ['WEKNORA_PLATFORM_API_KEY'],
                  systemAdminCredentialRefs: ['weknora-sysadmin'],
                  tenantOperatorCredentialRefs: [],
                  sourceTenantKeyRefs: [],
                },
              },
            };
          }
          return {
            data: {
              appCode: 'weknora',
              instanceId: 'inst-1',
              deploymentKey: 'wk-prod',
              apiBaseUrl: 'https://wk.example.com',
              expectedVersion: 'v0.9.0',
              managementEnabled: false,
              platformApiKeyRef: 'WEKNORA_PLATFORM_API_KEY',
              systemAdminCredentialRef: null,
              tenantOperatorCredentialRefs: [],
              sourceTenantKeyRefs: [],
              accountControlMode: 'observe',
              probeTenantId: null,
              revision: 1,
              writeFrozen: false,
              freezeReason: null,
              catalogAppType: 'weknora',
              catalogState: 'current',
              casdoorAppKey: 'wk',
              confirmedIdentity: null,
              candidateIdentity: null,
              availableCredentialRefs: {
                platformApiKeyRefs: ['WEKNORA_PLATFORM_API_KEY'],
                systemAdminCredentialRefs: ['weknora-sysadmin'],
                tenantOperatorCredentialRefs: [],
                sourceTenantKeyRefs: [],
              },
            },
          };
        }
        if (
          path ===
          'enterpriseAppPortal/weknora/applications/weknora/capabilities'
        ) {
          return {
            data: {
              checkId: null,
              currentness: 'absent',
              stale: true,
              staleReasons: ['absent'],
              checkedAt: null,
              configRevision: null,
              currentConfigRevision: 1,
              probeTenantId: null,
              unknownTreatedAsNotPassed: true,
              checks: [],
            },
          };
        }
        return new Response(null, { status: 404 });
      }),
      services: (app) => {
        app.container.singleton(
          authorizationClientToken,
          (resolver) =>
            new AuthorizationClient(resolver.resolve(apiClientToken)),
        );
      },
    });

    expect(
      await screen.findByRole('heading', { name: copy.portalWeknora }),
    ).toBeInTheDocument();
    await user.click(await screen.findByRole('button', { name: 'WeKnora' }));
    expect(await screen.findByText(copy.portalWeknoraChecksHint)).toBeVisible();
    expect(screen.queryByText('Healthy')).not.toBeInTheDocument();
    expect(screen.queryByText('overallHealthy')).not.toBeInTheDocument();
    expect(screen.queryByText('sk-live-secret')).not.toBeInTheDocument();
    const version = await screen.findByDisplayValue('v0.9.0');
    await user.clear(version);
    await user.type(version, 'v0.9.1');
    await user.click(
      await screen.findByRole('button', { name: copy.portalWeknoraSave }),
    );
    await waitFor(() => expect(puts).toHaveLength(1));
    expect(JSON.stringify(puts[0])).not.toMatch(/sk-|password|Bearer /i);
    expect(puts[0]).toEqual({
      revision: 1,
      expectedVersion: 'v0.9.1',
    });
  });

  it('keeps the draft after a 409 and offers reload (isolation)', async () => {
    const user = userEvent.setup();
    await renderWithApp(<PortalWeknoraPage />, {
      namespace: packageMetadata.name,
      namespaces: { [packageMetadata.name]: enUS },
      fetch: answerApi(async ({ method, path }) => {
        if (path === 'authorization/permissions') {
          return { data: { unrestricted: true, permissions: [] } };
        }
        if (path === 'enterpriseAppPortal/weknora/applications') {
          return {
            data: [
              {
                appCode: 'weknora',
                name: 'WeKnora',
                appType: 'weknora',
                casdoorAppKey: 'wk',
                enabled: true,
                adopted: true,
                managementEnabled: false,
                writeFrozen: false,
                freezeReason: null,
                deploymentKey: 'wk-prod',
                expectedVersion: 'v0.9.0',
                lastCheckedAt: null,
                instanceId: 'inst-1',
              },
            ],
          };
        }
        if (
          path ===
          'enterpriseAppPortal/weknora/applications/weknora/instanceConfig'
        ) {
          if (method === 'PUT') {
            return Response.json(
              {
                error: {
                  code: 'STALE_PREVIEW',
                  message: 'Configuration revision is stale',
                },
              },
              { status: 409 },
            );
          }
          return {
            data: {
              appCode: 'weknora',
              instanceId: 'inst-1',
              deploymentKey: 'wk-prod',
              apiBaseUrl: 'https://wk.example.com',
              expectedVersion: 'v0.9.0',
              managementEnabled: false,
              platformApiKeyRef: 'WEKNORA_PLATFORM_API_KEY',
              systemAdminCredentialRef: null,
              tenantOperatorCredentialRefs: [],
              sourceTenantKeyRefs: [],
              accountControlMode: 'observe',
              probeTenantId: null,
              revision: 1,
              writeFrozen: false,
              freezeReason: null,
              catalogAppType: 'weknora',
              catalogState: 'current',
              casdoorAppKey: 'wk',
              confirmedIdentity: null,
              candidateIdentity: null,
              availableCredentialRefs: {
                platformApiKeyRefs: ['WEKNORA_PLATFORM_API_KEY'],
                systemAdminCredentialRefs: ['weknora-sysadmin'],
                tenantOperatorCredentialRefs: [],
                sourceTenantKeyRefs: [],
              },
            },
          };
        }
        if (
          path ===
          'enterpriseAppPortal/weknora/applications/weknora/capabilities'
        ) {
          return {
            data: {
              checkId: null,
              currentness: 'absent',
              stale: true,
              staleReasons: ['absent'],
              checkedAt: null,
              configRevision: null,
              currentConfigRevision: 1,
              probeTenantId: null,
              unknownTreatedAsNotPassed: true,
              checks: [],
            },
          };
        }
        return new Response(null, { status: 404 });
      }),
      services: (app) => {
        app.container.singleton(
          authorizationClientToken,
          (resolver) =>
            new AuthorizationClient(resolver.resolve(apiClientToken)),
        );
      },
    });

    await user.click(await screen.findByRole('button', { name: 'WeKnora' }));
    const version = await screen.findByDisplayValue('v0.9.0');
    await user.clear(version);
    await user.type(version, 'v0.9.1');
    await user.click(
      await screen.findByRole('button', { name: copy.portalWeknoraSave }),
    );
    expect(await screen.findByText(copy.portalWeknoraConflict)).toBeVisible();
    expect(screen.getByDisplayValue('v0.9.1')).toBeVisible();
    expect(
      screen.getByRole('button', { name: copy.portalWeknoraReloadLatest }),
    ).toBeVisible();
  });
});
