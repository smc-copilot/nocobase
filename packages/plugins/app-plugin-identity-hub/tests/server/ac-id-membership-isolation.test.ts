import { readFileSync } from 'node:fs';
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

/**
 * Authorization permission-set and role-assignment tables, logical and physical.
 * The hub test database migrates identity hub tables only.
 */
const PERMISSION_TABLES = [
  'authorizationPermissionSets',
  'authorizationPermissionSetAssignments',
  'authorization_permission_sets',
  'authorization_permission_set_assignments',
  'authorizationRoles',
  'authorizationRoleAssignments',
  'authorization_roles',
  'authorization_role_assignments',
  'permissionSets',
  'permissionSetAssignments',
  'permission_sets',
  'permission_set_assignments',
  'roleAssignments',
  'role_assignments',
  'roles',
  'userRoles',
  'user_roles',
] as const;

const PERMISSION_TABLE_NAME =
  /permission.?set|role.?assignment|^roles$|^user_roles$|^authorization_roles$/i;

function hub(database: DatabaseManager): IdentityHubServices & {
  outbox: InMemoryOutboxPublisher;
} {
  const outbox = new InMemoryOutboxPublisher();
  return {
    outbox,
    ...createIdentityHubServices(new HubRuntime(database, outbox)),
  };
}

test('AC-ID-04 revokes Meeting membership and leaves Portal membership active', async ({
  database,
}) => {
  const services = hub(database);
  const person = await services.persons.create({ displayName: 'Ada' });
  await services.apps.register({
    appId: 'meeting',
    displayName: 'Meeting',
    packageName: '@nocobase/app-meeting',
  });
  await services.apps.register({
    appId: 'enterprise-portal',
    displayName: 'Enterprise Portal',
    packageName: '@superice/app-enterprise-portal',
  });
  const meeting = await services.deployments.create({
    deploymentId: 'meeting-test',
    appId: 'meeting',
    environment: 'test',
  });
  const portal = await services.deployments.create({
    deploymentId: 'portal-test',
    appId: 'enterprise-portal',
    environment: 'test',
  });
  expect(meeting.deploymentId).toBe('meeting-test');
  expect(portal.deploymentId).toBe('portal-test');

  await services.memberships.grant({
    personId: person.personId,
    deploymentId: meeting.deploymentId,
  });
  await services.memberships.grant({
    personId: person.personId,
    deploymentId: portal.deploymentId,
  });

  const revoked = await services.memberships.revoke({
    personId: person.personId,
    deploymentId: meeting.deploymentId,
    reason: 'left Meeting',
  });
  expect(revoked).toMatchObject({
    deploymentId: 'meeting-test',
    status: 'revoked',
    revision: 2,
  });

  const meetingMembership = await services.memberships.find(
    person.personId,
    'meeting-test',
  );
  const portalMembership = await services.memberships.find(
    person.personId,
    'portal-test',
  );
  expect(meetingMembership).toMatchObject({
    deploymentId: 'meeting-test',
    status: 'revoked',
  });
  expect(portalMembership).toMatchObject({
    deploymentId: 'portal-test',
    status: 'active',
    revision: 1,
  });
  expect(
    (await services.memberships.list('portal-test')).items.map(
      (item) => item.status,
    ),
  ).toEqual(['active']);
  expect(
    (await services.memberships.list('meeting-test')).items.map(
      (item) => item.status,
    ),
  ).toEqual(['revoked']);
});

test('AC-ID-05 membership grant writes membership and audit only', async ({
  database,
}) => {
  const services = hub(database);
  const person = await services.persons.create({ displayName: 'Ada' });
  await services.apps.register({
    appId: 'meeting',
    displayName: 'Meeting',
    packageName: '@nocobase/app-meeting',
  });
  await services.apps.register({
    appId: 'enterprise-portal',
    displayName: 'Enterprise Portal',
    packageName: '@superice/app-enterprise-portal',
  });
  await services.deployments.create({
    deploymentId: 'meeting-test',
    appId: 'meeting',
    environment: 'test',
  });
  await services.deployments.create({
    deploymentId: 'portal-test',
    appId: 'enterprise-portal',
    environment: 'test',
  });

  const schemaTables = await tablesInHubSchema(database);
  const permissionTables = schemaTables.filter(
    (table) =>
      !table.tableName.startsWith('identity_hub_') &&
      PERMISSION_TABLE_NAME.test(table.tableName),
  );
  expect(permissionTables).toEqual([]);
  for (const name of PERMISSION_TABLES) {
    expect(schemaTables.map((table) => table.tableName)).not.toContain(name);
  }

  const before = await rowCounts(database, schemaTables);
  const outboxBefore = services.outbox.messages.length;
  await services.memberships.grant({
    personId: person.personId,
    deploymentId: 'meeting-test',
  });
  await services.memberships.grant({
    personId: person.personId,
    deploymentId: 'portal-test',
  });
  const after = await rowCounts(database, schemaTables);

  expect(countDelta(before, after)).toEqual({
    [physicalName(tables.memberships)]: 2,
    [physicalName(tables.audit)]: 2,
  });
  expect(
    services.outbox.messages.slice(outboxBefore).map((message) => message.type),
  ).toEqual(['membership.granted', 'membership.granted']);

  const grant = membershipGrantSource();
  const writes = [
    ...grant.matchAll(/\.(insertInto|updateTable)\(\s*([^)]+)\)/g),
  ].map((match) => match[2]?.trim());
  expect(writes).toEqual(['tables.memberships', 'tables.memberships']);
  expect(grant).toContain('this.audit.append');
  expect(grant).toContain("action: 'membership.granted'");
  expect(grant).not.toMatch(
    /permissionSet|roleAssignment|authorizationToken|app-plugin-authorization/,
  );
  expect(membershipConstruction()).toBe(
    `const memberships = new MembershipService(
    runtime,
    audit,
    persons,
    deployments,
  );`,
  );
});

function membershipGrantSource(): string {
  const source = readFileSync(
    fileURLToPath(new URL('../../server/services/apps.ts', import.meta.url)),
    'utf8',
  );
  const start = source.indexOf('  public async grant(');
  const end = source.indexOf('  public async revoke(');
  if (start < 0 || end <= start) {
    throw new Error('MembershipService.grant source was not found.');
  }
  return source.slice(start, end);
}

function membershipConstruction(): string {
  const source = readFileSync(
    fileURLToPath(new URL('../../server/services/create.ts', import.meta.url)),
    'utf8',
  );
  const start = source.indexOf('const memberships = new MembershipService(');
  const end = source.indexOf(');', start);
  if (start < 0 || end <= start) {
    throw new Error('MembershipService construction was not found.');
  }
  return source.slice(start, end + 2);
}

interface PhysicalTable {
  readonly schema: string;
  readonly tableName: string;
}

/** Collection logical names are stored as snake_case physical tables. */
function physicalName(logicalName: string): string {
  return logicalName.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`);
}

async function tablesInHubSchema(
  database: DatabaseManager,
): Promise<PhysicalTable[]> {
  const found: PhysicalTable[] = [];
  let cursor: string | undefined;
  do {
    const page = await database
      .connection()
      .schemaInspector.listPhysicalCollections({
        kinds: ['table'],
        ...(cursor ? { cursor } : {}),
      });
    for (const item of page.items) {
      found.push({ schema: item.schema, tableName: item.tableName });
    }
    cursor = page.nextCursor;
  } while (cursor);
  const membership = physicalName(tables.memberships);
  const hub = found.find((item) => item.tableName === membership);
  if (!hub) {
    throw new Error(`${membership} was not created.`);
  }
  return found
    .filter((item) => item.schema === hub.schema)
    .sort((left, right) => left.tableName.localeCompare(right.tableName));
}

async function rowCounts(
  database: DatabaseManager,
  schemaTables: readonly PhysicalTable[],
): Promise<Map<string, number>> {
  const client = await database.connection().client<{
    raw: (
      sql: string,
      bindings: readonly string[],
    ) => Promise<{ rows?: Array<{ total?: unknown }> }>;
  }>();
  const counts = new Map<string, number>();
  for (const table of schemaTables) {
    const result = await client.raw('select count(*) as total from ??.??', [
      table.schema,
      table.tableName,
    ]);
    counts.set(table.tableName, Number(result.rows?.[0]?.total ?? 0));
  }
  return counts;
}

function countDelta(
  before: ReadonlyMap<string, number>,
  after: ReadonlyMap<string, number>,
): Record<string, number> {
  const delta: Record<string, number> = {};
  const names = new Set([...before.keys(), ...after.keys()]);
  for (const name of [...names].sort()) {
    const difference = (after.get(name) ?? 0) - (before.get(name) ?? 0);
    if (difference !== 0) delta[name] = difference;
  }
  return delta;
}
