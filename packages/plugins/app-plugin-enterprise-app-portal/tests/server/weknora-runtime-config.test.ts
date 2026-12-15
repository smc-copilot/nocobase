import { describe, expect, it } from 'vitest';

import { resolveWeKnoraRuntime } from '../../server/services/weknora/runtime-config.js';
import { assertApprovedPlatformKeyRef } from '../../server/services/weknora/credentials.js';

describe('WeKnora independent runtime config', () => {
  it('defaults to a 15s remote timeout, HTTPS, empty allowlist, and max 3 writes', () => {
    const runtime = resolveWeKnoraRuntime({});
    expect(runtime.remoteTimeoutMs).toBe(15_000);
    expect(runtime.maxWriteTasksPerInstance).toBe(3);
    expect(runtime.apiAllowHttp).toBe(false);
    expect(runtime.apiAllowPrivateDns).toBe(false);
    expect(runtime.apiHostAllowlist).toEqual([]);
    expect(runtime.platformApiKeyRefs).toEqual([]);
  });

  it('clamps timeout to 3–60s and write concurrency to 1–3', () => {
    expect(
      resolveWeKnoraRuntime({
        weknora: { remoteTimeoutMs: 500, maxWriteTasksPerInstance: 99 },
      }).remoteTimeoutMs,
    ).toBe(3_000);
    expect(
      resolveWeKnoraRuntime({
        weknora: { remoteTimeoutMs: 90_000, maxWriteTasksPerInstance: 99 },
      }).maxWriteTasksPerInstance,
    ).toBe(3);
    expect(
      resolveWeKnoraRuntime({
        weknora: { remoteTimeoutMs: 90_000 },
      }).remoteTimeoutMs,
    ).toBe(60_000);
  });

  it('rejects credential refs that are not declared in runtime config', () => {
    const runtime = resolveWeKnoraRuntime({
      weknora: { platformApiKeyRefs: ['WEKNORA_PLATFORM_API_KEY'] },
    });
    expect(
      assertApprovedPlatformKeyRef(runtime, 'WEKNORA_PLATFORM_API_KEY'),
    ).toBe('WEKNORA_PLATFORM_API_KEY');
    expect(() =>
      assertApprovedPlatformKeyRef(runtime, 'UNRESTRICTED_ENV'),
    ).toThrowError(/not in the approved runtime list/i);
  });
});
