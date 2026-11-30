import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { createDatabaseTest } from '@nocobase/app-testing/server';
import type { DatabaseManager } from '@nocobase/db';
import {
  createMessageBrokerService,
  type MessageBrokerLogger,
  type MessageBrokerService,
} from '@nocobase/message-broker';
import { MessageBrokerStore } from '@nocobase/app-plugin-message-broker/server';
import { afterEach, expect, it, vi } from 'vitest';

import {
  IDENTITY_HUB_PUBLISHER,
  MessageBrokerOutboxPublisher,
  auditActionEventType,
} from '../../server/outbox.js';
import { HubRuntime } from '../../server/runtime.js';
import { createIdentityHubServices } from '../../server/services/create.js';
import { tables } from '../../server/tables.js';
import { clearDatabaseEnv } from '../helpers/clear-db-env.js';

clearDatabaseEnv();

const require = createRequire(import.meta.url);

function packageMigrations(packageName: string): string {
  return path.join(
    path.dirname(require.resolve(`${packageName}/package.json`)),
    'database',
    'migrations',
  );
}

const test = createDatabaseTest({
  migrations: [
    {
      packageName: '@nocobase/app-plugin-identity-hub',
      directory: fileURLToPath(
        new URL('../../database/migrations', import.meta.url),
      ),
    },
    {
      packageName: '@nocobase/app-plugin-message-broker',
      directory: packageMigrations('@nocobase/app-plugin-message-broker'),
    },
  ],
});

const silent: MessageBrokerLogger = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
};

const OUTBOX = 'messageBrokerOutbox';
const INBOX = 'messageBrokerInbox';

interface OutboxRow {
  readonly messageId: string;
  readonly type: string | null;
  readonly body: Uint8Array;
  readonly headers: Record<string, string>;
  readonly correlationId: string | null;
}

interface Opened {
  readonly broker: MessageBrokerService;
  readonly services: ReturnType<typeof createIdentityHubServices>;
  readonly delivered: string[];
  readonly inboxCalls: { count: number };
  readonly commits: { count: number };
}

const cleanups: (() => Promise<void>)[] = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

function outboxRows(database: DatabaseManager): Promise<OutboxRow[]> {
  return database
    .repository<OutboxRow>(OUTBOX)
    .findMany({ sort: (sort) => sort.field('id').asc() });
}

function eventBody(row: OutboxRow): Record<string, unknown> {
  return JSON.parse(Buffer.from(row.body).toString('utf8')) as Record<
    string,
    unknown
  >;
}

async function open(database: DatabaseManager): Promise<Opened> {
  let nextId = 1;
  const delivered: string[] = [];
  const inboxCalls = { count: 0 };
  const commits = { count: 0 };
  const broker = createMessageBrokerService(
    {
      default: 'memory',
      backends: {
        memory: {
          adapter: 'inMemory',
          publishers: {
            [IDENTITY_HUB_PUBLISHER]: { topic: IDENTITY_HUB_PUBLISHER },
          },
          subscriptions: {
            localUsers: { topic: IDENTITY_HUB_PUBLISHER },
          },
        },
      },
    },
    { appName: 'identity-center', logger: silent },
  );
  const store = new MessageBrokerStore({
    database: () => database,
    generateId: () => nextId++,
    onCommitted: () => {
      commits.count += 1;
    },
  });
  broker.registerOutbox(store);
  broker.registerInbox({
    process: async (subscription, messageId, run) => {
      const outcome = await store.process(subscription, messageId, run);
      inboxCalls.count += 1;
      return outcome;
    },
  });
  broker.subscription('localUsers', { inbox: true }).consume((message) => {
    delivered.push(message.messageId);
  });
  await broker.setup();
  cleanups.push(() => broker.shutdown());
  const services = createIdentityHubServices(
    new HubRuntime(database, new MessageBrokerOutboxPublisher(() => broker)),
  );
  return { broker, services, delivered, inboxCalls, commits };
}

it('maps stored audit actions onto PRD event types', () => {
  expect(auditActionEventType('person.enabled')).toBe('person.reactivated');
  expect(auditActionEventType('person.created')).toBe('person.created');
  expect(auditActionEventType('person.disabled')).toBe('person.disabled');
  expect(auditActionEventType('person.merged')).toBe('person.merged');
  expect(auditActionEventType('identity.linked')).toBe(
    'person.identity.linked',
  );
  expect(auditActionEventType('identity.unlinked')).toBe(
    'person.identity.unlinked',
  );
  expect(auditActionEventType('identity.updated')).toBe(
    'person.identity.updated',
  );
  expect(auditActionEventType('organization.created')).toBe(
    'organization.changed',
  );
  expect(auditActionEventType('organization.archived')).toBe(
    'organization.changed',
  );
  expect(auditActionEventType('department.updated')).toBe('department.changed');
  expect(auditActionEventType('membership.granted')).toBe(
    'app.membership.granted',
  );
  expect(auditActionEventType('membership.revoked')).toBe(
    'app.membership.revoked',
  );
  expect(auditActionEventType('membership.suspended')).toBe(
    'app.membership.suspended',
  );
  expect(auditActionEventType('app.registered')).toBe('app.registry.created');
  expect(auditActionEventType('app.updated')).toBe('app.registry.updated');
  expect(auditActionEventType('deployment.registered')).toBe(
    'app.registry.created',
  );
  expect(auditActionEventType('deployment.updated')).toBe(
    'app.registry.updated',
  );
  expect(auditActionEventType('app.admission.approved')).toBe(
    'app.admission.approved',
  );
  expect(auditActionEventType('app.admission.rejected')).toBe(
    'app.admission.rejected',
  );
  expect(auditActionEventType('provider.created')).toBe('provider.created');
  expect(IDENTITY_HUB_PUBLISHER).toBe('identity-hub');
});

test('AC-ID-09 rolls back the outbox row with the business write', async ({
  database,
}) => {
  const { services, commits } = await open(database);
  const person = await services.persons.create({ displayName: 'Ada' });
  expect(commits.count).toBe(1);
  const before = await outboxRows(database);
  await expect(
    database.transaction(async (connection) => {
      await connection.query
        .updateTable(tables.persons)
        .set({ displayName: 'Changed' })
        .where('personId', '=', person.personId)
        .execute();
      await services.audit.append(
        {
          action: 'person.enabled',
          actorId: 'admin',
          personId: person.personId,
          requestId: 'corr-rollback',
          entityType: 'person',
          entityId: person.personId,
          details: { status: 'active', version: 2 },
        },
        connection,
      );
      throw new Error('business failure');
    }),
  ).rejects.toThrow('business failure');
  expect((await services.persons.get(person.personId)).displayName).toBe('Ada');
  expect((await services.audit.list({ action: 'person.enabled' })).total).toBe(
    0,
  );
  expect(await outboxRows(database)).toEqual(before);
  expect(commits.count).toBe(1);
  expect(
    (await outboxRows(database)).some(
      (row) => row.type === 'person.reactivated',
    ),
  ).toBe(false);
});

test('AC-ID-09 publishes the PRD envelope and keeps the stored audit action', async ({
  database,
}) => {
  const { services } = await open(database);
  const person = await services.persons.create({ displayName: 'Ada' });
  const actor = { actorId: 'admin', requestId: 'corr-9' };
  await services.persons.disable(person.personId, actor);
  const enabled = await services.persons.enable(person.personId, actor);
  const audit = await services.audit.list({ action: 'person.enabled' });
  expect(audit.total).toBe(1);
  expect(audit.items[0]).toMatchObject({
    action: 'person.enabled',
    actorId: 'admin',
    requestId: 'corr-9',
    personId: person.personId,
  });
  const row = (await outboxRows(database)).find(
    (item) => item.type === 'person.reactivated',
  );
  expect(row).toBeDefined();
  expect(row?.messageId).toBe(audit.items[0]?.eventId);
  expect(row?.correlationId).toBe('corr-9');
  expect(row?.headers).toMatchObject({
    eventId: audit.items[0]?.eventId,
    eventType: 'person.reactivated',
    schemaVersion: '1',
  });
  expect(eventBody(row!)).toMatchObject({
    eventId: audit.items[0]?.eventId,
    eventType: 'person.reactivated',
    schemaVersion: 1,
    occurredAt: audit.items[0]?.createdAt,
    personId: person.personId,
    appId: null,
    registryId: null,
    deploymentId: null,
    revision: enabled.version,
    actor: 'admin',
    correlationId: 'corr-9',
    details: { status: 'active', version: enabled.version },
  });
});

test('AC-ID-09 dedupes a repeated messageId when the inbox is registered', async ({
  database,
}) => {
  const { broker, delivered, inboxCalls } = await open(database);
  const message = {
    body: { eventType: 'person.disabled', personId: 'person-1' },
    messageId: 'evt-dup',
    type: 'person.disabled',
  };
  await broker.publisher(IDENTITY_HUB_PUBLISHER).publish(message);
  await vi.waitFor(() => expect(inboxCalls.count).toBe(1));
  expect(delivered).toEqual(['evt-dup']);
  expect(await database.repository(INBOX).count()).toBe(1);
  await broker.publisher(IDENTITY_HUB_PUBLISHER).publish(message);
  await vi.waitFor(() => expect(inboxCalls.count).toBe(2));
  expect(delivered).toEqual(['evt-dup']);
  expect(await database.repository(INBOX).count()).toBe(1);
});
