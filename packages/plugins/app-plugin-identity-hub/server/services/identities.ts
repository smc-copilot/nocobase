import {
  isUniqueConstraintViolation,
  type DatabaseConnection,
} from '@nocobase/db';

import { oidcIdentityKey, normalizeIssuer } from '../adapters/support.js';
import type { VerifiedIdentity } from '../adapters/types.js';
import { hubError } from '../errors.js';
import type { ActorContext, IdentityStatus } from '../model.js';
import { buildIdentityKey } from '../model.js';
import {
  blankToNull,
  iso,
  isoOrNull,
  str,
  strOrNull,
  toDate,
  toDateOrNull,
} from '../rows.js';
import type { HubRuntime } from '../runtime.js';
import { tables } from '../tables.js';
import type { IdentityAuditLog } from './audit.js';
import type { PersonService } from './persons.js';

export interface LinkPreviewInput {
  readonly providerId: string;
  readonly subject: string;
  readonly issuer?: string | null;
  readonly externalId?: string | null;
  /** Accepted and ignored for matching. Email never selects a person. */
  readonly email?: string | null;
}

export interface LinkInput extends LinkPreviewInput {
  readonly personId: string;
  readonly externalUsername?: string | null;
}

export interface IdentityView {
  readonly identityId: string;
  readonly personId: string;
  readonly providerId: string;
  readonly providerType: string;
  readonly issuer: string | null;
  readonly subject: string;
  readonly externalId: string | null;
  readonly externalUsername: string | null;
  readonly identityKey: string;
  readonly status: IdentityStatus;
  readonly verifiedAt: string | null;
  readonly lastAuthenticatedAt: string | null;
  readonly lastSyncedAt: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface LinkPreview {
  readonly identityKey: string;
  readonly existingIdentity: IdentityView | null;
  readonly suggestedPersonId: string | null;
  readonly emailMatchIgnored: boolean;
}

const identityStatuses = new Set<IdentityStatus>([
  'active',
  'disabled',
  'pending',
  'unlinked',
]);

export class IdentityLinkService {
  public constructor(
    private readonly runtime: HubRuntime,
    private readonly audit: IdentityAuditLog,
    private readonly persons: PersonService,
  ) {}

  public async linkPreview(input: LinkPreviewInput): Promise<LinkPreview> {
    const identityKey = buildIdentityKey(input);
    const existing = await this.findByKey(input.providerId, identityKey);
    const email = blankToNull(input.email);
    const emailOwner = email
      ? await this.persons.findByEmail(email)
      : undefined;
    const emailMatchIgnored = Boolean(
      emailOwner && emailOwner.personId !== existing?.personId,
    );
    return {
      identityKey,
      existingIdentity: existing ?? null,
      suggestedPersonId: existing?.personId ?? null,
      emailMatchIgnored,
    };
  }

  public async link(
    input: LinkInput,
    actor?: ActorContext,
  ): Promise<IdentityView> {
    const person = await this.persons.get(input.personId);
    const provider = await this.requireProvider(input.providerId);
    const identityKey = buildIdentityKey(input);
    const subject = input.subject.trim();
    if (!subject) {
      throw hubError(
        'INVALID_ARGUMENT',
        'IDENTITY_HUB_SUBJECT_REQUIRED',
        'An identity needs a subject.',
      );
    }
    try {
      return await this.runtime.transaction(async (connection) => {
        const now = this.runtime.now();
        const existing = await this.findByKey(
          input.providerId,
          identityKey,
          connection,
        );
        if (existing && existing.status !== 'unlinked') {
          throw hubError(
            'ALREADY_EXISTS',
            'IDENTITY_HUB_IDENTITY_ALREADY_LINKED',
            'This provider identity is already linked.',
            { identityId: existing.identityId, personId: existing.personId },
          );
        }
        const identityId = existing?.identityId ?? this.runtime.id();
        if (existing) {
          await connection.query
            .updateTable(tables.identities)
            .set({
              personId: person.personId,
              providerType: provider.providerType,
              issuer: blankToNull(input.issuer),
              subject,
              externalId: blankToNull(input.externalId),
              externalUsername: blankToNull(input.externalUsername),
              status: 'active',
              updatedAt: now,
            })
            .where('identityId', '=', identityId)
            .execute();
        } else {
          await connection.query
            .insertInto(tables.identities)
            .values({
              identityId,
              personId: person.personId,
              providerId: provider.providerId,
              providerType: provider.providerType,
              issuer: blankToNull(input.issuer),
              subject,
              externalId: blankToNull(input.externalId),
              externalUsername: blankToNull(input.externalUsername),
              identityKey,
              status: 'active',
              verifiedAt: null,
              lastAuthenticatedAt: null,
              lastSyncedAt: null,
              createdAt: now,
              updatedAt: now,
            })
            .execute();
        }
        const stored = await this.require(identityId, connection);
        await this.audit.append(
          {
            action: 'identity.linked',
            actorId: actor?.actorId,
            personId: person.personId,
            providerId: provider.providerId,
            requestId: actor?.requestId,
            entityType: 'identity',
            entityId: identityId,
            details: { identityKey, subject },
          },
          connection,
        );
        return stored;
      });
    } catch (error) {
      if (isUniqueConstraintViolation(error)) {
        throw hubError(
          'ALREADY_EXISTS',
          'IDENTITY_HUB_IDENTITY_ALREADY_LINKED',
          'This provider identity is already linked.',
        );
      }
      throw error;
    }
  }

  public findByIdentityKey(
    providerId: string,
    identityKey: string,
  ): Promise<IdentityView | undefined> {
    return this.findByKey(providerId, identityKey);
  }

  /**
   * Inserts a verified provider identity or refreshes the same key.
   * A second link with the same key keeps one row and updates mutable attributes.
   */
  public async upsertVerified(
    personId: string,
    verified: VerifiedIdentity,
    actor?: ActorContext,
  ): Promise<IdentityView> {
    const person = await this.persons.get(personId);
    const provider = await this.requireProvider(verified.providerId);
    const identityKey = verified.identityKey.trim();
    const subject = verified.subject.trim();
    if (!identityKey || !subject) {
      throw hubError(
        'INVALID_ARGUMENT',
        'IDENTITY_HUB_SUBJECT_REQUIRED',
        'A verified identity needs a subject and identity key.',
      );
    }
    try {
      return await this.runtime.transaction(async (connection) => {
        const now = this.runtime.now();
        const existing = await this.findByKey(
          verified.providerId,
          identityKey,
          connection,
        );
        if (
          existing &&
          existing.status !== 'unlinked' &&
          existing.personId !== person.personId
        ) {
          throw hubError(
            'ALREADY_EXISTS',
            'IDENTITY_HUB_IDENTITY_ALREADY_LINKED',
            'This provider identity is already linked.',
            { identityId: existing.identityId, personId: existing.personId },
          );
        }
        const identityId = existing?.identityId ?? this.runtime.id();
        const values = {
          personId: person.personId,
          providerType: provider.providerType,
          issuer: blankToNull(verified.issuer),
          subject,
          externalId: blankToNull(verified.externalId ?? identityKey),
          externalUsername: blankToNull(verified.externalUsername),
          status: 'active' as const,
          lastSyncedAt: now,
          updatedAt: now,
        };
        if (existing) {
          await connection.query
            .updateTable(tables.identities)
            .set(values)
            .where('identityId', '=', identityId)
            .execute();
        } else {
          await connection.query
            .insertInto(tables.identities)
            .values({
              ...values,
              identityId,
              providerId: provider.providerId,
              identityKey,
              verifiedAt: now,
              lastAuthenticatedAt: null,
              createdAt: now,
            })
            .execute();
        }
        const stored = await this.require(identityId, connection);
        await this.audit.append(
          {
            action: existing ? 'identity.updated' : 'identity.linked',
            actorId: actor?.actorId,
            personId: person.personId,
            providerId: provider.providerId,
            requestId: actor?.requestId,
            entityType: 'identity',
            entityId: identityId,
            details: { identityKey, subject },
          },
          connection,
        );
        return stored;
      });
    } catch (error) {
      if (isUniqueConstraintViolation(error)) {
        throw hubError(
          'ALREADY_EXISTS',
          'IDENTITY_HUB_IDENTITY_ALREADY_LINKED',
          'This provider identity is already linked.',
        );
      }
      throw error;
    }
  }

  public async unlink(
    input: { readonly providerId: string; readonly identityId: string },
    actor?: ActorContext,
  ): Promise<IdentityView> {
    const current = await this.require(input.identityId);
    if (current.providerId !== input.providerId) {
      throw hubError(
        'NOT_FOUND',
        'IDENTITY_HUB_IDENTITY_NOT_FOUND',
        'The identity was not found on this provider.',
      );
    }
    if (current.status === 'unlinked') return current;
    return this.runtime.transaction(async (connection) => {
      const now = this.runtime.now();
      await connection.query
        .updateTable(tables.identities)
        .set({ status: 'unlinked', updatedAt: now })
        .where('identityId', '=', current.identityId)
        .execute();
      await this.audit.append(
        {
          action: 'identity.unlinked',
          actorId: actor?.actorId,
          personId: current.personId,
          providerId: current.providerId,
          requestId: actor?.requestId,
          entityType: 'identity',
          entityId: current.identityId,
          details: { identityKey: current.identityKey },
        },
        connection,
      );
      return this.require(current.identityId, connection);
    });
  }

  /**
   * Active person identity for a verified issuer and subject.
   * Matches the OIDC identity key and the hub identity key, then the stored issuer and subject.
   */
  public async findActiveByIssuerSubject(
    issuer: string,
    subject: string,
  ): Promise<IdentityView> {
    const trimmedIssuer = issuer.trim();
    const trimmedSubject = subject.trim();
    if (!trimmedIssuer || !trimmedSubject) {
      throw hubError(
        'INVALID_ARGUMENT',
        'IDENTITY_HUB_OIDC_SUBJECT_REQUIRED',
        'A verified identity needs an issuer and a subject.',
      );
    }
    const normalizedIssuer = normalizeIssuer(trimmedIssuer);
    const keys = new Set<string>([
      oidcIdentityKey(trimmedIssuer, trimmedSubject),
      buildIdentityKey({ issuer: trimmedIssuer, subject: trimmedSubject }),
      buildIdentityKey({ issuer: normalizedIssuer, subject: trimmedSubject }),
    ]);
    const connection = this.runtime.database.connection();
    const rows = new Map<string, Record<string, unknown>>();
    const remember = (found: readonly Record<string, unknown>[]): void => {
      for (const row of found) rows.set(str(row.identityId), row);
    };
    remember(
      await connection.query
        .selectFrom(tables.identities)
        .selectAll()
        .where('subject', '=', trimmedSubject)
        .execute(),
    );
    for (const identityKey of keys) {
      remember(
        await connection.query
          .selectFrom(tables.identities)
          .selectAll()
          .where('identityKey', '=', identityKey)
          .execute(),
      );
    }
    const matching = [...rows.values()]
      .map((row) => toIdentity(row))
      .filter((item) => {
        if (keys.has(item.identityKey)) return true;
        const rowIssuer = item.issuer ? normalizeIssuer(item.issuer) : '';
        return (
          rowIssuer === normalizedIssuer &&
          item.subject.trim() === trimmedSubject
        );
      });
    const active = matching.filter((item) => item.status === 'active');
    if (matching.length === 0) {
      throw hubError(
        'NOT_FOUND',
        'IDENTITY_HUB_IDENTITY_NOT_FOUND',
        'No linked identity matches this issuer and subject.',
      );
    }
    if (active.length === 0) {
      throw hubError(
        'FAILED_PRECONDITION',
        'IDENTITY_HUB_IDENTITY_NOT_ACTIVE',
        'The linked identity is not active.',
      );
    }
    const personIds = new Set(active.map((item) => item.personId));
    if (personIds.size > 1) {
      throw hubError(
        'FAILED_PRECONDITION',
        'IDENTITY_HUB_IDENTITY_AMBIGUOUS',
        'More than one person matches this issuer and subject.',
      );
    }
    const chosen = active[0];
    if (!chosen) {
      throw hubError(
        'NOT_FOUND',
        'IDENTITY_HUB_IDENTITY_NOT_FOUND',
        'No linked identity matches this issuer and subject.',
      );
    }
    return chosen;
  }

  public async listForPerson(
    personId: string,
  ): Promise<readonly IdentityView[]> {
    const rows = await this.runtime.database
      .connection()
      .query.selectFrom(tables.identities)
      .selectAll()
      .where('personId', '=', personId)
      .orderBy('createdAt', 'asc')
      .execute();
    return rows.map((row) => toIdentity(row as Record<string, unknown>));
  }

  private async findByKey(
    providerId: string,
    identityKey: string,
    connection?: DatabaseConnection,
  ): Promise<IdentityView | undefined> {
    const row = await (connection ?? this.runtime.database.connection()).query
      .selectFrom(tables.identities)
      .selectAll()
      .where('providerId', '=', providerId)
      .where('identityKey', '=', identityKey)
      .executeTakeFirst();
    return row ? toIdentity(row) : undefined;
  }

  private async require(
    identityId: string,
    connection?: DatabaseConnection,
  ): Promise<IdentityView> {
    const row = await (connection ?? this.runtime.database.connection()).query
      .selectFrom(tables.identities)
      .selectAll()
      .where('identityId', '=', identityId)
      .executeTakeFirst();
    if (!row) {
      throw hubError(
        'NOT_FOUND',
        'IDENTITY_HUB_IDENTITY_NOT_FOUND',
        'The identity was not found.',
      );
    }
    return toIdentity(row);
  }

  private async requireProvider(providerId: string): Promise<{
    readonly providerId: string;
    readonly providerType: string;
    readonly enabled: boolean;
  }> {
    const row = await this.runtime.database
      .connection()
      .query.selectFrom(tables.providers)
      .selectAll()
      .where('providerId', '=', providerId)
      .executeTakeFirst();
    if (!row) {
      throw hubError(
        'NOT_FOUND',
        'IDENTITY_HUB_PROVIDER_NOT_FOUND',
        'The identity provider was not found.',
      );
    }
    const record = row as Record<string, unknown>;
    const enabled =
      record.enabled === true ||
      record.enabled === 1 ||
      record.enabled === '1' ||
      record.enabled === 'true';
    if (!enabled) {
      throw hubError(
        'FAILED_PRECONDITION',
        'IDENTITY_HUB_PROVIDER_DISABLED',
        'A disabled provider cannot link identities.',
      );
    }
    return {
      providerId: str(record.providerId),
      providerType: str(record.providerType),
      enabled,
    };
  }
}

function toIdentity(row: Record<string, unknown>): IdentityView {
  const status = str(row.status);
  return {
    identityId: str(row.identityId),
    personId: str(row.personId),
    providerId: str(row.providerId),
    providerType: str(row.providerType),
    issuer: strOrNull(row.issuer),
    subject: str(row.subject),
    externalId: strOrNull(row.externalId),
    externalUsername: strOrNull(row.externalUsername),
    identityKey: str(row.identityKey),
    status: identityStatuses.has(status as IdentityStatus)
      ? (status as IdentityStatus)
      : 'pending',
    verifiedAt: isoOrNull(toDateOrNull(row.verifiedAt)),
    lastAuthenticatedAt: isoOrNull(toDateOrNull(row.lastAuthenticatedAt)),
    lastSyncedAt: isoOrNull(toDateOrNull(row.lastSyncedAt)),
    createdAt: iso(toDate(row.createdAt)),
    updatedAt: iso(toDate(row.updatedAt)),
  };
}
