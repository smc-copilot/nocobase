import { describe, expect, it } from 'vitest';

import {
  HttpHubRegistry,
  hubRegistryFromEnv,
  unconfiguredHubRegistry,
} from '../../server/services/hub-registry.js';

describe('HttpHubRegistry', () => {
  it('sends the bridge key and does not send a session cookie', async () => {
    const calls: { url: string; headers: Headers }[] = [];
    const registry = new HttpHubRegistry({
      baseUrl: 'https://hub.example',
      key: 'bridge-secret',
      fetch: async (input, init) => {
        calls.push({
          url: String(input),
          headers: new Headers(init?.headers),
        });
        return new Response(
          JSON.stringify({
            data: {
              appId: 'meeting',
              status: 'active',
              displayName: 'Meeting',
            },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      },
    });
    const app = await registry.readApp('meeting', 'trace-1');
    expect(app).toMatchObject({ appId: 'meeting', status: 'active' });
    expect(calls[0]?.url).toBe(
      'https://hub.example/api/identityHub/controlBridge/apps/meeting',
    );
    expect(calls[0]?.headers.get('x-identity-hub-control-bridge-key')).toBe(
      'bridge-secret',
    );
    expect(calls[0]?.headers.get('x-request-id')).toBe('trace-1');
    expect(calls[0]?.headers.get('cookie')).toBeNull();
  });

  it('treats a refused bridge credential as permission denied', async () => {
    const registry = new HttpHubRegistry({
      baseUrl: 'https://hub.example',
      key: 'bridge-secret',
      fetch: async () =>
        new Response(
          JSON.stringify({ error: { reason: 'CONTROL_BRIDGE_KEY_REJECTED' } }),
          { status: 403, headers: { 'content-type': 'application/json' } },
        ),
    });
    await expect(registry.readApp('meeting', 'trace-1')).rejects.toMatchObject({
      reason: 'HUB_BRIDGE_REJECTED',
      message: expect.stringContaining('meeting'),
      metadata: {
        appId: 'meeting',
        httpStatus: 403,
        hubReason: 'CONTROL_BRIDGE_KEY_REJECTED',
      },
    });
  });

  it('looks up by appId only and returns a non-active status unchanged', async () => {
    const urls: string[] = [];
    const registry = new HttpHubRegistry({
      baseUrl: 'https://hub.example',
      key: 'bridge-secret',
      fetch: async (input) => {
        const url = String(input);
        urls.push(url);
        expect(new URL(url).search).toBe('');
        return new Response(
          JSON.stringify({
            data: {
              appId: 'meeting/prod',
              status: 'suspended',
              displayName: 'Meeting',
            },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      },
    });
    await expect(registry.readApp('meeting/prod', 'trace-1')).resolves.toEqual({
      appId: 'meeting/prod',
      status: 'suspended',
      displayName: 'Meeting',
      releaseEligible: false,
    });
    expect(urls).toEqual([
      'https://hub.example/api/identityHub/controlBridge/apps/meeting%2Fprod',
    ]);
  });

  it('returns null when the appId is missing', async () => {
    const registry = new HttpHubRegistry({
      baseUrl: 'https://hub.example',
      key: 'bridge-secret',
      fetch: async () => new Response(null, { status: 404 }),
    });
    await expect(registry.readApp('missing', 'trace-1')).resolves.toBeNull();
  });

  it('names the appId and HTTP status when ControlBridge fails', async () => {
    const registry = new HttpHubRegistry({
      baseUrl: 'https://hub.example',
      key: 'bridge-secret',
      fetch: async () => new Response('down', { status: 500 }),
    });
    await expect(registry.readApp('meeting', 'trace-1')).rejects.toMatchObject({
      reason: 'HUB_BRIDGE_UNAVAILABLE',
      message: expect.stringContaining('500'),
      metadata: { appId: 'meeting', httpStatus: 500 },
    });
  });

  it('names the appId when ControlBridge returns an unreadable application', async () => {
    const registry = new HttpHubRegistry({
      baseUrl: 'https://hub.example',
      key: 'bridge-secret',
      fetch: async () =>
        new Response(JSON.stringify({ data: { displayName: 'Meeting' } }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
    });
    await expect(registry.readApp('meeting', 'trace-1')).rejects.toMatchObject({
      reason: 'HUB_BRIDGE_UNAVAILABLE',
      message: expect.stringContaining('meeting'),
      metadata: { appId: 'meeting' },
    });
  });

  it('reads a deployment with the bridge key and registry.read scope', async () => {
    const calls: { url: string; headers: Headers }[] = [];
    const registry = new HttpHubRegistry({
      baseUrl: 'https://hub.example',
      key: 'bridge-secret',
      fetch: async (input, init) => {
        calls.push({
          url: String(input),
          headers: new Headers(init?.headers),
        });
        return new Response(
          JSON.stringify({
            data: {
              deploymentId: 'meeting/prod',
              appId: 'meeting',
              environment: 'prod',
              status: 'active',
              releaseEligible: true,
              allowedHosts: ['host'],
              allowedArtifactSources: ['registry.example/nocobase'],
              identityMode: 'enterprise',
              configProfile: 'default',
            },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      },
    });
    await expect(
      registry.readDeployment('meeting/prod', 'trace-9'),
    ).resolves.toEqual({
      deploymentId: 'meeting/prod',
      appId: 'meeting',
      environment: 'prod',
      status: 'active',
      releaseEligible: true,
      allowedHosts: ['host'],
      allowedArtifactSources: ['registry.example/nocobase'],
      identityMode: 'enterprise',
      configProfile: 'default',
    });
    expect(calls[0]?.url).toBe(
      'https://hub.example/api/identityHub/controlBridge/deployments/meeting%2Fprod',
    );
    expect(calls[0]?.headers.get('x-identity-hub-control-bridge-key')).toBe(
      'bridge-secret',
    );
    expect(calls[0]?.headers.get('x-identity-hub-control-bridge-scope')).toBe(
      'registry.read',
    );
    expect(calls[0]?.headers.get('x-request-id')).toBe('trace-9');
    expect(calls[0]?.headers.get('cookie')).toBeNull();
  });

  it('returns null when the deployment is missing', async () => {
    const registry = new HttpHubRegistry({
      baseUrl: 'https://hub.example',
      key: 'bridge-secret',
      fetch: async () => new Response(null, { status: 404 }),
    });
    await expect(
      registry.readDeployment('missing', 'trace-1'),
    ).resolves.toBeNull();
  });

  it('prefers the registry read key and falls back to the legacy bridge key', async () => {
    const seen: string[] = [];
    const fetchImpl: typeof fetch = async (_input, init) => {
      seen.push(
        new Headers(init?.headers).get('x-identity-hub-control-bridge-key') ??
          '',
      );
      return new Response(
        JSON.stringify({
          data: {
            deploymentId: 'meeting-test',
            appId: 'meeting',
            environment: 'test',
            status: 'active',
            releaseEligible: true,
            allowedHosts: ['host'],
            allowedArtifactSources: ['registry.example/nocobase'],
          },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    };
    const preferred = hubRegistryFromEnv(
      {
        ENTERPRISE_DEPLOYMENT_HUB_URL: 'https://hub.example',
        ENTERPRISE_DEPLOYMENT_HUB_REGISTRY_READ_KEY: 'read-key',
        ENTERPRISE_DEPLOYMENT_HUB_BRIDGE_KEY: 'legacy-key',
      },
      fetchImpl,
    );
    await preferred.readDeployment('meeting-test', 'trace-1');
    const legacy = hubRegistryFromEnv(
      {
        ENTERPRISE_DEPLOYMENT_HUB_URL: 'https://hub.example',
        ENTERPRISE_DEPLOYMENT_HUB_BRIDGE_KEY: 'legacy-key',
      },
      fetchImpl,
    );
    await legacy.readDeployment('meeting-test', 'trace-1');
    expect(seen).toEqual(['read-key', 'legacy-key']);
  });

  it('sends the admission key and fails closed when the Hub is down', async () => {
    const seen: { key: string | null; scope: string | null }[] = [];
    const registry = hubRegistryFromEnv(
      {
        ENTERPRISE_DEPLOYMENT_HUB_URL: 'https://hub.example',
        ENTERPRISE_DEPLOYMENT_HUB_REGISTRY_READ_KEY: 'read-key',
        ENTERPRISE_DEPLOYMENT_HUB_ADMISSION_KEY: 'admission-key',
        ENTERPRISE_DEPLOYMENT_HUB_BRIDGE_KEY: 'legacy-key',
      },
      async (_input, init) => {
        const headers = new Headers(init?.headers);
        seen.push({
          key: headers.get('x-identity-hub-control-bridge-key'),
          scope: headers.get('x-identity-hub-control-bridge-scope'),
        });
        return new Response(
          JSON.stringify({
            data: {
              decisionId: 'decision-1',
              deploymentId: 'hub-deploy-1',
              operationId: 'op-1',
              bindingId: 'bind-1',
              releaseId: 'rel-2',
              artifactDigest: 'sha256:abc',
              policyHash: 'policy-a',
              outcome: 'approved',
              expiresAt: '2026-11-30T00:05:00.000Z',
              reason: null,
              checks: [],
            },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      },
    );
    const decision = await registry.evaluateAdmission?.(
      {
        deploymentId: 'hub-deploy-1',
        operationId: 'op-1',
        bindingId: 'bind-1',
        targetReleaseId: 'rel-2',
        policyHash: 'policy-a',
      },
      'trace-1',
    );
    expect(decision?.outcome).toBe('approved');
    expect(seen).toEqual([
      { key: 'admission-key', scope: 'admission.evaluate' },
    ]);
    const down = hubRegistryFromEnv(
      {
        ENTERPRISE_DEPLOYMENT_HUB_URL: 'https://hub.example',
        ENTERPRISE_DEPLOYMENT_HUB_BRIDGE_KEY: 'legacy-key',
      },
      async () => {
        throw new Error('offline');
      },
    );
    await expect(
      down.evaluateAdmission?.(
        {
          deploymentId: 'hub-deploy-1',
          operationId: 'op-1',
          bindingId: 'bind-1',
          targetReleaseId: 'rel-2',
          policyHash: 'policy-a',
        },
        'trace-1',
      ),
    ).rejects.toMatchObject({ reason: 'HUB_BRIDGE_UNAVAILABLE' });
  });

  it('throws when the Hub client is not configured', async () => {
    const registry = unconfiguredHubRegistry();
    await expect(
      registry.readDeployment('meeting-test', 'trace-1'),
    ).rejects.toMatchObject({
      reason: 'HUB_BRIDGE_NOT_CONFIGURED',
    });
    await expect(
      hubRegistryFromEnv({}).readApp('meeting', 'trace-1'),
    ).rejects.toMatchObject({ reason: 'HUB_BRIDGE_NOT_CONFIGURED' });
  });
});
