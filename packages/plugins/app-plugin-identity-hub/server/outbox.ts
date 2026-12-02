import type { DatabaseConnection } from '@nocobase/db';
import type {
  MessageBrokerService,
  OutgoingMessage,
} from '@nocobase/message-broker';

/**
 * Logical publisher Identity Hub binds under `messageBroker.backends.*.publishers`.
 * Production publishes with `messageBroker.publisher('identity-hub').publish(message, { transaction })`.
 */
export const IDENTITY_HUB_PUBLISHER = 'identity-hub';

/** PRD event envelope version. */
export const IDENTITY_HUB_EVENT_SCHEMA_VERSION = 1;

/**
 * One identity-hub change published in the same transaction as the row and the audit event.
 *
 * `type` stays the audit action stored on `identityHubAuditEvents`.
 * `MessageBrokerOutboxPublisher` maps that action to the PRD `eventType`.
 * Tests use `InMemoryOutboxPublisher`. Production uses the message broker when it is bound,
 * and `NoopOutboxPublisher` when the application has not registered one.
 */
export interface IdentityHubOutboxMessage {
  readonly type: string;
  readonly entityType: string;
  readonly entityId: string;
  readonly payload: Readonly<Record<string, unknown>>;
  readonly eventId?: string;
  readonly occurredAt?: string;
  readonly actorId?: string | null;
  readonly personId?: string | null;
  readonly appId?: string | null;
  readonly correlationId?: string | null;
}

export interface OutboxPublisher {
  publish(
    message: IdentityHubOutboxMessage,
    options: { readonly transaction: DatabaseConnection },
  ): Promise<void>;
}

/** Body of an Identity Hub lifecycle event. `messageId` repeats `eventId`. */
export interface IdentityHubEventBody {
  readonly eventId: string;
  readonly eventType: string;
  readonly schemaVersion: typeof IDENTITY_HUB_EVENT_SCHEMA_VERSION;
  readonly occurredAt: string;
  readonly personId: string | null;
  readonly appId: string | null;
  readonly registryId: string | null;
  readonly deploymentId: string | null;
  readonly revision: number | null;
  readonly actor: string | null;
  readonly correlationId: string | null;
  readonly details: Readonly<Record<string, unknown>>;
}

/**
 * Audit action → PRD event type.
 * Actions that already match the PRD are listed so the contract is visible.
 * Unlisted `organization.*` and `department.*` actions become `*.changed`.
 * Unlisted `identity.*` actions become `person.identity.*`.
 * Anything else is published under the stored audit action.
 */
const AUDIT_ACTION_EVENT_TYPES: Readonly<Record<string, string>> = {
  'person.created': 'person.created',
  'person.updated': 'person.updated',
  'person.disabled': 'person.disabled',
  'person.enabled': 'person.reactivated',
  'person.merged': 'person.merged',
  'identity.linked': 'person.identity.linked',
  'identity.updated': 'person.identity.updated',
  'identity.unlinked': 'person.identity.unlinked',
  'organization.created': 'organization.changed',
  'organization.updated': 'organization.changed',
  'department.created': 'department.changed',
  'department.updated': 'department.changed',
  'app.registered': 'app.registry.created',
  'app.updated': 'app.registry.updated',
  'deployment.registered': 'app.registry.created',
  'deployment.updated': 'app.registry.updated',
  'membership.granted': 'app.membership.granted',
  'membership.revoked': 'app.membership.revoked',
  'membership.suspended': 'app.membership.suspended',
  'app.admission.approved': 'app.admission.approved',
  'app.admission.rejected': 'app.admission.rejected',
  'app.manifest.updated': 'app.manifest.updated',
  'role.created': 'app.role.updated',
  'role.updated': 'app.role.updated',
  'role.assigned': 'app.role.assigned',
  'role.revoked': 'app.role.revoked',
  'app.policy.published': 'app.policy.published',
};

export function auditActionEventType(action: string): string {
  const mapped = AUDIT_ACTION_EVENT_TYPES[action];
  if (mapped) return mapped;
  if (action.startsWith('organization.')) return 'organization.changed';
  if (action.startsWith('department.')) return 'department.changed';
  if (action.startsWith('identity.')) return `person.${action}`;
  return action;
}

export function toIdentityHubOutgoingMessage(
  message: IdentityHubOutboxMessage,
): OutgoingMessage<IdentityHubEventBody> {
  const eventId = nonEmpty(message.eventId);
  if (!eventId) {
    throw new Error(
      'Identity Hub cannot publish an outbox message without an eventId.',
    );
  }
  const personId =
    nonEmpty(message.personId) ??
    (message.entityType === 'person' ? message.entityId : null);
  const appId =
    nonEmpty(message.appId) ??
    (message.entityType === 'app' ? message.entityId : null) ??
    nonEmpty(message.payload.appId);
  const registryId =
    nonEmpty(message.payload.deploymentId) ??
    (message.entityType === 'deployment' ? message.entityId : null);
  const eventType = auditActionEventType(message.type);
  const occurredAt = nonEmpty(message.occurredAt) ?? new Date().toISOString();
  const correlationId = nonEmpty(message.correlationId);
  const body: IdentityHubEventBody = {
    eventId,
    eventType,
    schemaVersion: IDENTITY_HUB_EVENT_SCHEMA_VERSION,
    occurredAt,
    personId,
    appId,
    registryId,
    deploymentId: registryId,
    revision: revisionOf(message.payload),
    actor: nonEmpty(message.actorId),
    correlationId,
    details: message.payload,
  };
  const key = personId ?? registryId ?? appId ?? message.entityId;
  return {
    body,
    messageId: eventId,
    type: eventType,
    timestamp: new Date(occurredAt),
    key,
    headers: {
      eventId,
      eventType,
      schemaVersion: String(IDENTITY_HUB_EVENT_SCHEMA_VERSION),
      occurredAt,
    },
    ...(correlationId ? { correlationId } : {}),
  };
}

export class NoopOutboxPublisher implements OutboxPublisher {
  public publish(
    _message: IdentityHubOutboxMessage,
    _options: { readonly transaction: DatabaseConnection },
  ): Promise<void> {
    return Promise.resolve();
  }
}

export class InMemoryOutboxPublisher implements OutboxPublisher {
  public readonly messages: IdentityHubOutboxMessage[] = [];

  public publish(
    message: IdentityHubOutboxMessage,
    _options: { readonly transaction: DatabaseConnection },
  ): Promise<void> {
    this.messages.push(message);
    return Promise.resolve();
  }
}

/**
 * Writes the PRD envelope into the application's message-broker outbox.
 * The broker rejects a publisher that the configured backend does not declare.
 * A transactional publish also fails when the message-broker plugin has not registered an outbox.
 */
export class MessageBrokerOutboxPublisher implements OutboxPublisher {
  public constructor(private readonly broker: () => MessageBrokerService) {}

  public async publish(
    message: IdentityHubOutboxMessage,
    options: { readonly transaction: DatabaseConnection },
  ): Promise<void> {
    await this.broker()
      .publisher(IDENTITY_HUB_PUBLISHER)
      .publish(toIdentityHubOutgoingMessage(message), {
        transaction: options.transaction,
      });
  }
}

function nonEmpty(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value : null;
}

function revisionOf(details: Readonly<Record<string, unknown>>): number | null {
  const value = details.revision ?? details.version;
  return typeof value === 'number' && Number.isInteger(value) ? value : null;
}
