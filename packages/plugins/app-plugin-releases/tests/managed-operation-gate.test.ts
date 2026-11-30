import { describe, expect, it } from 'vitest';

import type { ReleasesManagedOperationGate } from '../server/tokens.js';
import { createHarness } from './harness.js';

describe('managed operation gate', () => {
  async function open(gate: ReleasesManagedOperationGate) {
    const harness = await createHarness({ managedOperationGate: gate });
    await harness.environment({
      id: 'preview',
      name: 'Preview',
      driver: 'fake',
    });
    const admin = await harness.as('admin', 'admin');
    await harness.services.releases.createApp(admin, {
      id: 'shop',
      name: 'Shop',
      environmentId: 'preview',
    });
    return { harness, admin };
  }

  it('rejects a direct lifecycle call when the gate denies it', async () => {
    const calls: string[] = [];
    const { harness, admin } = await open({
      async assertAllowed(input) {
        calls.push(input.action);
        const error = new Error('operation required');
        Object.assign(error, {
          reason: 'ENTERPRISE_DEPLOYMENT_OPERATION_REQUIRED',
        });
        throw error;
      },
    });
    try {
      await expect(
        harness.services.releases.deploy(admin, 'shop', { releaseId: 'rel-1' }),
      ).rejects.toMatchObject({
        reason: 'ENTERPRISE_DEPLOYMENT_OPERATION_REQUIRED',
      });
      await expect(
        harness.services.releases.rollback(admin, 'shop', {
          deploymentId: 'dep-1',
        }),
      ).rejects.toMatchObject({
        reason: 'ENTERPRISE_DEPLOYMENT_OPERATION_REQUIRED',
      });
      await expect(
        harness.services.releases.start(admin, 'shop'),
      ).rejects.toMatchObject({
        reason: 'ENTERPRISE_DEPLOYMENT_OPERATION_REQUIRED',
      });
      await expect(
        harness.services.releases.stop(admin, 'shop'),
      ).rejects.toMatchObject({
        reason: 'ENTERPRISE_DEPLOYMENT_OPERATION_REQUIRED',
      });
      await expect(
        harness.services.releases.restart(admin, 'shop'),
      ).rejects.toMatchObject({
        reason: 'ENTERPRISE_DEPLOYMENT_OPERATION_REQUIRED',
      });
      await expect(
        harness.services.releases.startApprovedDeployment(
          admin,
          'shop',
          'rel-1',
          { kind: 'deploy' },
        ),
      ).rejects.toMatchObject({
        reason: 'ENTERPRISE_DEPLOYMENT_OPERATION_REQUIRED',
      });
      expect(calls).toEqual([
        'deploy',
        'rollback',
        'start',
        'stop',
        'restart',
        'deploy',
      ]);
    } finally {
      await harness.close();
    }
  });

  it('keeps the native error when the gate allows the call', async () => {
    const calls: string[] = [];
    const { harness, admin } = await open({
      async assertAllowed(input) {
        calls.push(`${input.action}:${input.releaseId ?? ''}`);
      },
    });
    try {
      await expect(
        harness.services.releases.deploy(admin, 'shop', { releaseId: 'rel-1' }),
      ).rejects.toMatchObject({ reason: 'RELEASE_NOT_FOUND' });
      expect(calls).toEqual(['deploy:rel-1']);
    } finally {
      await harness.close();
    }
  });
});
