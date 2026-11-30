import { fileURLToPath } from 'node:url';

import { createDatabaseTest } from '@nocobase/app-testing/server';
import { expect } from 'vitest';

import { EnterpriseDeploymentService } from '../../server/services/enterprise-deployment.js';
import type {
  HubRegistryPort,
  ReleasesPort,
} from '../../server/services/ports.js';
import '../helpers/clear-db-env.js';

const test = createDatabaseTest({
  migrations: [
    {
      packageName: '@nocobase/app-plugin-enterprise-deployment',
      directory: fileURLToPath(
        new URL('../../database/migrations', import.meta.url),
      ),
    },
  ],
});

const actor = { actorId: 'user-1' };

const namedStatuses = [
  ['draft', 'LOGICAL_APP_DRAFT', 'draft'],
  ['validating', 'LOGICAL_APP_VALIDATING', 'validating'],
  ['rejected', 'LOGICAL_APP_REJECTED', 'rejected'],
  ['suspended', 'LOGICAL_APP_SUSPENDED', 'suspended'],
  ['retiring', 'LOGICAL_APP_RETIRING', 'retiring'],
  ['retired', 'LOGICAL_APP_RETIRED', 'retired'],
] as const;

test('rejects every non-active Hub status with a distinct reason and writes nothing', async ({
  database,
}) => {
  let status = 'draft';
  const lookedUp: string[] = [];
  let allocations = 0;
  const releases: ReleasesPort = {
    async findEnvironment(environmentId) {
      return environmentId === 'env-test'
        ? { id: environmentId, driver: 'host' }
        : null;
    },
    async findReleaseApp() {
      return null;
    },
    async allocateReleaseApp(input) {
      allocations += 1;
      return {
        id: `rel-${input.logicalAppId}`,
        environmentId: input.environmentId,
        name: input.logicalAppId,
      };
    },
  };
  const hub: HubRegistryPort = {
    configured: true,
    async readApp(appId) {
      lookedUp.push(appId);
      if (appId === 'missing') return null;
      return {
        appId,
        status,
        displayName: 'Meeting',
        releaseEligible: true,
      };
    },
    async readDeployment() {
      return {
        deploymentId: 'meeting-test',
        appId: 'meeting',
        environment: 'test',
        status: 'active',
        releaseEligible: true,
        allowedHosts: ['host'],
        allowedArtifactSources: ['registry.example/nocobase'],
      };
    },
  };
  const service = new EnterpriseDeploymentService({
    database,
    releases,
    hub,
    environmentMap: { 'env-test': 'test' },
  });
  const input = {
    appId: 'meeting',
    environmentId: 'env-test',
    identityMode: 'enterprise' as const,
    publicBaseUrl: 'https://meeting.example',
    hubDeploymentId: 'meeting-test',
  };
  const messages: string[] = [];

  for (const [next, reason, word] of namedStatuses) {
    status = next;
    const error = await service
      .createBinding(actor, input, `reject-${next}`)
      .then(() => {
        throw new Error(`expected ${next} to be rejected`);
      })
      .catch((caught: unknown) => caught);
    expect(error).toMatchObject({
      reason,
      metadata: { appId: 'meeting', status: next },
    });
    const message = error instanceof Error ? error.message : '';
    expect(message.toLowerCase()).toContain(word);
    messages.push(message);
  }

  status = 'paused';
  const unknown = await service
    .createBinding(actor, input, 'reject-paused')
    .then(() => {
      throw new Error('expected paused to be rejected');
    })
    .catch((caught: unknown) => caught);
  expect(unknown).toMatchObject({
    reason: 'LOGICAL_APP_NOT_ACTIVE',
    metadata: { appId: 'meeting', status: 'paused' },
  });
  const unknownMessage = unknown instanceof Error ? unknown.message : '';
  expect(unknownMessage).toContain('paused');
  messages.push(unknownMessage);
  expect(new Set(messages).size).toBe(messages.length);

  const missing = await service
    .createBinding(actor, { ...input, appId: 'missing' }, 'reject-missing')
    .then(() => {
      throw new Error('expected a missing app to be rejected');
    })
    .catch((caught: unknown) => caught);
  expect(missing).toMatchObject({
    reason: 'LOGICAL_APP_NOT_FOUND',
    metadata: { appId: 'missing' },
  });

  expect(allocations).toBe(0);
  expect(
    lookedUp.every((appId) => appId === 'meeting' || appId === 'missing'),
  ).toBe(true);
  const bindings = await database
    .connection()
    .query.selectFrom('enterpriseDeploymentBindings')
    .selectAll()
    .execute();
  expect(bindings).toEqual([]);

  status = 'active';
  const created = await service.createBinding(actor, input, 'accept-active');
  expect(created.externalRefs).toMatchObject({
    logicalAppValidation: 'hub',
    hubDeploymentId: 'meeting-test',
  });
  const binding = await service.getBinding(created.bindingId);
  expect(binding.hubDeploymentId).toBe('meeting-test');
  expect(binding.hubEnvironment).toBe('test');
  expect(binding.hubPolicySnapshot).toMatchObject({
    appId: 'meeting',
    environment: 'test',
    releaseEligible: true,
    hostScopeId: 'host',
  });
  expect(allocations).toBe(1);
});
