import { fileURLToPath } from 'node:url';

import { createDatabaseTest } from '@nocobase/app-testing/server';
import type { DatabaseManager } from '@nocobase/db';
import { expect } from 'vitest';

import { NoopOutboxPublisher } from '../../server/outbox.js';
import { HubRuntime } from '../../server/runtime.js';
import type { DeploymentService } from '../../server/services/apps.js';
import { DeploymentResolveService } from '../../server/services/resolve.js';
import { tables } from '../../server/tables.js';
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

const now = new Date('2026-11-29T12:00:00.000Z');

test('membership status reports disabled, expired, missing, and inactive deployments', async ({
  database,
}) => {
  await database
    .connection()
    .query.insertInto(tables.persons)
    .values({
      personId: 'person-active',
      employeeNo: null,
      username: null,
      displayName: 'Ada',
      email: null,
      mobile: null,
      organizationId: null,
      departmentId: null,
      status: 'active',
      version: 3,
      sourceAuthority: null,
      disabledAt: null,
      createdAt: now,
      updatedAt: now,
    })
    .execute();
  await database
    .connection()
    .query.insertInto(tables.persons)
    .values({
      personId: 'person-disabled',
      employeeNo: null,
      username: null,
      displayName: 'Bea',
      email: null,
      mobile: null,
      organizationId: null,
      departmentId: null,
      status: 'disabled',
      version: 2,
      sourceAuthority: null,
      disabledAt: now,
      createdAt: now,
      updatedAt: now,
    })
    .execute();
  await database
    .connection()
    .query.insertInto(tables.memberships)
    .values({
      membershipId: 'membership-active',
      personId: 'person-active',
      deploymentId: 'meeting-dev',
      status: 'active',
      source: 'manual',
      validFrom: null,
      validTo: null,
      revision: 5,
      reason: null,
      createdBy: null,
      updatedBy: null,
      createdAt: now,
      updatedAt: now,
    })
    .execute();
  await database
    .connection()
    .query.insertInto(tables.memberships)
    .values({
      membershipId: 'membership-expired',
      personId: 'person-disabled',
      deploymentId: 'meeting-dev',
      status: 'active',
      source: 'manual',
      validFrom: null,
      validTo: new Date('2026-11-01T00:00:00.000Z'),
      revision: 4,
      reason: null,
      createdBy: null,
      updatedBy: null,
      createdAt: now,
      updatedAt: now,
    })
    .execute();

  const active = await status(database, 'active');
  expect(active).toEqual([
    {
      personId: 'person-active',
      personStatus: 'active',
      membershipStatus: 'active',
      personVersion: 3,
      membershipRevision: 5,
    },
    {
      personId: 'person-disabled',
      personStatus: 'disabled',
      membershipStatus: 'expired',
      personVersion: 2,
      membershipRevision: 4,
    },
    {
      personId: 'person-missing',
      personStatus: 'unknown',
      membershipStatus: 'none',
      personVersion: 0,
      membershipRevision: 0,
    },
  ]);

  const disabledDeployment = await status(database, 'disabled');
  expect(disabledDeployment[0]?.membershipStatus).toBe('revoked');
});

function status(
  database: DatabaseManager,
  deploymentStatus: 'active' | 'disabled',
) {
  const service = new DeploymentResolveService(
    new HubRuntime(database, new NoopOutboxPublisher(), () => now),
    null as never,
    null as never,
    {
      get: async () => ({ status: deploymentStatus }),
    } as unknown as DeploymentService,
    null as never,
  );
  return service.membershipStatus('meeting-dev', [
    'person-active',
    'person-disabled',
    'person-missing',
  ]);
}
