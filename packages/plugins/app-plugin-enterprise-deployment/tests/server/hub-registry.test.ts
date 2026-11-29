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
      fetch: async () => new Response('no', { status: 403 }),
    });
    await expect(registry.readApp('meeting', 'trace-1')).rejects.toMatchObject({
      reason: 'HUB_BRIDGE_REJECTED',
    });
  });
});
