import {
  isUniqueConstraintViolation,
  type DatabaseConnection,
} from '@nocobase/db';

import type { VerifiedIdentity } from '../adapters/types.js';
import { oidcIdentityKey } from '../adapters/support.js';
import type { AdmissionPolicyService } from '../admission.js';
import { hubError } from '../errors.js';
import type { ActorContext } from '../model.js';
import { isPersonStatus } from '../model.js';
import { blankToNull, str, strOrNull } from '../rows.js';
import type { HubRuntime } from '../runtime.js';
import { tables } from '../tables.js';
import type { IdentityAuditLog } from './audit.js';
import type { ProviderRegistry } from './providers.js';

export interface OidcResolveResult {
  readonly personId: string;
  readonly firstLogin: boolean;
}

interface IdentityHit {
  readonly identityId: string;
  readonly personId: string;
}

/**
 * Maps a verified OIDC subject to one Person.
 * Email never selects a person. The first login claims the live identity key
 * before the person row, then writes the person and the audit event in that
 * same database transaction. A concurrent insert that loses the unique
 * `(providerId, liveIdentityKey)` index re-reads the winning person.
 */
export class OidcPersonResolveService {
  public constructor(
    private readonly runtime: HubRuntime,
    private readonly providers: ProviderRegistry,
    private readonly admission: AdmissionPolicyService,
    private readonly audit: IdentityAuditLog,
  ) {}

  public async resolve(
    verified: VerifiedIdentity,
    actor?: ActorContext,
  ): Promise<OidcResolveResult> {
    const provider = await this.providers.get(verified.providerId);
    if (!provider.enabled) {
      throw hubError(
        'FAILED_PRECONDITION',
        'IDENTITY_HUB_PROVIDER_DISABLED',
        'A disabled provider cannot sign a person in.',
      );
    }
    if (provider.providerType !== 'oidc' || verified.providerType !== 'oidc') {
      throw hubError(
        'FAILED_PRECONDITION',
        'IDENTITY_HUB_PROVIDER_NOT_OIDC',
        'OIDC sign-in requires an OIDC provider.',
      );
    }
    const issuer = verified.issuer?.trim() ?? '';
    const subject = verified.subject.trim();
    if (!issuer || !subject) {
      throw hubError(
        'INVALID_ARGUMENT',
        'IDENTITY_HUB_OIDC_SUBJECT_REQUIRED',
        'A verified OIDC identity needs an issuer and a subject.',
      );
    }
    const identityKey = oidcIdentityKey(issuer, subject);
    const existing = await this.findIdentity(provider.providerId, identityKey);
    if (existing) {
      return this.runtime.transaction((connection) =>
        this.touch(connection, existing.personId, existing.identityId, actor),
      );
    }

    const decision = this.admission.evaluateAdmission(
      provider.admissionPolicy ?? undefined,
      {
        ...verified.claims,
        issuer,
        subject,
        emailVerified: verified.claims.emailVerified === true,
        groups: verified.claims.groups ?? [],
        attributes: verified.claims.attributes ?? {},
      },
    );
    if (!decision.allowed) {
      throw hubError(
        'FAILED_PRECONDITION',
        'IDENTITY_HUB_ADMISSION_DENIED',
        'The identity is not admitted by the provider policy.',
        {
          admission: decision.reason,
          // Subject is not a secret; operators need it to fix allowSubjects.
          subject,
          ...(verified.claims.email ? { email: verified.claims.email } : {}),
        },
      );
    }

    const displayName = verified.claims.name?.trim() || subject;
    const email = blankToNull(verified.claims.email);
    try {
      return await this.runtime.transaction(async (connection) => {
        const raced = await this.findIdentity(
          provider.providerId,
          identityKey,
          connection,
        );
        if (raced) {
          return this.touch(
            connection,
            raced.personId,
            raced.identityId,
            actor,
          );
        }
        const now = this.runtime.now();
        const personId = this.runtime.id();
        const identityId = this.runtime.id();
        // Claim (providerId, liveIdentityKey) before the person row. The unique
        // index serializes concurrent first logins; the loser rolls this
        // transaction back and the caller re-reads the winner.
        await connection.query
          .insertInto(tables.identities)
          .values({
            identityId,
            personId,
            providerId: provider.providerId,
            providerType: 'oidc',
            issuer,
            subject,
            externalId: subject,
            externalUsername: null,
            identityKey,
            liveIdentityKey: identityKey,
            status: 'active',
            linkedAt: now,
            unlinkedAt: null,
            verifiedAt: now,
            lastAuthenticatedAt: now,
            lastSyncedAt: null,
            createdAt: now,
            updatedAt: now,
          })
          .execute();
        await connection.query
          .insertInto(tables.persons)
          .values({
            personId,
            employeeNo: null,
            username: null,
            displayName,
            email,
            mobile: null,
            organizationId: null,
            departmentId: null,
            status: 'active',
            version: 1,
            sourceAuthority: null,
            disabledAt: null,
            createdAt: now,
            updatedAt: now,
          })
          .execute();
        await this.audit.append(
          {
            action: 'oidc.person.create',
            actorId: actor?.actorId,
            personId,
            providerId: provider.providerId,
            requestId: actor?.requestId,
            entityType: 'person',
            entityId: personId,
            details: { identityKey, admission: decision.matched },
          },
          connection,
        );
        return { personId, firstLogin: true };
      });
    } catch (error) {
      if (!isUniqueConstraintViolation(error)) throw error;
      const winner = await this.findIdentity(provider.providerId, identityKey);
      if (!winner) throw error;
      return this.runtime.transaction((connection) =>
        this.touch(connection, winner.personId, winner.identityId, actor),
      );
    }
  }

  private async touch(
    connection: DatabaseConnection,
    personId: string,
    identityId: string,
    actor?: ActorContext,
  ): Promise<OidcResolveResult> {
    const person = await connection.query
      .selectFrom(tables.persons)
      .select(['personId', 'status'])
      .where('personId', '=', personId)
      .executeTakeFirst();
    if (!person) {
      throw hubError(
        'NOT_FOUND',
        'IDENTITY_HUB_PERSON_NOT_FOUND',
        'The person was not found.',
      );
    }
    const status = str(person.status);
    if (!isPersonStatus(status) || status !== 'active') {
      throw hubError(
        'FAILED_PRECONDITION',
        'IDENTITY_HUB_PERSON_NOT_ACTIVE',
        'Only an active person can sign in.',
      );
    }
    const now = this.runtime.now();
    await connection.query
      .updateTable(tables.identities)
      .set({ lastAuthenticatedAt: now, updatedAt: now })
      .where('identityId', '=', identityId)
      .execute();
    const identity = await connection.query
      .selectFrom(tables.identities)
      .select(['identityKey', 'providerId'])
      .where('identityId', '=', identityId)
      .executeTakeFirst();
    await this.audit.append(
      {
        action: 'oidc.person.resolve',
        actorId: actor?.actorId,
        personId,
        providerId: strOrNull(identity?.providerId),
        requestId: actor?.requestId,
        entityType: 'person',
        entityId: personId,
        details: { identityKey: str(identity?.identityKey) },
      },
      connection,
    );
    return { personId, firstLogin: false };
  }

  private async findIdentity(
    providerId: string,
    identityKey: string,
    connection?: DatabaseConnection,
  ): Promise<IdentityHit | undefined> {
    const row = await (connection ?? this.runtime.database.connection()).query
      .selectFrom(tables.identities)
      .select(['identityId', 'personId'])
      .where('providerId', '=', providerId)
      .where('identityKey', '=', identityKey)
      .executeTakeFirst();
    if (!row) return undefined;
    return {
      identityId: str(row.identityId),
      personId: str(row.personId),
    };
  }
}
