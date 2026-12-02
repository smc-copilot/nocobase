import { fileURLToPath } from 'node:url';

import { createDatabaseTest } from '@nocobase/app-testing/server';
import type { DatabaseManager } from '@nocobase/db';
import { expect } from 'vitest';

import { InMemoryOutboxPublisher } from '../../server/outbox.js';
import { HubRuntime } from '../../server/runtime.js';
import {
  createIdentityHubServices,
  type IdentityHubServices,
} from '../../server/services/create.js';
import { clearDatabaseEnv } from '../helpers/clear-db-env.js';

clearDatabaseEnv();

const test = createDatabaseTest({
  migrations: [
    {
      packageName: '@nocobase/app-plugin-identity-hub',
      directory: fileURLToPath(
        new URL('../../database/migrations', import.meta.url),
      ),
    },
  ],
});

function hub(database: DatabaseManager): IdentityHubServices {
  return createIdentityHubServices(
    new HubRuntime(
      database,
      new InMemoryOutboxPublisher(),
      () => new Date('2026-12-02T00:00:00.000Z'),
    ),
  );
}

test('registers a manifest, role, assignment and policy without treating membership as a role', async ({
  database,
}) => {
  const services = hub(database);
  await services.apps.register({
    appId: 'meeting',
    displayName: 'Meeting',
    packageName: '@nocobase/app-meeting',
  });
  const deployment = await services.deployments.create({
    appId: 'meeting',
    environment: 'prod',
    publicOrigin: 'https://meeting.example',
  });
  const person = await services.persons.create({ displayName: 'Ada' });
  await services.memberships.grant({
    personId: person.personId,
    deploymentId: deployment.deploymentId,
    status: 'active',
  });
  const manifest = await services.iam.registerManifest({
    appId: 'meeting',
    packageName: '@nocobase/app-meeting',
    appVersion: '0.1.0',
    manifestVersion: 1,
    permissions: [
      {
        resource: 'records',
        name: 'Records',
        actions: [{ key: 'read', name: 'Read' }],
      },
    ],
  });
  expect(manifest.digest).toMatch(/^[a-f0-9]{64}$/u);
  await expect(
    services.iam.createRole('meeting', {
      roleKey: 'root',
      displayName: 'Root',
      permissions: [{ resourceKey: 'records', actionKey: 'read' }],
    }),
  ).rejects.toMatchObject({ reason: 'IDENTITY_HUB_ROLE_ROOT_FORBIDDEN' });
  const role = await services.iam.createRole('meeting', {
    roleKey: 'viewer',
    displayName: 'Viewer',
    permissions: [{ resourceKey: 'records', actionKey: 'read' }],
  });
  expect(role.permissions).toHaveLength(1);
  const assignment = await services.iam.assign('meeting', {
    roleKey: 'viewer',
    subjectType: 'person',
    subjectId: person.personId,
  });
  expect(assignment.status).toBe('active');
  const again = await services.iam.assign('meeting', {
    roleKey: 'viewer',
    subjectType: 'person',
    subjectId: person.personId,
  });
  expect(again.assignmentId).toBe(assignment.assignmentId);
  const published = await services.iam.publishPolicy('meeting', {
    deploymentId: deployment.deploymentId,
  });
  expect(published.policies).toHaveLength(1);
  expect(published.deliveries[0]?.status).toBe('pending');
  const authorized = await services.iam.authorizedApps(person.personId);
  expect(authorized.map((item) => item.appId)).toEqual(['meeting']);
  await services.iam.acknowledge({
    deploymentId: deployment.deploymentId,
    policyRevision: published.policies[0]!.policyRevision,
    policyDigest: published.policies[0]!.policyDigest,
    status: 'acknowledged',
  });
  const sync = await services.iam.syncStatus(deployment.deploymentId);
  expect(sync.delivery?.status).toBe('acknowledged');
});

test('refuses to register the legacy Identity Hub id as a second app', async ({
  database,
}) => {
  const services = hub(database);
  await expect(
    services.apps.register({
      appId: 'identity-center',
      displayName: 'Legacy',
    }),
  ).rejects.toMatchObject({ reason: 'IDENTITY_HUB_APP_ID_RENAMED' });
});
