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
              revision: 1,
              writeFrozen: false,
              freezeReason: null,
              catalogAppType: 'weknora',
              casdoorAppKey: 'wk',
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
              checkedAt: null,
              stale: true,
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
    await user.click(
      await screen.findByRole('button', { name: copy.portalWeknoraSave }),
    );
    await waitFor(() => expect(puts).toHaveLength(1));
    expect(JSON.stringify(puts[0])).not.toMatch(/sk-|password|Bearer /i);
    expect((puts[0] as { platformApiKeyRef: string }).platformApiKeyRef).toBe(
      'WEKNORA_PLATFORM_API_KEY',
    );
    expect((puts[0] as { managementEnabled: boolean }).managementEnabled).toBe(
      false,
    );
  });
});
