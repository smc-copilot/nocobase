import { describe, expect, it } from 'vitest';

import {
  locatorFromStoredHash,
  requestDigest,
  sameInitRequest,
} from '../../server/services/member-initialization/request-hash.js';

const payload = {
  mode: 'resourcesOnly' as const,
  casdoorUserId: 'smartcore/alice',
  templates: [] as string[],
};

describe('initialization request hash', () => {
  it('stores a SHA-256 digest and still compares legacy JSON locators', () => {
    const digest = requestDigest(payload);
    expect(digest).toMatch(/^[a-f0-9]{64}$/u);
    expect(sameInitRequest(digest, payload)).toBe(true);
    const legacy = JSON.stringify(payload);
    expect(sameInitRequest(legacy, payload)).toBe(true);
    expect(locatorFromStoredHash(legacy)).toBe('smartcore/alice');
    expect(locatorFromStoredHash(digest)).toBe('');
    expect(
      sameInitRequest(digest, { ...payload, casdoorUserId: 'smartcore/bob' }),
    ).toBe(false);
  });
});
