import { describe, expect, it } from 'vitest';

import { WeKnoraWriteGuard } from '../../server/services/weknora/write-guard.js';
import type { WeKnoraInstanceRecord } from '../../server/services/weknora/instance-store.js';

const instance = (
  patch: Partial<WeKnoraInstanceRecord> = {},
): WeKnoraInstanceRecord =>
  ({
    id: 'inst-1',
    appCode: 'weknora',
    deploymentKey: 'wk-prod',
    apiBaseUrl: 'https://wk.example.com',
    expectedVersion: 'v0.9.0',
    managementEnabled: false,
    platformApiKeyRef: null,
    systemAdminCredentialRef: null,
    tenantOperatorCredentialRefs: [],
    sourceTenantKeyRefs: [],
    accountControlMode: 'observe',
    catalogAppTypeSnapshot: 'weknora',
    casdoorAppKeySnapshot: null,
    writeFrozen: false,
    freezeReason: null,
    revision: 1,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...patch,
  }) as WeKnoraInstanceRecord;

describe('WeKnora write guard', () => {
  it('blocks remote writes when management is disabled without touching Casdoor', () => {
    const guard = new WeKnoraWriteGuard(() => 3);
    expect(() => guard.assertRemoteWriteAllowed(instance())).toThrowError(
      /disabled/i,
    );
    expect(() =>
      guard.assertRemoteWriteAllowed(
        instance({
          managementEnabled: true,
          writeFrozen: true,
          freezeReason: 'APP_TYPE_DRIFT',
        }),
      ),
    ).toThrowError(/frozen/i);
  });

  it('caps concurrent remote write tasks at three per instance', () => {
    const guard = new WeKnoraWriteGuard(() => 3);
    const enabled = instance({ managementEnabled: true });
    const first = guard.beginRemoteWrite(enabled);
    const second = guard.beginRemoteWrite(enabled);
    const third = guard.beginRemoteWrite(enabled);
    expect(guard.inflightCount(enabled.id)).toBe(3);
    expect(() => guard.beginRemoteWrite(enabled)).toThrowError(/3/);
    first.release();
    expect(guard.inflightCount(enabled.id)).toBe(2);
    second.release();
    third.release();
    expect(guard.inflightCount(enabled.id)).toBe(0);
  });
});
