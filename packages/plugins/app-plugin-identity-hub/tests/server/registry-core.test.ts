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

function hub(database: DatabaseManager): IdentityHubServices {
  return createIdentityHubServices(
    new HubRuntime(database, new InMemoryOutboxPublisher()),
  );
}

test('keeps employee numbers unique inside an organization and records conflicts', async ({
  database,
}) => {
  const services = hub(database);
  const acme = await services.organizations.createOrganization({
    displayName: 'Acme',
  });
  const beta = await services.organizations.createOrganization({
    displayName: 'Beta',
  });
  const ada = await services.persons.create({
    displayName: 'Ada',
    legalName: 'Ada Lovelace',
    employeeNo: 'E-100',
    organizationId: acme.organizationId,
  });
  expect(ada.legalName).toBe('Ada Lovelace');
  const scoped = await database
    .connection()
    .query.selectFrom(tables.persons)
    .select(['employeeNoScopeKey'])
    .where('personId', '=', ada.personId)
    .executeTakeFirst();
  expect(scoped).toMatchObject({
    employeeNoScopeKey: `${acme.organizationId}|E-100`,
  });
  const elsewhere = await services.persons.create({
    displayName: 'Ada Beta',
    employeeNo: 'E-100',
    organizationId: beta.organizationId,
  });
  const unscoped = await services.persons.create({
    displayName: 'Ada Loose',
    employeeNo: 'E-100',
  });
  const unscopedAgain = await services.persons.create({
    displayName: 'Ada Looser',
    employeeNo: 'E-100',
  });
  expect(elsewhere.personId).not.toBe(ada.personId);
  expect(unscoped.personId).not.toBe(unscopedAgain.personId);
  await expect(
    services.persons.create({
      displayName: 'Ada Two',
      employeeNo: 'E-100',
      organizationId: acme.organizationId,
      email: 'ada@example.com',
    }),
  ).rejects.toMatchObject({
    status: 'ALREADY_EXISTS',
    reason: 'IDENTITY_HUB_DUPLICATE_EMPLOYEE_NO',
  });
  expect((await services.persons.list()).total).toBe(4);
  const conflicts = await services.conflicts.list({ status: 'open' });
  expect(conflicts.items).toHaveLength(1);
  expect(conflicts.items[0]).toMatchObject({
    conflictType: 'duplicate-employee-no',
    personId: ada.personId,
  });
  const cleared = await services.persons.update(ada.personId, {
    organizationId: null,
  });
  expect(cleared.organizationId).toBeNull();
  const scope = await database
    .connection()
    .query.selectFrom(tables.persons)
    .select(['employeeNoScopeKey', 'legalName'])
    .where('personId', '=', ada.personId)
    .executeTakeFirst();
  expect(scope).toMatchObject({
    employeeNoScopeKey: null,
    legalName: 'Ada Lovelace',
  });
  const replacement = await services.persons.create({
    displayName: 'Ada Three',
    employeeNo: 'E-100',
    organizationId: acme.organizationId,
  });
  expect(replacement.personId).not.toBe(ada.personId);
});

test('links a fresh identity id after unlink', async ({ database }) => {
  const services = hub(database);
  await services.providers.create({
    providerId: 'oidc',
    providerType: 'oidc',
    displayName: 'OIDC',
  });
  const person = await services.persons.create({ displayName: 'Ada' });
  const linked = await services.identities.link({
    personId: person.personId,
    providerId: 'oidc',
    subject: 'ada',
    issuer: 'https://idp.example',
  });
  expect(linked.status).toBe('active');
  expect(linked.liveIdentityKey).toBe(linked.identityKey);
  expect(linked.linkedAt).toBeTruthy();
  const unlinked = await services.identities.unlink({
    providerId: 'oidc',
    identityId: linked.identityId,
  });
  expect(unlinked).toMatchObject({
    identityId: linked.identityId,
    status: 'unlinked',
    liveIdentityKey: null,
  });
  expect(unlinked.unlinkedAt).toBeTruthy();
  const again = await services.identities.link({
    personId: person.personId,
    providerId: 'oidc',
    subject: 'ada',
    issuer: 'https://idp.example',
  });
  expect(again.identityId).not.toBe(linked.identityId);
  expect(again.liveIdentityKey).toBe(again.identityKey);
  expect(again.status).toBe('active');
  const rows = await services.identities.listForPerson(person.personId);
  expect(rows).toHaveLength(2);
  expect(rows.map((row) => row.identityId).sort()).toEqual(
    [linked.identityId, again.identityId].sort(),
  );
});

test('rejects an illegal registry transition and a non-registry environment', async ({
  database,
}) => {
  const services = hub(database);
  await services.apps.register({ appId: 'portal', displayName: 'Portal' });
  const deployment = await services.deployments.create({
    appId: 'portal',
    environment: 'dev',
  });
  expect(deployment.status).toBe('active');
  await expect(
    services.deployments.update(deployment.deploymentId, { status: 'retired' }),
  ).rejects.toMatchObject({
    status: 'INVALID_ARGUMENT',
    reason: 'IDENTITY_HUB_INVALID_TRANSITION',
  });
  await expect(
    services.deployments.create({ appId: 'portal', environment: 'qa' }),
  ).rejects.toMatchObject({
    reason: 'IDENTITY_HUB_DEPLOYMENT_ENVIRONMENT_INVALID',
  });
  await expect(
    services.deployments.create({
      appId: 'portal',
      environment: 'production',
    }),
  ).rejects.toMatchObject({
    reason: 'IDENTITY_HUB_DEPLOYMENT_ENVIRONMENT_INVALID',
  });
  const suspended = await services.deployments.suspend(deployment.deploymentId);
  expect(suspended.status).toBe('suspended');
  const retiring = await services.deployments.retire(deployment.deploymentId);
  expect(retiring.status).toBe('retiring');
  const retired = await services.deployments.retire(deployment.deploymentId);
  expect(retired.status).toBe('retired');
  await database
    .connection()
    .query.updateTable(tables.deployments)
    .set({ environment: 'production' })
    .where('deploymentId', '=', deployment.deploymentId)
    .execute();
  expect(
    (await services.deployments.get(deployment.deploymentId)).environment,
  ).toBe('prod');
});

test('merges two people by id without matching email', async ({ database }) => {
  const services = hub(database);
  const ada = await services.persons.create({
    displayName: 'Ada',
    email: 'ada@example.com',
  });
  const grace = await services.persons.create({
    displayName: 'Grace',
    email: 'grace@example.com',
  });
  const twin = await services.persons.create({
    displayName: 'Twin',
    email: 'ada@example.com',
  });
  expect(
    await database
      .connection()
      .query.selectFrom(tables.personAliases)
      .selectAll()
      .execute(),
  ).toHaveLength(0);
  await expect(
    services.persons.merge(grace.personId, {}, { actorId: 'admin' }),
  ).rejects.toMatchObject({ reason: 'IDENTITY_HUB_SURVIVOR_REQUIRED' });
  const merged = await services.persons.merge(
    grace.personId,
    { survivorPersonId: ada.personId, reason: 'same human' },
    { actorId: 'admin' },
  );
  expect(merged).toMatchObject({
    aliasPersonId: grace.personId,
    survivorPersonId: ada.personId,
    mergedBy: 'admin',
    reason: 'same human',
  });
  expect((await services.persons.get(ada.personId)).email).toBe(
    'ada@example.com',
  );
  expect(await services.persons.get(grace.personId)).toMatchObject({
    email: 'grace@example.com',
    status: 'archived',
  });
  expect((await services.persons.get(twin.personId)).status).toBe('active');
  const bySurvivor = await services.persons.merge(twin.personId, {
    survivor: ada.personId,
  });
  expect(bySurvivor.survivorPersonId).toBe(ada.personId);
  const events = await services.audit.list({ action: 'person.merged' });
  expect(events.total).toBe(2);
  expect(JSON.stringify(events.items)).not.toContain('ada@example.com');
});

test('syncs primary and concurrent departments and archives without deleting', async ({
  database,
}) => {
  const services = hub(database);
  const organization = await services.organizations.createOrganization({
    displayName: 'Acme',
    code: 'ACME',
  });
  const engineering = await services.organizations.createDepartment({
    organizationId: organization.organizationId,
    displayName: 'Engineering',
    code: 'ENG',
  });
  const finance = await services.organizations.createDepartment({
    organizationId: organization.organizationId,
    displayName: 'Finance',
    code: 'FIN',
  });
  const person = await services.persons.create({
    displayName: 'Ada',
    organizationId: organization.organizationId,
    departmentId: engineering.departmentId,
  });
  expect(
    await services.organizations.listPersonDepartments(person.personId),
  ).toEqual([
    expect.objectContaining({
      departmentId: engineering.departmentId,
      kind: 'primary',
    }),
  ]);
  await services.persons.update(person.personId, {
    departmentId: finance.departmentId,
    concurrentDepartmentIds: [engineering.departmentId],
  });
  const memberships = await services.organizations.listPersonDepartments(
    person.personId,
  );
  expect(memberships).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        departmentId: finance.departmentId,
        kind: 'primary',
      }),
      expect.objectContaining({
        departmentId: engineering.departmentId,
        kind: 'concurrent',
      }),
    ]),
  );
  expect((await services.persons.get(person.personId)).departmentId).toBe(
    finance.departmentId,
  );
  const archived = await services.organizations.archiveDepartment(
    finance.departmentId,
  );
  expect(archived.status).toBe('archived');
  expect(
    (await services.organizations.getDepartment(finance.departmentId)).status,
  ).toBe('archived');
});

test('constrains membership source and exposes actorId', async ({
  database,
}) => {
  const services = hub(database);
  const person = await services.persons.create({ displayName: 'Ada' });
  await services.apps.register({ appId: 'portal', displayName: 'Portal' });
  await services.deployments.create({
    appId: 'portal',
    environment: 'test',
  });
  const granted = await services.memberships.grant(
    {
      personId: person.personId,
      deploymentId: 'portal-test',
      source: 'group-rule',
    },
    { actorId: 'user-1' },
  );
  expect(granted.source).toBe('group-rule');
  expect(granted.actorId).toBe('user-1');
  expect(granted.updatedBy).toBe('user-1');
  await expect(
    services.memberships.grant({
      personId: person.personId,
      deploymentId: 'portal-test',
      source: 'ldap',
    }),
  ).rejects.toMatchObject({
    reason: 'IDENTITY_HUB_MEMBERSHIP_SOURCE_INVALID',
  });
});
