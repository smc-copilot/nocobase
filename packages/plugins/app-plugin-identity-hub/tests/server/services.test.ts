import { fileURLToPath } from 'node:url';

import { createDatabaseTest } from '@nocobase/app-testing/server';
import type { DatabaseManager } from '@nocobase/db';
import { expect } from 'vitest';

import { hashDeploymentKey } from '../../server/deployment-key.js';
import { InMemoryOutboxPublisher } from '../../server/outbox.js';
import { HubRuntime } from '../../server/runtime.js';
import {
  createIdentityHubServices,
  type IdentityHubServices,
} from '../../server/services/create.js';
import { INACTIVE_ORGANIZATION_ASSIGNMENT_POLICY } from '../../server/services/organizations.js';
import { loadPersonDetail } from '../../server/services/person-detail.js';
import { requireDeploymentKey } from '../../server/services/resolve.js';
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

function hub(database: DatabaseManager): IdentityHubServices & {
  outbox: InMemoryOutboxPublisher;
} {
  const outbox = new InMemoryOutboxPublisher();
  return {
    outbox,
    ...createIdentityHubServices(new HubRuntime(database, outbox)),
  };
}

async function written(services: IdentityHubServices): Promise<number> {
  return (await services.audit.list({ pageSize: 100 })).total;
}

test('creates a person and a manual identity without Casdoor', async ({
  database,
}) => {
  const services = hub(database);
  const before = await written(services);
  await services.providers.create({
    providerId: 'manual',
    providerType: 'manual',
    displayName: 'Manual',
  });
  const person = await services.persons.create({
    displayName: 'Ada Lovelace',
    manualIdentity: { providerId: 'manual', subject: 'ada' },
  });
  expect(person.status).toBe('active');
  expect(person.version).toBe(1);
  expect(person.manualIdentityId).toEqual(expect.any(String));
  const identities = await services.identities.listForPerson(person.personId);
  expect(identities).toHaveLength(1);
  expect(identities[0]).toMatchObject({
    providerId: 'manual',
    providerType: 'manual',
    subject: 'ada',
    status: 'active',
  });
  expect(await written(services)).toBe(before + 2);
  expect(services.outbox.messages).toHaveLength(2);
});

test('registers more than one provider of the same and different types', async ({
  database,
}) => {
  const services = hub(database);
  await services.providers.create({
    providerId: 'oidc-a',
    providerType: 'oidc',
    displayName: 'OIDC A',
    secretRef: 'vault://oidc-a',
  });
  await services.providers.create({
    providerId: 'oidc-b',
    providerType: 'oidc',
    displayName: 'OIDC B',
  });
  await services.providers.create({
    providerId: 'ldap-1',
    providerType: 'ldap',
    displayName: 'LDAP',
  });
  const page = await services.providers.list();
  expect(page.items.map((item) => item.providerType).sort()).toEqual([
    'ldap',
    'oidc',
    'oidc',
  ]);
  expect(page.items.find((item) => item.providerId === 'oidc-a')).toMatchObject(
    {
      secretConfigured: true,
    },
  );
  expect(JSON.stringify(page.items)).not.toContain('vault://oidc-a');
});

test('keeps memberships on two deployments of one application independent', async ({
  database,
}) => {
  const services = hub(database);
  const person = await services.persons.create({ displayName: 'Grace' });
  const app = await services.apps.register({
    appId: 'meeting',
    displayName: 'Meeting',
    packageName: '@superice/app-meeting',
  });
  expect(app).toMatchObject({
    appId: 'meeting',
    displayName: 'Meeting',
    packageName: '@superice/app-meeting',
    status: 'active',
  });
  expect(app).not.toHaveProperty('environment');
  const testDeployment = await services.deployments.create({
    appId: 'meeting',
    environment: 'test',
  });
  const prodDeployment = await services.deployments.create({
    appId: 'meeting',
    environment: 'prod',
    oidcClientId: 'meeting-prod',
  });
  expect(testDeployment.deploymentId).toBe('meeting-test');
  expect(prodDeployment).toMatchObject({
    deploymentId: 'meeting-prod',
    appId: 'meeting',
    environment: 'prod',
    oidcClientId: 'meeting-prod',
  });
  expect((await services.deployments.list('meeting')).total).toBe(2);
  await expect(
    services.deployments.create({ appId: 'meeting', environment: 'test' }),
  ).rejects.toMatchObject({ reason: 'IDENTITY_HUB_DEPLOYMENT_EXISTS' });
  await services.memberships.grant({
    personId: person.personId,
    deploymentId: testDeployment.deploymentId,
  });
  await services.memberships.grant({
    personId: person.personId,
    deploymentId: prodDeployment.deploymentId,
  });
  const revoked = await services.memberships.revoke({
    personId: person.personId,
    deploymentId: testDeployment.deploymentId,
    reason: 'left the test environment',
  });
  expect(revoked).toMatchObject({
    deploymentId: 'meeting-test',
    status: 'revoked',
    revision: 2,
  });
  const production = await services.memberships.find(
    person.personId,
    prodDeployment.deploymentId,
  );
  expect(production).toMatchObject({ status: 'active', revision: 1 });
  const listed = await services.memberships.list(prodDeployment.deploymentId);
  expect(listed.items).toHaveLength(1);
  expect(listed.items[0]).toMatchObject({ status: 'active' });
});

test('refuses a membership grant for a disabled person', async ({
  database,
}) => {
  const services = hub(database);
  const person = await services.persons.create({ displayName: 'Grace' });
  await services.apps.register({ appId: 'portal', displayName: 'Portal' });
  await services.deployments.create({
    appId: 'portal',
    environment: 'prod',
  });
  await services.persons.disable(person.personId);
  await expect(
    services.memberships.grant({
      personId: person.personId,
      deploymentId: 'portal-prod',
    }),
  ).rejects.toMatchObject({ reason: 'IDENTITY_HUB_PERSON_NOT_ACTIVE' });
  expect(
    await services.memberships.find(person.personId, 'portal-prod'),
  ).toBeUndefined();
});

test('refuses a membership grant for an inactive deployment', async ({
  database,
}) => {
  const services = hub(database);
  const person = await services.persons.create({ displayName: 'Grace' });
  await services.apps.register({ appId: 'portal', displayName: 'Portal' });
  await services.deployments.create({
    appId: 'portal',
    environment: 'prod',
    status: 'disabled',
  });
  await expect(
    services.memberships.grant({
      personId: person.personId,
      deploymentId: 'portal-prod',
    }),
  ).rejects.toMatchObject({ reason: 'IDENTITY_HUB_DEPLOYMENT_NOT_ACTIVE' });
});

test('queues a duplicate employee number instead of merging the person', async ({
  database,
}) => {
  const services = hub(database);
  const organization = await services.organizations.createOrganization({
    displayName: 'Acme',
  });
  const first = await services.persons.create({
    displayName: 'Ada',
    employeeNo: 'E-1',
    organizationId: organization.organizationId,
  });
  await expect(
    services.persons.create({
      displayName: 'Ada Two',
      employeeNo: 'E-1',
      organizationId: organization.organizationId,
    }),
  ).rejects.toMatchObject({ reason: 'IDENTITY_HUB_DUPLICATE_EMPLOYEE_NO' });
  const conflicts = await services.conflicts.list({ status: 'open' });
  expect(conflicts.items).toHaveLength(1);
  expect(conflicts.items[0]).toMatchObject({
    conflictType: 'duplicate-employee-no',
    personId: first.personId,
  });
  expect((await services.persons.list()).total).toBe(1);
});

test('lets one of two concurrent duplicate links succeed', async ({
  database,
}) => {
  const services = hub(database);
  await services.providers.create({
    providerId: 'oidc',
    providerType: 'oidc',
    displayName: 'OIDC',
  });
  const ada = await services.persons.create({ displayName: 'Ada' });
  const grace = await services.persons.create({ displayName: 'Grace' });
  const link = (personId: string) =>
    services.identities.link({
      personId,
      providerId: 'oidc',
      subject: 'same-subject',
      issuer: 'https://idp.example',
    });
  const results = await Promise.allSettled([
    link(ada.personId),
    link(grace.personId),
  ]);
  expect(
    results.filter((result) => result.status === 'fulfilled'),
  ).toHaveLength(1);
  const rejected = results.find((result) => result.status === 'rejected');
  expect(rejected?.status).toBe('rejected');
  if (rejected?.status === 'rejected') {
    expect(rejected.reason).toMatchObject({
      reason: 'IDENTITY_HUB_IDENTITY_ALREADY_LINKED',
    });
  }
  const adaLinks = await services.identities.listForPerson(ada.personId);
  const graceLinks = await services.identities.listForPerson(grace.personId);
  expect(adaLinks.length + graceLinks.length).toBe(1);
});

test('does not merge two subjects that share an email', async ({
  database,
}) => {
  const services = hub(database);
  await services.providers.create({
    providerId: 'oidc',
    providerType: 'oidc',
    displayName: 'OIDC',
  });
  const ada = await services.persons.create({
    displayName: 'Ada',
    email: 'shared@example.com',
  });
  const grace = await services.persons.create({
    displayName: 'Grace',
    email: 'shared@example.com',
  });
  await services.identities.link({
    personId: ada.personId,
    providerId: 'oidc',
    subject: 'subject-ada',
    issuer: 'https://idp.example',
    email: 'shared@example.com',
  });
  const preview = await services.identities.linkPreview({
    providerId: 'oidc',
    subject: 'subject-grace',
    issuer: 'https://idp.example',
    email: 'shared@example.com',
  });
  expect(preview.existingIdentity).toBeNull();
  expect(preview.suggestedPersonId).toBeNull();
  expect(preview.emailMatchIgnored).toBe(true);
  await services.identities.link({
    personId: grace.personId,
    providerId: 'oidc',
    subject: 'subject-grace',
    issuer: 'https://idp.example',
    email: 'shared@example.com',
  });
  expect(await services.identities.listForPerson(ada.personId)).toHaveLength(1);
  expect(await services.identities.listForPerson(grace.personId)).toHaveLength(
    1,
  );
  expect((await services.persons.get(ada.personId)).personId).toBe(
    ada.personId,
  );
  expect((await services.persons.get(grace.personId)).personId).toBe(
    grace.personId,
  );
});

test('writes an audit event and an outbox message for every mutation', async ({
  database,
}) => {
  const services = hub(database);
  const expectWrite = async <T>(work: () => Promise<T>): Promise<T> => {
    const audits = await written(services);
    const messages = services.outbox.messages.length;
    const result = await work();
    expect(await written(services)).toBe(audits + 1);
    expect(services.outbox.messages).toHaveLength(messages + 1);
    return result;
  };

  await expectWrite(() =>
    services.providers.create({
      providerId: 'manual',
      providerType: 'manual',
      displayName: 'Manual',
      secretRef: 'vault://manual',
    }),
  );
  const organization = await expectWrite(() =>
    services.organizations.createOrganization({ displayName: 'Acme' }),
  );
  const person = await expectWrite(() =>
    services.persons.create({
      displayName: 'Ada',
      employeeNo: 'E-9',
      organizationId: organization.organizationId,
      manualIdentity: { providerId: 'manual', subject: 'ada' },
    }),
  );
  const updated = await expectWrite(() =>
    services.persons.update(person.personId, { displayName: 'Ada L.' }),
  );
  expect(updated.version).toBe(2);
  const disabled = await expectWrite(() =>
    services.persons.disable(person.personId),
  );
  expect(disabled).toMatchObject({ status: 'disabled', version: 3 });
  const enabled = await expectWrite(() =>
    services.persons.enable(person.personId),
  );
  expect(enabled).toMatchObject({
    status: 'active',
    version: 4,
    disabledAt: null,
  });
  await expectWrite(() =>
    services.providers.create({
      providerId: 'oidc',
      providerType: 'oidc',
      displayName: 'OIDC',
    }),
  );
  const linked = await expectWrite(() =>
    services.identities.link({
      personId: person.personId,
      providerId: 'oidc',
      subject: 'ada-oidc',
      issuer: 'https://idp.example',
    }),
  );
  await expectWrite(() =>
    services.identities.unlink({
      providerId: 'oidc',
      identityId: linked.identityId,
    }),
  );
  expect(
    (await services.identities.listForPerson(person.personId)).find(
      (identity) => identity.identityId === linked.identityId,
    )?.status,
  ).toBe('unlinked');
  await expectWrite(() =>
    services.organizations.createDepartment({
      organizationId: organization.organizationId,
      displayName: 'Engineering',
    }),
  );
  await expectWrite(() =>
    services.apps.register({ appId: 'portal', displayName: 'Portal' }),
  );
  await expectWrite(() =>
    services.deployments.create({
      appId: 'portal',
      environment: 'prod',
    }),
  );
  await expectWrite(() =>
    services.memberships.grant({
      personId: person.personId,
      deploymentId: 'portal-prod',
    }),
  );
  await expectWrite(() =>
    services.memberships.revoke({
      personId: person.personId,
      deploymentId: 'portal-prod',
    }),
  );
  const auditsBeforeConflict = await written(services);
  await expect(
    services.persons.create({
      displayName: 'Other',
      employeeNo: 'E-9',
      organizationId: organization.organizationId,
    }),
  ).rejects.toMatchObject({ reason: 'IDENTITY_HUB_DUPLICATE_EMPLOYEE_NO' });
  expect(await written(services)).toBe(auditsBeforeConflict + 1);
  const conflict = (await services.conflicts.list({ status: 'open' })).items[0];
  expect(conflict).toBeDefined();
  await expectWrite(() =>
    services.conflicts.resolve(conflict!.conflictId, 'resolved'),
  );
  const archived = await expectWrite(() =>
    services.persons.archive(person.personId),
  );
  expect(archived).toMatchObject({ status: 'archived', version: 5 });
  const redacted = services.outbox.messages.find(
    (message) => message.type === 'provider.created',
  );
  expect(redacted?.payload).toMatchObject({ secretRef: '[redacted]' });
});

test('redacts secret-like keys in an audit payload', async ({ database }) => {
  const services = hub(database);
  await database.transaction(async (connection) => {
    await services.audit.append(
      {
        action: 'test.redact',
        entityType: 'person',
        entityId: 'person-1',
        details: {
          displayName: 'Ada',
          secretRef: 'vault://x',
          nested: { accessToken: 'abc' },
        },
      },
      connection,
    );
  });
  const [event] = (await services.audit.list()).items;
  expect(event?.details).toEqual({
    displayName: 'Ada',
    secretRef: '[redacted]',
    nested: { accessToken: '[redacted]' },
  });
  expect(services.outbox.messages[0]?.payload).toEqual(event?.details);
});

test('rejects an organization parent cycle and keeps person refs when disabled', async ({
  database,
}) => {
  const services = hub(database);
  const root = await services.organizations.createOrganization({
    displayName: 'Root',
  });
  const child = await services.organizations.createOrganization({
    displayName: 'Child',
    parentId: root.organizationId,
  });
  await expect(
    services.organizations.updateOrganization(root.organizationId, {
      parentId: child.organizationId,
    }),
  ).rejects.toMatchObject({ reason: 'IDENTITY_HUB_ORGANIZATION_CYCLE' });
  await expect(
    services.organizations.updateOrganization(child.organizationId, {
      parentId: child.organizationId,
    }),
  ).rejects.toMatchObject({ reason: 'IDENTITY_HUB_ORGANIZATION_CYCLE' });
  const other = await services.organizations.createOrganization({
    displayName: 'Other',
  });
  const engineering = await services.organizations.createDepartment({
    organizationId: root.organizationId,
    displayName: 'Engineering',
  });
  await expect(
    services.organizations.createDepartment({
      organizationId: other.organizationId,
      displayName: 'Borrowed',
      parentId: engineering.departmentId,
    }),
  ).rejects.toMatchObject({
    reason: 'IDENTITY_HUB_DEPARTMENT_PARENT_ORGANIZATION',
  });
  const person = await services.persons.create({
    displayName: 'Ada',
    organizationId: root.organizationId,
    departmentId: engineering.departmentId,
  });
  const disabled = await services.organizations.updateOrganization(
    root.organizationId,
    { status: 'disabled' },
  );
  expect(disabled.status).toBe('disabled');
  expect((await services.persons.get(person.personId)).organizationId).toBe(
    root.organizationId,
  );
  const kept = await services.persons.update(person.personId, {
    displayName: 'Ada Lovelace',
  });
  expect(kept.organizationId).toBe(root.organizationId);
  await expect(
    services.persons.create({
      displayName: 'Grace',
      organizationId: root.organizationId,
    }),
  ).rejects.toMatchObject({ reason: 'IDENTITY_HUB_ORGANIZATION_INACTIVE' });
  const events = await services.audit.list({ action: 'organization.updated' });
  expect(events.items[0]?.details).toMatchObject({
    personAssignmentPolicy: INACTIVE_ORGANIZATION_ASSIGNMENT_POLICY,
    status: 'disabled',
  });
});

test('pauses a membership and grants a batch with partial success', async ({
  database,
}) => {
  const services = hub(database);
  const active = await services.persons.create({ displayName: 'Ada' });
  const disabled = await services.persons.create({ displayName: 'Grace' });
  await services.persons.disable(disabled.personId);
  await services.apps.register({ appId: 'portal', displayName: 'Portal' });
  await services.deployments.create({
    appId: 'portal',
    environment: 'prod',
  });
  const granted = await services.memberships.grant({
    personId: active.personId,
    deploymentId: 'portal-prod',
    validFrom: '2026-01-01T00:00:00.000Z',
    validTo: '2026-12-31T00:00:00.000Z',
  });
  expect(granted).toMatchObject({
    status: 'active',
    validFrom: '2026-01-01T00:00:00.000Z',
    validTo: '2026-12-31T00:00:00.000Z',
  });
  const paused = await services.memberships.pause({
    deploymentId: 'portal-prod',
    personId: active.personId,
    reason: 'leave',
  });
  expect(paused).toMatchObject({
    status: 'suspended',
    revision: granted.revision + 1,
    reason: 'leave',
  });
  const results = await services.memberships.grantMany({
    deploymentId: 'portal-prod',
    personIds: [active.personId, disabled.personId],
  });
  expect(results).toHaveLength(2);
  expect(results[0]).toMatchObject({ personId: active.personId, ok: true });
  expect(results[1]).toMatchObject({
    personId: disabled.personId,
    ok: false,
    error: { reason: 'IDENTITY_HUB_PERSON_NOT_ACTIVE' },
  });
});

test('resolves an active membership and rejects disabled, revoked, expired, and bad keys', async ({
  database,
}) => {
  const now = new Date('2026-06-01T00:00:00.000Z');
  const outbox = new InMemoryOutboxPublisher();
  const services = createIdentityHubServices(
    new HubRuntime(database, outbox, () => now),
  );
  const person = await services.persons.create({
    displayName: 'Ada',
    email: 'ada@example.com',
    username: 'ada',
  });
  await services.providers.create({
    providerId: 'oidc',
    providerType: 'oidc',
    displayName: 'OIDC',
    issuer: 'https://idp.example',
  });
  await services.identities.link({
    personId: person.personId,
    providerId: 'oidc',
    subject: 'ada-sub',
    issuer: 'https://idp.example',
  });
  await services.apps.register({ appId: 'meeting', displayName: 'Meeting' });
  const deployment = await services.deployments.create({
    appId: 'meeting',
    environment: 'prod',
  });
  const minted = await services.deployments.rotateApiKey(
    deployment.deploymentId,
  );
  expect(minted.apiKey.length).toBeGreaterThan(20);
  const stored = await services.deployments.get(deployment.deploymentId);
  expect(stored).not.toHaveProperty('apiKeyHash');
  expect(JSON.stringify(stored)).not.toContain(minted.apiKey);
  const rotated = await services.audit.list({
    action: 'deployment.api_key_rotated',
  });
  expect(JSON.stringify(rotated)).not.toContain(minted.apiKey);
  const found = await services.deployments.findByApiKeyHash(
    hashDeploymentKey(minted.apiKey),
  );
  expect(found?.deploymentId).toBe(deployment.deploymentId);
  await services.memberships.grant({
    personId: person.personId,
    deploymentId: deployment.deploymentId,
    validFrom: '2026-01-01T00:00:00.000Z',
    validTo: '2026-12-31T00:00:00.000Z',
  });
  const authenticated = await requireDeploymentKey(
    services.deployments,
    minted.apiKey,
  );
  const resolved = await services.resolve.resolve({
    deploymentId: authenticated.deploymentId,
    issuer: 'https://idp.example',
    subject: 'ada-sub',
  });
  expect(resolved).toMatchObject({
    personId: person.personId,
    personRevision: person.version,
    version: person.version,
    deploymentId: deployment.deploymentId,
    appId: 'meeting',
    displayName: 'Ada',
    email: 'ada@example.com',
    status: 'active',
  });
  expect(resolved.membershipRevision).toBeGreaterThan(0);
  const detail = await loadPersonDetail(services, person.personId);
  expect(detail.memberships[0]?.deploymentId).toBe(deployment.deploymentId);
  expect(detail.identities).toHaveLength(1);
  expect(detail.auditEvents.length).toBeGreaterThan(0);
  expect(detail.auditEvents.length).toBeLessThanOrEqual(50);

  await expect(
    requireDeploymentKey(services.deployments, 'not-the-key'),
  ).rejects.toMatchObject({ reason: 'IDENTITY_HUB_DEPLOYMENT_KEY_INVALID' });

  await services.persons.disable(person.personId);
  await expect(
    services.resolve.resolve({
      deploymentId: deployment.deploymentId,
      issuer: 'https://idp.example',
      subject: 'ada-sub',
    }),
  ).rejects.toMatchObject({ reason: 'IDENTITY_HUB_PERSON_NOT_ACTIVE' });
  await services.persons.enable(person.personId);

  await services.memberships.revoke({
    personId: person.personId,
    deploymentId: deployment.deploymentId,
  });
  await expect(
    services.resolve.resolve({
      deploymentId: deployment.deploymentId,
      issuer: 'https://idp.example',
      subject: 'ada-sub',
    }),
  ).rejects.toMatchObject({ reason: 'IDENTITY_HUB_MEMBERSHIP_REVOKED' });

  await services.memberships.grant({
    personId: person.personId,
    deploymentId: deployment.deploymentId,
    validTo: '2026-05-01T00:00:00.000Z',
  });
  await expect(
    services.resolve.resolve({
      deploymentId: deployment.deploymentId,
      issuer: 'https://idp.example',
      subject: 'ada-sub',
    }),
  ).rejects.toMatchObject({ reason: 'IDENTITY_HUB_MEMBERSHIP_EXPIRED' });

  const replacement = await services.deployments.rotateApiKey(
    deployment.deploymentId,
  );
  expect(
    await services.deployments.findByApiKeyHash(
      hashDeploymentKey(minted.apiKey),
    ),
  ).toBeUndefined();
  expect(
    (
      await services.deployments.findByApiKeyHash(
        hashDeploymentKey(replacement.apiKey),
      )
    )?.deploymentId,
  ).toBe(deployment.deploymentId);
  expect(JSON.stringify(outbox.messages)).not.toContain(minted.apiKey);
  expect(JSON.stringify(outbox.messages)).not.toContain(replacement.apiKey);
});
