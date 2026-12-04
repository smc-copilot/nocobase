import { describe, expect, it } from 'vitest';

import {
  evaluateFreeze,
  identityFingerprint,
  occupiedTargetsOf,
} from '../../server/services/weknora/identity.js';
import { formatWeKnoraApiBaseUrl } from '../../server/services/weknora/url-guard.js';
import { normalizeProbeTenantId } from '../../server/services/weknora/probe-tenant.js';

const candidate = {
  appType: 'weknora',
  casdoorAppKey: 'wk',
  deploymentKey: 'wk-prod',
  normalizedTarget: 'https://wk.example.com',
  fingerprint: 'fp-new',
  platformApiKeyRef: 'WEKNORA_PLATFORM_API_KEY',
  systemAdminCredentialRef: null,
  tenantOperatorCredentialRefs: [] as string[],
  sourceTenantKeyRefs: [] as string[],
  probeTenantId: null,
};

const confirmed = {
  ...candidate,
  fingerprint: 'fp-old',
  confirmationMethod: 'administratorRegistration' as const,
  confirmedAt: '2026-12-03T00:00:00.000Z',
  confirmedBy: null,
  reason: 'registered',
  evidenceSummary: 'adopt',
};

describe('WeKnora identity and probe space (isolation)', () => {
  it('keeps confirmed identity when the catalog mapping drifts', () => {
    const freeze = evaluateFreeze({
      catalogMissing: false,
      catalogAppType: 'weknora',
      catalogCasdoorAppKey: 'other',
      confirmed,
      candidate: {
        ...candidate,
        casdoorAppKey: 'other',
        fingerprint: 'fp-new',
      },
      identityNeedsConfirmation: false,
      persistedWriteFrozen: false,
      persistedFreezeReason: null,
    });
    expect(freeze.writeFrozen).toBe(true);
    expect(freeze.freezeReason).toBe('CASDOOR_MAPPING_DRIFT');
    expect(freeze.identityNeedsConfirmation).toBe(true);
  });

  it('freezes mount-path changes on the same host without rebuilding the confirmed snapshot', () => {
    const freeze = evaluateFreeze({
      catalogMissing: false,
      catalogAppType: 'weknora',
      catalogCasdoorAppKey: 'wk',
      confirmed,
      candidate: {
        ...candidate,
        normalizedTarget: 'https://wk.example.com/team-b',
        fingerprint: 'fp-new',
      },
      identityNeedsConfirmation: false,
      persistedWriteFrozen: false,
      persistedFreezeReason: null,
    });
    expect(freeze.writeFrozen).toBe(true);
    expect(freeze.freezeReason).toBe('DEPLOYMENT_IDENTITY_DRIFT');
    expect(confirmed.normalizedTarget).toBe('https://wk.example.com');
  });

  it('occupies both confirmed and candidate targets during A-to-B transition', () => {
    expect(
      occupiedTargetsOf({
        apiBaseUrl: 'https://wk.example.com/team-b',
        confirmedNormalizedTarget: 'https://wk.example.com',
      }),
    ).toEqual(['https://wk.example.com/team-b', 'https://wk.example.com']);
  });

  it('stores probeTenantId as an opaque numeric string, not a JavaScript number', () => {
    expect(normalizeProbeTenantId('42')).toBe('42');
    expect(normalizeProbeTenantId(null)).toBeNull();
    expect(() => normalizeProbeTenantId('0')).toThrow(/probeTenantId/i);
    expect(() => normalizeProbeTenantId('1.5')).toThrow(/probeTenantId/i);
    expect(
      typeof identityFingerprint({
        appType: 'weknora',
        casdoorAppKey: null,
        deploymentKey: 'wk-prod',
        normalizedTarget: 'https://wk.example.com',
        platformApiKeyRef: null,
        systemAdminCredentialRef: null,
        tenantOperatorCredentialRefs: [],
        sourceTenantKeyRefs: [],
        probeTenantId: '42',
        operatorSpaceIds: [],
        sourceSpaceIds: [],
      }),
    ).toBe('string');
  });

  it('uses the same URL form for uniqueness, identity, and request prefix', () => {
    const withApi = new URL('https://wk.example.com/api/v1');
    const withMount = new URL('https://wk.example.com/team-a/api/v1');
    expect(formatWeKnoraApiBaseUrl(withApi)).toBe('https://wk.example.com');
    expect(formatWeKnoraApiBaseUrl(withMount)).toBe(
      'https://wk.example.com/team-a',
    );
  });
});
