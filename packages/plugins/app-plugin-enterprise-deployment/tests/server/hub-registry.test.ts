import { describe, expect, it } from 'vitest';

import { HttpHubRegistry } from '../../server/services/hub-registry.js';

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
});
