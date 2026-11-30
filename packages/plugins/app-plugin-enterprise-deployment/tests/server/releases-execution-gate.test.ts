import { fileURLToPath } from 'node:url';

import { createDatabaseTest } from '@nocobase/app-testing/server';
import {
  SYSTEM_CALLER,
  type Releases,
} from '@nocobase/app-plugin-releases/server';
import { expect, test as vitest } from 'vitest';

import { releasesPortFromReleases } from '../../server/services/releases-adapter.js';
import {
  buildExecutor,
  hub,
  scriptedReleases,
  seedExecution,
} from '../helpers/execution-fixture.js';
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

test('admission rejection does not call Releases', async ({ database }) => {
  await seedExecution(database);
  const script = scriptedReleases();
  const view = await buildExecutor(database, {
    ...script,
    hub: hub(() => 'rejected'),
  }).execute('op-1');
  expect(view.state).toBe('failed');
  expect(view.error?.reason).toBe('ADMISSION_REJECTED');
  expect(script.calls.deploy).toHaveLength(0);
});

test('an unreachable Hub fails closed before Releases', async ({
  database,
}) => {
  await seedExecution(database);
  const script = scriptedReleases();
  const view = await buildExecutor(database, {
    ...script,
    hub: hub(() => 'down'),
  }).execute('op-1');
  expect(view.state).toBe('failed');
  expect(view.error?.reason).toBe('HUB_BRIDGE_UNAVAILABLE');
  expect(script.calls.deploy).toHaveLength(0);
});

test('a caller without operate is denied before Releases', async ({
  database,
}) => {
  await seedExecution(database);
  const script = scriptedReleases();
  const view = await buildExecutor(database, {
    ...script,
    allow: false,
  }).execute('op-1');
  expect(view.state).toBe('failed');
  expect(view.error?.reason).toBe('PERMISSION_DENIED');
  expect(script.calls.deploy).toHaveLength(0);
});

vitest('lifecycle calls use the acting user', async () => {
  const seen: Array<{ userId: string | null; kind: string }> = [];
  const releases = {
    async callerForUser(userId: string) {
      return { userId, kind: 'human' as const, permissions: {} };
    },
    system: SYSTEM_CALLER,
    releases: {
      async deploy(caller: { userId: string | null; kind: string }) {
        seen.push(caller);
        return {
          id: 'dep-1',
          appId: 'meeting-prod',
          releaseId: 'rel-2',
          status: 'succeeded' as const,
          requestId: null,
          error: null,
        };
      },
    },
  };
  const port = releasesPortFromReleases(releases as unknown as Releases);
  await port.deploy?.({
    userId: 'publisher-1',
    appId: 'meeting-prod',
    releaseId: 'rel-2',
    idempotencyKey: 'op-1',
  });
  expect(seen[0]).toMatchObject({ userId: 'publisher-1', kind: 'human' });
  expect(seen[0]).not.toBe(SYSTEM_CALLER);
});
