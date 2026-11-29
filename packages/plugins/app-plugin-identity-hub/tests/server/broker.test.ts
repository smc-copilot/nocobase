import '../helpers/clear-db-env.js';

import { fileURLToPath } from 'node:url';

import { createDatabaseTest } from '@nocobase/app-testing/server';
import type { DatabaseManager } from '@nocobase/db';
import { describe, expect, it } from 'vitest';

import { CasdoorProvisioningAdapter } from '../../server/broker/casdoor.js';
import type {
  BrokerAccountInput,
  BrokerProvisioningAdapter,
} from '../../server/broker/types.js';
import { hubError } from '../../server/errors.js';
import { InMemoryOutboxPublisher } from '../../server/outbox.js';
import { HubRuntime } from '../../server/runtime.js';
import { SecretResolveError } from '../../server/adapters/secret-resolver.js';
import {
  BrokerProvisioningService,
  type BrokerAdapterSource,
} from '../../server/services/broker.js';
import {
  createIdentityHubServices,
  type IdentityHubServices,
} from '../../server/services/create.js';
import { tables } from '../../server/tables.js';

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

const BROKER_SECRET = 'broker-plain-secret';
const CLIENT_SECRET = 'one-time-client-secret';

function hub(database: DatabaseManager): IdentityHubServices {
  return createIdentityHubServices(
    new HubRuntime(database, new InMemoryOutboxPublisher()),
  );
}

function secrets(value = BROKER_SECRET) {
  return {
    async resolve(ref: string): Promise<string> {
      if (ref === 'env:BROKER_SECRET') return value;
      throw new SecretResolveError();
    },
  };
}

function brokerFor(
  services: IdentityHubServices,
  adapter: BrokerProvisioningAdapter,
  seen: CasdoorConfigSink[] = [],
): BrokerProvisioningService {
  const source: BrokerAdapterSource = {
    create(config) {
      seen.push(config);
      return adapter;
    },
  };
  return new BrokerProvisioningService(
    services.runtime,
    services.audit,
    services.persons,
    services.providers,
    services.identities,
    services.deployments,
    secrets(),
    source,
  );
}

interface CasdoorConfigSink {
  readonly clientSecret: string;
}

async function casdoorProvider(services: IdentityHubServices): Promise<void> {
  await services.providers.create({
    providerId: 'casdoor',
    providerType: 'casdoor',
    displayName: 'Casdoor',
    issuer: 'https://idp.example',
    secretRef: 'env:BROKER_SECRET',
    endpoints: {
      clientId: 'hub-admin',
      organization: 'built-in',
      endpoint: 'https://idp.example',
    },
  });
}

function fakeAdapter(overrides: Partial<BrokerProvisioningAdapter> = {}): {
  readonly adapter: BrokerProvisioningAdapter;
  readonly accounts: BrokerAccountInput[];
} {
  const accounts: BrokerAccountInput[] = [];
  const adapter: BrokerProvisioningAdapter = {
    brokerId: 'casdoor',
    async createOrInviteAccount(input) {
      accounts.push(input);
      return { subject: 'sub-1', status: 'created' };
    },
    async disableAccount() {
      return undefined;
    },
    async enableAccount() {
      return undefined;
    },
    async registerClient() {
      return {
        clientId: 'client-1',
        clientSecret: CLIENT_SECRET,
        clientSecretRef: 'env:IDENTITY_HUB_OIDC_CLIENT_SECRET_MEETING_TEST',
      };
    },
    ...overrides,
  };
  return { adapter, accounts };
}

async function dump(services: IdentityHubServices): Promise<string> {
  const [people, mappings, events, deployments] = await Promise.all([
    services.persons.list({ pageSize: 100 }),
    services.runtime.database
      .connection()
      .query.selectFrom(tables.brokerSubjects)
      .selectAll()
      .execute(),
    services.audit.list({ pageSize: 100 }),
    services.runtime.database
      .connection()
      .query.selectFrom(tables.deployments)
      .selectAll()
      .execute(),
  ]);
  return JSON.stringify({
    people: people.items,
    mappings,
    events: events.items,
    deployments,
    outbox: services.runtime.outbox,
  });
}

test('saves a broker subject and links the identity when the adapter succeeds', async ({
  database,
}) => {
  const services = hub(database);
  await casdoorProvider(services);
  const person = await services.persons.create({
    displayName: 'Ada Lovelace',
    email: 'ada@example.com',
    username: 'ada',
  });
  const { adapter, accounts } = fakeAdapter();
  const seen: CasdoorConfigSink[] = [];
  const broker = brokerFor(services, adapter, seen);
  const created = await broker.createOrInviteAccount({
    personId: person.personId,
    brokerId: 'casdoor',
  });
  expect(created).toMatchObject({
    personId: person.personId,
    brokerId: 'casdoor',
    brokerIssuer: 'https://idp.example',
    brokerSubject: 'sub-1',
    status: 'active',
    outcome: 'created',
    revision: 1,
  });
  expect(accounts[0]).toMatchObject({
    personId: person.personId,
    username: 'ada',
    email: 'ada@example.com',
    displayName: 'Ada Lovelace',
  });
  expect(seen[0]?.clientSecret).toBe(BROKER_SECRET);
  const identities = await services.identities.listForPerson(person.personId);
  expect(identities).toMatchObject([
    { providerId: 'casdoor', subject: 'sub-1', issuer: 'https://idp.example' },
  ]);
  const events = await services.audit.list({ pageSize: 100 });
  expect(events.items.map((event) => event.action)).toContain(
    'broker.account.created',
  );
  const stored = await dump(services);
  expect(stored).not.toContain(BROKER_SECRET);
  expect(stored).not.toContain('password');
});

test('does not save a mapping or a success audit when the adapter fails', async ({
  database,
}) => {
  const services = hub(database);
  await casdoorProvider(services);
  const person = await services.persons.create({ displayName: 'Grace' });
  const { adapter } = fakeAdapter({
    async createOrInviteAccount() {
      throw hubError(
        'FAILED_PRECONDITION',
        'IDENTITY_HUB_BROKER_BLOCKED',
        'Casdoor add-user failed.',
      );
    },
  });
  const broker = brokerFor(services, adapter);
  await expect(
    broker.createOrInviteAccount({
      personId: person.personId,
      brokerId: 'casdoor',
      username: 'grace',
    }),
  ).rejects.toMatchObject({ reason: 'IDENTITY_HUB_BROKER_BLOCKED' });
  const rows = await services.runtime.database
    .connection()
    .query.selectFrom(tables.brokerSubjects)
    .selectAll()
    .execute();
  expect(rows).toEqual([]);
  const events = await services.audit.list({ pageSize: 100 });
  expect(events.items.map((event) => event.action)).not.toContain(
    'broker.account.created',
  );
  expect(await dump(services)).not.toContain(BROKER_SECRET);
});

test('keeps the mapping unchanged when disable fails', async ({ database }) => {
  const services = hub(database);
  await casdoorProvider(services);
  const person = await services.persons.create({
    displayName: 'Grace',
    username: 'grace',
  });
  let fail = false;
  const { adapter } = fakeAdapter({
    async disableAccount() {
      if (fail) {
        throw hubError(
          'FAILED_PRECONDITION',
          'IDENTITY_HUB_BROKER_BLOCKED',
          'Casdoor update-user failed.',
        );
      }
    },
  });
  const broker = brokerFor(services, adapter);
  const created = await broker.createOrInviteAccount({
    personId: person.personId,
    brokerId: 'casdoor',
  });
  fail = true;
  await expect(broker.disableAccount(created.mappingId)).rejects.toMatchObject({
    reason: 'IDENTITY_HUB_BROKER_BLOCKED',
  });
  const row = await services.runtime.database
    .connection()
    .query.selectFrom(tables.brokerSubjects)
    .select(['status', 'revision'])
    .where('mappingId', '=', created.mappingId)
    .executeTakeFirst();
  expect(row).toMatchObject({ status: 'active' });
  expect(Number(row?.revision)).toBe(1);
  expect((await services.persons.get(person.personId)).status).toBe('active');
});

test('disables and enables a broker account after the adapter succeeds', async ({
  database,
}) => {
  const services = hub(database);
  await casdoorProvider(services);
  const person = await services.persons.create({
    displayName: 'Grace',
    username: 'grace',
  });
  const { adapter } = fakeAdapter();
  const broker = brokerFor(services, adapter);
  const created = await broker.createOrInviteAccount({
    personId: person.personId,
    brokerId: 'casdoor',
  });
  const disabled = await broker.disableAccount(created.mappingId);
  expect(disabled.status).toBe('disabled');
  expect(disabled.revision).toBe(2);
  const enabled = await broker.enableAccount(created.mappingId);
  expect(enabled.status).toBe('active');
  expect(enabled.revision).toBe(3);
  const actions = (await services.audit.list({ pageSize: 100 })).items.map(
    (event) => event.action,
  );
  expect(actions).toContain('broker.account.disabled');
  expect(actions).toContain('broker.account.enabled');
  expect((await services.persons.get(person.personId)).status).toBe('active');
});

test('records an invitation without treating the broker as the person', async ({
  database,
}) => {
  const services = hub(database);
  await casdoorProvider(services);
  const person = await services.persons.create({
    displayName: 'Grace',
    username: 'grace',
  });
  const { adapter } = fakeAdapter({
    async createOrInviteAccount() {
      return { subject: 'invite-sub', status: 'invited' };
    },
  });
  const broker = brokerFor(services, adapter);
  const invited = await broker.createOrInviteAccount({
    personId: person.personId,
    brokerId: 'casdoor',
  });
  expect(invited).toMatchObject({ status: 'invited', outcome: 'invited' });
  expect(person.personId).not.toBe(invited.brokerSubject);
  const actions = (await services.audit.list({ pageSize: 100 })).items.map(
    (event) => event.action,
  );
  expect(actions).toContain('broker.account.invited');
});

test('rejects a non-Casdoor provider before calling an adapter', async ({
  database,
}) => {
  const services = hub(database);
  await services.providers.create({
    providerId: 'oidc-a',
    providerType: 'oidc',
    displayName: 'OIDC',
    issuer: 'https://idp.example',
  });
  const person = await services.persons.create({ displayName: 'Grace' });
  let called = false;
  const { adapter } = fakeAdapter({
    async createOrInviteAccount(input) {
      called = true;
      return { subject: input.personId, status: 'created' };
    },
  });
  const broker = brokerFor(services, adapter);
  await expect(
    broker.createOrInviteAccount({
      personId: person.personId,
      brokerId: 'oidc-a',
    }),
  ).rejects.toMatchObject({ reason: 'IDENTITY_HUB_BROKER_UNSUPPORTED' });
  expect(called).toBe(false);
});

test('stores the client id and secret reference, and returns the secret once', async ({
  database,
}) => {
  const services = hub(database);
  await casdoorProvider(services);
  await services.apps.register({ appId: 'meeting', displayName: 'Meeting' });
  const deployment = await services.deployments.create({
    appId: 'meeting',
    environment: 'test',
    publicOrigin: 'https://meeting.example',
  });
  const { adapter } = fakeAdapter();
  const broker = brokerFor(services, adapter);
  const registered = await broker.registerClient({
    deploymentId: deployment.deploymentId,
    brokerId: 'casdoor',
    redirectUris: ['https://meeting.example/cb'],
    postLogoutRedirectUris: ['https://meeting.example/'],
  });
  expect(registered.clientSecret).toBe(CLIENT_SECRET);
  expect(registered.clientSecretRef).toBe(
    'env:IDENTITY_HUB_OIDC_CLIENT_SECRET_MEETING_TEST',
  );
  const stored = await services.deployments.get(deployment.deploymentId);
  expect(stored.oidcClientId).toBe('client-1');
  expect(stored.issuer).toBe('https://idp.example');
  expect(stored.redirectUris).toEqual(['https://meeting.example/cb']);
  expect(stored.metadata).toMatchObject({
    clientSecretRef: 'env:IDENTITY_HUB_OIDC_CLIENT_SECRET_MEETING_TEST',
  });
  const snapshot = await dump(services);
  expect(snapshot).not.toContain(CLIENT_SECRET);
  expect(snapshot).not.toContain(BROKER_SECRET);
  const actions = (await services.audit.list({ pageSize: 100 })).items.map(
    (event) => event.action,
  );
  expect(actions).toContain('broker.client.registered');
});

test('does not update the deployment when client registration fails', async ({
  database,
}) => {
  const services = hub(database);
  await casdoorProvider(services);
  await services.apps.register({ appId: 'meeting', displayName: 'Meeting' });
  const deployment = await services.deployments.create({
    appId: 'meeting',
    environment: 'test',
  });
  const { adapter } = fakeAdapter({
    async registerClient() {
      throw hubError(
        'FAILED_PRECONDITION',
        'IDENTITY_HUB_BROKER_BLOCKED',
        'Casdoor add-application failed.',
      );
    },
  });
  const broker = brokerFor(services, adapter);
  await expect(
    broker.registerClient({
      deploymentId: deployment.deploymentId,
      brokerId: 'casdoor',
      redirectUris: ['https://meeting.example/cb'],
    }),
  ).rejects.toMatchObject({ reason: 'IDENTITY_HUB_BROKER_BLOCKED' });
  const stored = await services.deployments.get(deployment.deploymentId);
  expect(stored.oidcClientId).toBeNull();
  expect(await dump(services)).not.toContain(CLIENT_SECRET);
});

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function adapterWith(fetchImpl: typeof fetch): CasdoorProvisioningAdapter {
  return new CasdoorProvisioningAdapter({
    endpoint: 'https://idp.example',
    organization: 'built-in',
    clientId: 'hub-admin',
    clientSecret: BROKER_SECRET,
    fetchImpl,
  });
}

describe('CasdoorProvisioningAdapter', () => {
  it('creates an account only after Casdoor returns a subject id', async () => {
    const calls: { url: string; body?: string }[] = [];
    const adapter = adapterWith(async (input, init) => {
      const url = new URL(String(input));
      calls.push({
        url: url.pathname,
        body: init?.body ? String(init.body) : undefined,
      });
      expect(url.searchParams.get('clientSecret')).toBe(BROKER_SECRET);
      if (url.pathname.endsWith('/api/add-user')) {
        const posted = JSON.parse(String(init?.body)) as { password?: string };
        expect(posted.password).toBeUndefined();
        return jsonResponse({ status: 'ok', data: 'Affected' });
      }
      return jsonResponse({
        status: 'ok',
        data: { id: 'sub-9', owner: 'built-in', name: 'ada' },
      });
    });
    await expect(
      adapter.createOrInviteAccount({
        personId: 'person-1',
        username: 'ada',
        displayName: 'Ada',
        email: 'ada@example.com',
      }),
    ).resolves.toEqual({ subject: 'sub-9', status: 'created' });
    expect(calls.map((call) => call.url)).toEqual([
      '/api/add-user',
      '/api/get-user',
    ]);
  });

  it('links an existing Casdoor user instead of inventing a subject', async () => {
    const adapter = adapterWith(async (input) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith('/api/add-user')) {
        return jsonResponse({
          status: 'error',
          msg: 'The user already exists',
        });
      }
      return jsonResponse({
        status: 'ok',
        data: { id: 'sub-existing', owner: 'built-in', name: 'ada' },
      });
    });
    await expect(
      adapter.createOrInviteAccount({
        personId: 'person-1',
        username: 'ada',
        displayName: 'Ada',
      }),
    ).resolves.toEqual({ subject: 'sub-existing', status: 'linked' });
  });

  it('fails closed when Casdoor does not return a subject id', async () => {
    const adapter = adapterWith(async () =>
      jsonResponse({ status: 'ok', data: { name: 'ada', owner: 'built-in' } }),
    );
    await expect(
      adapter.createOrInviteAccount({
        personId: 'person-1',
        username: 'ada',
        displayName: 'Ada',
      }),
    ).rejects.toMatchObject({ reason: 'IDENTITY_HUB_BROKER_BLOCKED' });
  });

  it('redacts the client secret when Casdoor rejects the call', async () => {
    const adapter = adapterWith(async () =>
      jsonResponse({
        status: 'error',
        msg: `rejected ${BROKER_SECRET}`,
      }),
    );
    await expect(
      adapter.createOrInviteAccount({
        personId: 'person-1',
        username: 'ada',
        displayName: 'Ada',
      }),
    ).rejects.toThrow(/\[redacted\]/u);
    await expect(
      adapter.createOrInviteAccount({
        personId: 'person-1',
        username: 'ada',
        displayName: 'Ada',
      }),
    ).rejects.not.toThrow(BROKER_SECRET);
  });

  it('does not report a disabled account when update-user fails', async () => {
    const bodies: unknown[] = [];
    const adapter = adapterWith(async (input, init) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith('/api/get-user')) {
        expect(url.searchParams.get('userId')).toBe('sub-9');
        return jsonResponse({
          status: 'ok',
          data: {
            owner: 'built-in',
            name: 'ada',
            id: 'sub-9',
            isForbidden: false,
            password: 'hashed-secret',
          },
        });
      }
      bodies.push(JSON.parse(String(init?.body)));
      return jsonResponse({ status: 'error', msg: 'update failed' });
    });
    await expect(
      adapter.disableAccount({ subject: 'sub-9' }),
    ).rejects.toMatchObject({ reason: 'IDENTITY_HUB_BROKER_BLOCKED' });
    expect(bodies[0]).toMatchObject({
      isForbidden: true,
      password: '***',
    });
    expect(JSON.stringify(bodies[0])).not.toContain('hashed-secret');
  });

  it('returns a client secret once and does not treat a failed registration as success', async () => {
    let sent = '';
    const failing = adapterWith(async (_input, init) => {
      sent = (JSON.parse(String(init?.body)) as { clientSecret: string })
        .clientSecret;
      return jsonResponse({
        status: 'error',
        msg: `nope ${sent}`,
      });
    });
    await expect(
      failing.registerClient({
        deploymentId: 'meeting-test',
        name: 'Meeting test',
        redirectUris: ['https://meeting.example/cb'],
      }),
    ).rejects.toMatchObject({ reason: 'IDENTITY_HUB_BROKER_BLOCKED' });
    expect(sent.length).toBeGreaterThan(0);
    await expect(
      failing.registerClient({
        deploymentId: 'meeting-test',
        name: 'Meeting test',
        redirectUris: ['https://meeting.example/cb'],
      }),
    ).rejects.not.toThrow(sent);

    const created = adapterWith(async (_input, init) => {
      const body = JSON.parse(String(init?.body)) as {
        clientId: string;
        clientSecret: string;
      };
      sent = body.clientSecret;
      return jsonResponse({ status: 'ok', data: 'Affected' });
    });
    const registration = await created.registerClient({
      deploymentId: 'meeting-test',
      name: 'Meeting test',
      redirectUris: ['https://meeting.example/cb'],
    });
    expect(registration.clientId).toMatch(/^[a-f0-9]+$/u);
    expect(registration.clientSecret).toBe(sent);
    expect(registration.clientSecretRef).toBe(
      'env:IDENTITY_HUB_OIDC_CLIENT_SECRET_MEETING_TEST',
    );
    expect(registration.clientSecretRef).not.toContain(
      registration.clientSecret,
    );
  });
});

describe.skipIf(process.env.CASDOOR_BROKER_INTEGRATION !== '1')(
  'Casdoor provisioning live',
  () => {
    it('does not report success for rejected credentials', async () => {
      const endpoint = process.env.CASDOOR_ENDPOINT?.trim();
      if (!endpoint) {
        throw new Error('CASDOOR_ENDPOINT is required for the live probe.');
      }
      const adapter = new CasdoorProvisioningAdapter({
        endpoint,
        organization: process.env.CASDOOR_ORGANIZATION?.trim() || 'built-in',
        clientId: 'not-a-client',
        clientSecret: 'not-a-secret',
      });
      await expect(
        adapter.createOrInviteAccount({
          personId: 'probe',
          username: 'hub-broker-probe',
          displayName: 'Probe',
        }),
      ).rejects.toMatchObject({ reason: 'IDENTITY_HUB_BROKER_BLOCKED' });
    });
  },
);
