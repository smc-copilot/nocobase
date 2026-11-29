import { isUniqueConstraintViolation } from '@nocobase/db';

import {
  SecretResolveError,
  type SecretResolver,
} from '../adapters/secret-resolver.js';
import { CasdoorProvisioningAdapter } from '../broker/casdoor.js';
import type {
  BrokerAccountStatus,
  BrokerProvisioningAdapter,
  CasdoorProvisioningConfig,
} from '../broker/types.js';
import { hubError } from '../errors.js';
import { buildIdentityKey, type ActorContext } from '../model.js';
import { blankToNull, iso, str, strOrNull, toDate, toInt } from '../rows.js';
import type { HubRuntime } from '../runtime.js';
import { tables } from '../tables.js';
import type { DeploymentService, DeploymentView } from './apps.js';
import type { IdentityAuditLog } from './audit.js';
import type { IdentityLinkService } from './identities.js';
import type { PersonService } from './persons.js';
import type { ProviderRegistry, ProviderView } from './providers.js';

export interface BrokerAccountRequest {
  readonly personId: string;
  readonly brokerId: string;
  readonly email?: string | null;
  readonly username?: string | null;
}

export interface BrokerSubjectView {
  readonly mappingId: string;
  readonly brokerId: string;
  readonly brokerIssuer: string;
  readonly brokerSubject: string;
  readonly personId: string;
  readonly status: string;
  readonly revision: number;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface BrokerAccountView extends BrokerSubjectView {
  readonly outcome: BrokerAccountStatus;
}

export interface RegisterClientRequest {
  readonly deploymentId: string;
  readonly brokerId: string;
  readonly redirectUris: readonly string[];
  readonly postLogoutRedirectUris?: readonly string[];
}

export interface RegisteredClientView {
  readonly deploymentId: string;
  readonly brokerId: string;
  readonly clientId: string;
  readonly clientSecret: string;
  readonly clientSecretRef: string;
}

export interface BrokerAdapterSource {
  create(config: CasdoorProvisioningConfig): BrokerProvisioningAdapter;
}

const OUTCOMES = new Set<BrokerAccountStatus>(['created', 'invited', 'linked']);

/**
 * Projects broker accounts and OIDC clients.
 * Person remains the authority. A failed broker call writes nothing.
 */
export class BrokerProvisioningService {
  public constructor(
    private readonly runtime: HubRuntime,
    private readonly audit: IdentityAuditLog,
    private readonly persons: PersonService,
    private readonly providers: ProviderRegistry,
    private readonly identities: IdentityLinkService,
    private readonly deployments: DeploymentService,
    private readonly secrets: SecretResolver,
    private readonly adapters: BrokerAdapterSource = {
      create: (config) => new CasdoorProvisioningAdapter(config),
    },
  ) {}

  public async createOrInviteAccount(
    input: BrokerAccountRequest,
    actor?: ActorContext,
  ): Promise<BrokerAccountView> {
    const person = await this.persons.get(input.personId);
    const opened = await this.openAdapter(input.brokerId);
    const email = blankToNull(input.email) ?? person.email ?? undefined;
    const username =
      blankToNull(input.username) ??
      person.username ??
      usernameFromEmail(email) ??
      undefined;
    const outcome = await opened.adapter.createOrInviteAccount({
      personId: person.personId,
      ...(email ? { email } : {}),
      displayName: person.displayName,
      ...(username ? { username } : {}),
    });
    const subject = outcome.subject.trim();
    if (!subject || !OUTCOMES.has(outcome.status)) {
      throw hubError(
        'FAILED_PRECONDITION',
        'IDENTITY_HUB_BROKER_BLOCKED',
        'The broker did not return an account subject. No mapping was saved.',
      );
    }
    await this.assertIdentityOwner(
      opened.provider.providerId,
      opened.issuer,
      subject,
      person.personId,
    );
    const status = outcome.status === 'invited' ? 'invited' : 'active';
    const action =
      outcome.status === 'invited'
        ? 'broker.account.invited'
        : outcome.status === 'linked'
          ? 'broker.account.linked'
          : 'broker.account.created';
    const stored = await this.upsertMapping({
      brokerId: opened.provider.providerId,
      brokerIssuer: opened.issuer,
      brokerSubject: subject,
      personId: person.personId,
      status,
      actor,
      action,
    });
    await this.linkIdentity({
      personId: person.personId,
      providerId: opened.provider.providerId,
      issuer: opened.issuer,
      subject,
      username,
      actor,
    });
    return { ...stored, outcome: outcome.status };
  }

  public async disableAccount(
    mappingId: string,
    actor?: ActorContext,
  ): Promise<BrokerSubjectView> {
    return this.changeAccount(mappingId, false, actor);
  }

  public async enableAccount(
    mappingId: string,
    actor?: ActorContext,
  ): Promise<BrokerSubjectView> {
    return this.changeAccount(mappingId, true, actor);
  }

  public async registerClient(
    input: RegisterClientRequest,
    actor?: ActorContext,
  ): Promise<RegisteredClientView> {
    const deployment = await this.deployments.get(input.deploymentId);
    const opened = await this.openAdapter(input.brokerId);
    const redirectUris = cleanUris(input.redirectUris);
    if (redirectUris.length === 0) {
      throw hubError(
        'INVALID_ARGUMENT',
        'IDENTITY_HUB_BROKER_REDIRECT_REQUIRED',
        'Registering a client needs at least one redirect URI.',
      );
    }
    const registered = await opened.adapter.registerClient({
      deploymentId: deployment.deploymentId,
      name: `${deployment.appId}-${deployment.environment}`,
      redirectUris,
      postLogoutRedirectUris: cleanUris(input.postLogoutRedirectUris ?? []),
    });
    const clientSecret = registered.clientSecret;
    const clientSecretRef = registered.clientSecretRef.trim();
    if (!registered.clientId.trim() || !clientSecret || !clientSecretRef) {
      throw hubError(
        'FAILED_PRECONDITION',
        'IDENTITY_HUB_BROKER_BLOCKED',
        'The broker did not return a client id and secret. The deployment was not updated.',
      );
    }
    if (
      clientSecretRef.includes(clientSecret) ||
      registered.clientId.includes(clientSecret)
    ) {
      throw hubError(
        'FAILED_PRECONDITION',
        'IDENTITY_HUB_BROKER_BLOCKED',
        'The broker secret reference was rejected. The deployment was not updated.',
      );
    }
    const metadata = metadataWithSecretRef(
      deployment,
      clientSecretRef,
      clientSecret,
    );
    await this.deployments.update(
      deployment.deploymentId,
      {
        oidcClientId: registered.clientId,
        issuer: opened.issuer,
        redirectUris,
        postLogoutRedirectUris:
          input.postLogoutRedirectUris === undefined
            ? deployment.postLogoutRedirectUris
            : cleanUris(input.postLogoutRedirectUris),
        metadata,
      },
      actor,
    );
    await this.runtime.transaction(async (connection) => {
      await this.audit.append(
        {
          action: 'broker.client.registered',
          actorId: actor?.actorId,
          providerId: opened.provider.providerId,
          appId: deployment.appId,
          requestId: actor?.requestId,
          entityType: 'deployment',
          entityId: deployment.deploymentId,
          details: {
            deploymentId: deployment.deploymentId,
            brokerId: opened.provider.providerId,
            clientId: registered.clientId,
            clientSecretRef,
          },
        },
        connection,
      );
    });
    return {
      deploymentId: deployment.deploymentId,
      brokerId: opened.provider.providerId,
      clientId: registered.clientId,
      clientSecret,
      clientSecretRef,
    };
  }

  private async changeAccount(
    mappingId: string,
    enabled: boolean,
    actor?: ActorContext,
  ): Promise<BrokerSubjectView> {
    const current = await this.requireMapping(mappingId);
    const opened = await this.openAdapter(current.brokerId);
    if (enabled) {
      await opened.adapter.enableAccount({ subject: current.brokerSubject });
    } else {
      await opened.adapter.disableAccount({ subject: current.brokerSubject });
    }
    const status = enabled ? 'active' : 'disabled';
    return this.runtime.transaction(async (connection) => {
      const now = this.runtime.now();
      await connection.query
        .updateTable(tables.brokerSubjects)
        .set({
          status,
          revision: current.revision + 1,
          updatedAt: now,
        })
        .where('mappingId', '=', current.mappingId)
        .execute();
      await this.audit.append(
        {
          action: enabled
            ? 'broker.account.enabled'
            : 'broker.account.disabled',
          actorId: actor?.actorId,
          personId: current.personId,
          providerId: current.brokerId,
          requestId: actor?.requestId,
          entityType: 'brokerSubject',
          entityId: current.mappingId,
          details: {
            mappingId: current.mappingId,
            brokerId: current.brokerId,
            status,
          },
        },
        connection,
      );
      return this.requireMapping(current.mappingId, connection);
    });
  }

  private async upsertMapping(input: {
    readonly brokerId: string;
    readonly brokerIssuer: string;
    readonly brokerSubject: string;
    readonly personId: string;
    readonly status: string;
    readonly actor?: ActorContext;
    readonly action: string;
  }): Promise<BrokerSubjectView> {
    try {
      return await this.runtime.transaction(async (connection) => {
        const now = this.runtime.now();
        const existing = await connection.query
          .selectFrom(tables.brokerSubjects)
          .selectAll()
          .where('brokerId', '=', input.brokerId)
          .where('brokerIssuer', '=', input.brokerIssuer)
          .where('brokerSubject', '=', input.brokerSubject)
          .executeTakeFirst();
        if (existing && str(existing.personId) !== input.personId) {
          throw hubError(
            'ALREADY_EXISTS',
            'IDENTITY_HUB_BROKER_SUBJECT_LINKED',
            'This broker subject is already mapped to another person.',
          );
        }
        const mappingId = existing
          ? str(existing.mappingId)
          : this.runtime.id();
        if (existing) {
          await connection.query
            .updateTable(tables.brokerSubjects)
            .set({
              status: input.status,
              revision: toInt(existing.revision) + 1,
              updatedAt: now,
            })
            .where('mappingId', '=', mappingId)
            .execute();
        } else {
          await connection.query
            .insertInto(tables.brokerSubjects)
            .values({
              mappingId,
              brokerId: input.brokerId,
              brokerIssuer: input.brokerIssuer,
              brokerSubject: input.brokerSubject,
              personId: input.personId,
              status: input.status,
              revision: 1,
              createdAt: now,
              updatedAt: now,
            })
            .execute();
        }
        await this.audit.append(
          {
            action: input.action,
            actorId: input.actor?.actorId,
            personId: input.personId,
            providerId: input.brokerId,
            requestId: input.actor?.requestId,
            entityType: 'brokerSubject',
            entityId: mappingId,
            details: {
              mappingId,
              brokerId: input.brokerId,
              status: input.status,
              outcome: input.action,
            },
          },
          connection,
        );
        return this.requireMapping(mappingId, connection);
      });
    } catch (error) {
      if (isUniqueConstraintViolation(error)) {
        throw hubError(
          'ALREADY_EXISTS',
          'IDENTITY_HUB_BROKER_SUBJECT_LINKED',
          'This broker subject is already mapped.',
        );
      }
      throw error;
    }
  }

  private async linkIdentity(input: {
    readonly personId: string;
    readonly providerId: string;
    readonly issuer: string;
    readonly subject: string;
    readonly username?: string;
    readonly actor?: ActorContext;
  }): Promise<void> {
    const identityKey = buildIdentityKey({
      issuer: input.issuer,
      subject: input.subject,
    });
    const existing = await this.identities.findByIdentityKey(
      input.providerId,
      identityKey,
    );
    if (existing && existing.status !== 'unlinked') {
      if (existing.personId !== input.personId) {
        throw hubError(
          'ALREADY_EXISTS',
          'IDENTITY_HUB_IDENTITY_ALREADY_LINKED',
          'This provider identity is already linked.',
        );
      }
      return;
    }
    await this.identities.link(
      {
        personId: input.personId,
        providerId: input.providerId,
        issuer: input.issuer,
        subject: input.subject,
        externalUsername: input.username ?? null,
      },
      input.actor,
    );
  }

  private async assertIdentityOwner(
    providerId: string,
    issuer: string,
    subject: string,
    personId: string,
  ): Promise<void> {
    const existing = await this.identities.findByIdentityKey(
      providerId,
      buildIdentityKey({ issuer, subject }),
    );
    if (
      existing &&
      existing.status !== 'unlinked' &&
      existing.personId !== personId
    ) {
      throw hubError(
        'ALREADY_EXISTS',
        'IDENTITY_HUB_IDENTITY_ALREADY_LINKED',
        'This provider identity is already linked.',
      );
    }
  }

  private async openAdapter(brokerId: string): Promise<{
    readonly adapter: BrokerProvisioningAdapter;
    readonly provider: ProviderView;
    readonly issuer: string;
  }> {
    const provider = await this.providers.get(brokerId);
    if (!provider.enabled) {
      throw hubError(
        'FAILED_PRECONDITION',
        'IDENTITY_HUB_PROVIDER_DISABLED',
        'A disabled provider cannot provision broker accounts.',
      );
    }
    if (provider.providerType !== 'casdoor') {
      throw hubError(
        'FAILED_PRECONDITION',
        'IDENTITY_HUB_BROKER_UNSUPPORTED',
        'Only a Casdoor provider can provision broker accounts in this version.',
      );
    }
    const issuer = provider.issuer?.trim() ?? '';
    if (!issuer) {
      throw hubError(
        'FAILED_PRECONDITION',
        'IDENTITY_HUB_BROKER_CONFIG',
        'The Casdoor provider needs an issuer.',
      );
    }
    const endpoint =
      readConfigString(provider.endpoints, 'endpoint') ??
      issuer.replace(/\/+$/u, '');
    const organization = readConfigString(provider.endpoints, 'organization');
    const clientId = readConfigString(provider.endpoints, 'clientId');
    if (!organization || !clientId) {
      throw hubError(
        'FAILED_PRECONDITION',
        'IDENTITY_HUB_BROKER_CONFIG',
        'The Casdoor provider needs an organization and a client id.',
      );
    }
    const secretRef = await this.secretRef(provider.providerId);
    if (!secretRef) {
      throw hubError(
        'FAILED_PRECONDITION',
        'IDENTITY_HUB_BROKER_SECRET_UNRESOLVED',
        'The broker client secret could not be resolved.',
      );
    }
    let clientSecret: string;
    try {
      clientSecret = await this.secrets.resolve(secretRef);
    } catch (error) {
      if (error instanceof SecretResolveError) {
        throw hubError(
          'FAILED_PRECONDITION',
          'IDENTITY_HUB_BROKER_SECRET_UNRESOLVED',
          'The broker client secret could not be resolved.',
        );
      }
      throw error;
    }
    return {
      provider,
      issuer,
      adapter: this.adapters.create({
        endpoint,
        organization,
        clientId,
        clientSecret,
        applicationOwner: readConfigString(
          provider.endpoints,
          'applicationOwner',
        ),
        cert: readConfigString(provider.endpoints, 'cert'),
      }),
    };
  }

  private async secretRef(providerId: string): Promise<string | null> {
    const row = await this.runtime.database
      .connection()
      .query.selectFrom(tables.providers)
      .select('secretRef')
      .where('providerId', '=', providerId)
      .executeTakeFirst();
    return strOrNull((row as { secretRef?: unknown } | undefined)?.secretRef);
  }

  private async requireMapping(
    mappingId: string,
    connection = this.runtime.database.connection(),
  ): Promise<BrokerSubjectView> {
    const row = await connection.query
      .selectFrom(tables.brokerSubjects)
      .selectAll()
      .where('mappingId', '=', mappingId)
      .executeTakeFirst();
    if (!row) {
      throw hubError(
        'NOT_FOUND',
        'IDENTITY_HUB_BROKER_SUBJECT_NOT_FOUND',
        'The broker account mapping was not found.',
      );
    }
    return toBrokerSubject(row);
  }
}

function toBrokerSubject(row: Record<string, unknown>): BrokerSubjectView {
  return {
    mappingId: str(row.mappingId),
    brokerId: str(row.brokerId),
    brokerIssuer: str(row.brokerIssuer),
    brokerSubject: str(row.brokerSubject),
    personId: str(row.personId),
    status: str(row.status),
    revision: toInt(row.revision),
    createdAt: iso(toDate(row.createdAt)),
    updatedAt: iso(toDate(row.updatedAt)),
  };
}

function usernameFromEmail(email: string | undefined): string | undefined {
  if (!email) return undefined;
  const local = email.split('@')[0]?.trim() ?? '';
  return /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/u.test(local) ? local : undefined;
}

function readConfigString(
  endpoints: Readonly<Record<string, unknown>> | null,
  key: string,
): string | undefined {
  const value = endpoints?.[key];
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function cleanUris(values: readonly string[]): string[] {
  return values
    .map((value) => value.trim())
    .filter((value) => value.length > 0);
}

function metadataWithSecretRef(
  deployment: DeploymentView,
  clientSecretRef: string,
  clientSecret: string,
): Record<string, unknown> {
  const metadata: Record<string, unknown> = {
    ...(deployment.metadata ?? {}),
  };
  delete metadata.clientSecret;
  delete metadata.password;
  delete metadata.clientSecretValue;
  metadata.clientSecretRef = clientSecretRef;
  const serialized = JSON.stringify(metadata);
  if (serialized.includes(clientSecret)) {
    throw hubError(
      'FAILED_PRECONDITION',
      'IDENTITY_HUB_BROKER_BLOCKED',
      'The deployment metadata would have stored the client secret. Nothing was saved.',
    );
  }
  return metadata;
}
