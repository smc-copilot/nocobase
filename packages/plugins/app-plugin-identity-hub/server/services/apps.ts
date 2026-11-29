import {
  isUniqueConstraintViolation,
  type DatabaseConnection,
} from '@nocobase/db';
import { ApiError } from '@nocobase/app-server/router';

import { generateDeploymentKey, hashDeploymentKey } from '../deployment-key.js';
import { hubError } from '../errors.js';
import type {
  ActorContext,
  MembershipStatus,
  Page,
  PageQuery,
  RecordStatus,
} from '../model.js';
import { isMembershipStatus, isRecordStatus, pageWindow } from '../model.js';
import {
  blankToNull,
  iso,
  isoOrNull,
  readJson,
  str,
  strOrNull,
  toDate,
  toDateOrNull,
  toInt,
  writeJson,
} from '../rows.js';
import type { HubRuntime } from '../runtime.js';
import { tables } from '../tables.js';
import type { IdentityAuditLog } from './audit.js';
import type { PersonService } from './persons.js';

export interface AppInput {
  readonly appId: string;
  readonly displayName: string;
  readonly packageName?: string | null;
  readonly status?: RecordStatus;
  readonly owner?: string | null;
  readonly metadata?: Record<string, unknown> | null;
}

export interface AppView {
  readonly appId: string;
  readonly displayName: string;
  readonly packageName: string | null;
  readonly sourcePath: string | null;
  readonly sourceVersion: string | null;
  readonly sourceCommit: string | null;
  readonly status: RecordStatus;
  readonly owner: string | null;
  readonly metadata: Record<string, unknown> | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface DeploymentInput {
  readonly deploymentId?: string;
  readonly appId: string;
  readonly environment: string;
  readonly publicOrigin?: string | null;
  readonly oidcClientId?: string | null;
  readonly issuer?: string | null;
  readonly redirectUris?: readonly string[] | null;
  readonly postLogoutRedirectUris?: readonly string[] | null;
  readonly releaseId?: string | null;
  readonly status?: RecordStatus;
  readonly metadata?: Record<string, unknown> | null;
}

export interface DeploymentView {
  readonly deploymentId: string;
  readonly appId: string;
  readonly environment: string;
  readonly publicOrigin: string | null;
  readonly oidcClientId: string | null;
  readonly issuer: string | null;
  readonly redirectUris: readonly string[];
  readonly postLogoutRedirectUris: readonly string[];
  readonly releaseId: string | null;
  readonly status: RecordStatus;
  readonly metadata: Record<string, unknown> | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface GrantMembershipInput {
  readonly personId: string;
  readonly deploymentId: string;
  readonly status?: 'invited' | 'active';
  readonly source?: string;
  readonly validFrom?: string | null;
  readonly validTo?: string | null;
  readonly reason?: string | null;
}

export type MembershipBatchItem =
  | {
      readonly personId: string;
      readonly ok: true;
      readonly membership: MembershipView;
    }
  | {
      readonly personId: string;
      readonly ok: false;
      readonly error: {
        readonly status: string;
        readonly reason: string;
        readonly message: string;
      };
    };

export interface MembershipView {
  readonly membershipId: string;
  readonly personId: string;
  readonly deploymentId: string;
  readonly status: MembershipStatus;
  readonly source: string;
  readonly validFrom: string | null;
  readonly validTo: string | null;
  readonly revision: number;
  readonly reason: string | null;
  readonly createdBy: string | null;
  readonly updatedBy: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export class AppRegistryService {
  public constructor(
    private readonly runtime: HubRuntime,
    private readonly audit: IdentityAuditLog,
  ) {}

  public async register(
    input: AppInput,
    actor?: ActorContext,
  ): Promise<AppView> {
    const appId = input.appId.trim();
    if (!appId) {
      throw hubError(
        'INVALID_ARGUMENT',
        'IDENTITY_HUB_APP_ID_REQUIRED',
        'An application needs an id.',
      );
    }
    try {
      return await this.runtime.transaction(async (connection) => {
        const now = this.runtime.now();
        await connection.query
          .insertInto(tables.apps)
          .values({
            appId,
            displayName: input.displayName.trim(),
            packageName: blankToNull(input.packageName),
            sourcePath: null,
            sourceVersion: null,
            sourceCommit: null,
            status: input.status ?? 'active',
            owner: blankToNull(input.owner),
            metadata: writeJson(input.metadata ?? null),
            createdAt: now,
            updatedAt: now,
          })
          .execute();
        await this.audit.append(
          {
            action: 'app.registered',
            actorId: actor?.actorId,
            appId,
            requestId: actor?.requestId,
            entityType: 'app',
            entityId: appId,
            details: { displayName: input.displayName.trim() },
          },
          connection,
        );
        return this.require(appId, connection);
      });
    } catch (error) {
      if (isUniqueConstraintViolation(error)) {
        const existing = await this.find(appId);
        if (existing) {
          throw hubError(
            'ALREADY_EXISTS',
            'IDENTITY_HUB_APP_EXISTS',
            'An application with this id already exists.',
          );
        }
        throw hubError(
          'ALREADY_EXISTS',
          'IDENTITY_HUB_APP_PACKAGE_EXISTS',
          'Another application already uses this package name.',
        );
      }
      throw error;
    }
  }

  public async update(
    appId: string,
    input: Partial<Omit<AppInput, 'appId'>>,
    actor?: ActorContext,
  ): Promise<AppView> {
    const current = await this.require(appId);
    const packageName =
      input.packageName === undefined
        ? current.packageName
        : blankToNull(input.packageName);
    assertPackageUnlocked(current, packageName);
    return this.runtime.transaction(async (connection) => {
      if (packageName && packageName !== current.packageName) {
        await assertPackageAvailable(connection, packageName, appId);
      }
      await connection.query
        .updateTable(tables.apps)
        .set({
          displayName: input.displayName?.trim() || current.displayName,
          packageName,
          status: input.status ?? current.status,
          owner:
            input.owner === undefined
              ? current.owner
              : blankToNull(input.owner),
          metadata:
            input.metadata === undefined
              ? writeJson(current.metadata)
              : writeJson(input.metadata),
          updatedAt: this.runtime.now(),
        })
        .where('appId', '=', appId)
        .execute();
      await this.audit.append(
        {
          action: 'app.updated',
          actorId: actor?.actorId,
          appId,
          requestId: actor?.requestId,
          entityType: 'app',
          entityId: appId,
          details: { displayName: input.displayName ?? current.displayName },
        },
        connection,
      );
      return this.require(appId, connection);
    });
  }

  public async list(query: PageQuery = {}): Promise<Page<AppView>> {
    const window = pageWindow(query);
    const connection = this.runtime.database.connection();
    const [rows, countRow] = await Promise.all([
      connection.query
        .selectFrom(tables.apps)
        .selectAll()
        .orderBy('appId', 'asc')
        .limit(window.pageSize)
        .offset(window.offset)
        .execute(),
      connection.query
        .selectFrom(tables.apps)
        .select(({ fn }) => [fn.countAll().as('total')])
        .executeTakeFirst(),
    ]);
    return {
      items: rows.map((row) => toApp(row as Record<string, unknown>)),
      total: Number((countRow as { total?: unknown } | undefined)?.total ?? 0),
      page: window.page,
      pageSize: window.pageSize,
    };
  }

  public get(appId: string): Promise<AppView> {
    return this.require(appId);
  }

  private async find(
    appId: string,
    connection = this.runtime.database.connection(),
  ): Promise<AppView | undefined> {
    const row = await connection.query
      .selectFrom(tables.apps)
      .selectAll()
      .where('appId', '=', appId)
      .executeTakeFirst();
    return row ? toApp(row) : undefined;
  }

  private async require(
    appId: string,
    connection = this.runtime.database.connection(),
  ): Promise<AppView> {
    const row = await connection.query
      .selectFrom(tables.apps)
      .selectAll()
      .where('appId', '=', appId)
      .executeTakeFirst();
    if (!row) {
      throw hubError(
        'NOT_FOUND',
        'IDENTITY_HUB_APP_NOT_FOUND',
        'The application was not found.',
      );
    }
    return toApp(row);
  }
}

export class DeploymentService {
  public constructor(
    private readonly runtime: HubRuntime,
    private readonly audit: IdentityAuditLog,
    private readonly apps: AppRegistryService,
  ) {}

  public async create(
    input: DeploymentInput,
    actor?: ActorContext,
  ): Promise<DeploymentView> {
    const appId = input.appId.trim();
    if (!appId) {
      throw hubError(
        'INVALID_ARGUMENT',
        'IDENTITY_HUB_APP_ID_REQUIRED',
        'An application needs an id.',
      );
    }
    const environment = input.environment.trim();
    if (!environment) {
      throw hubError(
        'INVALID_ARGUMENT',
        'IDENTITY_HUB_DEPLOYMENT_ENVIRONMENT_REQUIRED',
        'A deployment needs an environment.',
      );
    }
    const deploymentId = deploymentIdOf(input.deploymentId, appId, environment);
    await this.apps.get(appId);
    try {
      return await this.runtime.transaction(async (connection) => {
        const now = this.runtime.now();
        await connection.query
          .insertInto(tables.deployments)
          .values({
            deploymentId,
            appId,
            environment,
            publicOrigin: blankToNull(input.publicOrigin),
            oidcClientId: blankToNull(input.oidcClientId),
            issuer: blankToNull(input.issuer),
            redirectUris: writeJson(input.redirectUris ?? []),
            postLogoutRedirectUris: writeJson(
              input.postLogoutRedirectUris ?? [],
            ),
            releaseId: blankToNull(input.releaseId),
            status: input.status ?? 'active',
            metadata: writeJson(input.metadata ?? null),
            apiKeyHash: null,
            createdAt: now,
            updatedAt: now,
          })
          .execute();
        await this.audit.append(
          {
            action: 'deployment.registered',
            actorId: actor?.actorId,
            appId,
            requestId: actor?.requestId,
            entityType: 'deployment',
            entityId: deploymentId,
            details: { appId, environment, deploymentId },
          },
          connection,
        );
        return this.require(deploymentId, connection);
      });
    } catch (error) {
      if (isUniqueConstraintViolation(error)) {
        throw hubError(
          'ALREADY_EXISTS',
          'IDENTITY_HUB_DEPLOYMENT_EXISTS',
          'A deployment with this id or environment already exists for the application.',
        );
      }
      throw error;
    }
  }

  public async update(
    deploymentId: string,
    input: Partial<Omit<DeploymentInput, 'deploymentId' | 'appId'>>,
    actor?: ActorContext,
  ): Promise<DeploymentView> {
    const current = await this.require(deploymentId);
    const environment =
      input.environment === undefined
        ? current.environment
        : input.environment.trim();
    if (!environment) {
      throw hubError(
        'INVALID_ARGUMENT',
        'IDENTITY_HUB_DEPLOYMENT_ENVIRONMENT_REQUIRED',
        'A deployment needs an environment.',
      );
    }
    try {
      return await this.runtime.transaction(async (connection) => {
        await connection.query
          .updateTable(tables.deployments)
          .set({
            environment,
            publicOrigin:
              input.publicOrigin === undefined
                ? current.publicOrigin
                : blankToNull(input.publicOrigin),
            oidcClientId:
              input.oidcClientId === undefined
                ? current.oidcClientId
                : blankToNull(input.oidcClientId),
            issuer:
              input.issuer === undefined
                ? current.issuer
                : blankToNull(input.issuer),
            redirectUris:
              input.redirectUris === undefined
                ? writeJson(current.redirectUris)
                : writeJson(input.redirectUris ?? []),
            postLogoutRedirectUris:
              input.postLogoutRedirectUris === undefined
                ? writeJson(current.postLogoutRedirectUris)
                : writeJson(input.postLogoutRedirectUris ?? []),
            releaseId:
              input.releaseId === undefined
                ? current.releaseId
                : blankToNull(input.releaseId),
            status: input.status ?? current.status,
            metadata:
              input.metadata === undefined
                ? writeJson(current.metadata)
                : writeJson(input.metadata),
            updatedAt: this.runtime.now(),
          })
          .where('deploymentId', '=', deploymentId)
          .execute();
        await this.audit.append(
          {
            action: 'deployment.updated',
            actorId: actor?.actorId,
            appId: current.appId,
            requestId: actor?.requestId,
            entityType: 'deployment',
            entityId: deploymentId,
            details: {
              appId: current.appId,
              environment,
              deploymentId,
            },
          },
          connection,
        );
        return this.require(deploymentId, connection);
      });
    } catch (error) {
      if (isUniqueConstraintViolation(error)) {
        throw hubError(
          'ALREADY_EXISTS',
          'IDENTITY_HUB_DEPLOYMENT_EXISTS',
          'A deployment with this environment already exists for the application.',
        );
      }
      throw error;
    }
  }

  public async list(
    appId: string,
    query: PageQuery = {},
  ): Promise<Page<DeploymentView>> {
    const window = pageWindow(query);
    const connection = this.runtime.database.connection();
    const [rows, countRow] = await Promise.all([
      connection.query
        .selectFrom(tables.deployments)
        .selectAll()
        .where('appId', '=', appId)
        .orderBy('deploymentId', 'asc')
        .limit(window.pageSize)
        .offset(window.offset)
        .execute(),
      connection.query
        .selectFrom(tables.deployments)
        .select(({ fn }) => [fn.countAll().as('total')])
        .where('appId', '=', appId)
        .executeTakeFirst(),
    ]);
    return {
      items: rows.map((row) => toDeployment(row as Record<string, unknown>)),
      total: Number((countRow as { total?: unknown } | undefined)?.total ?? 0),
      page: window.page,
      pageSize: window.pageSize,
    };
  }

  public get(deploymentId: string): Promise<DeploymentView> {
    return this.require(deploymentId);
  }

  public async findByApiKeyHash(
    apiKeyHash: string,
  ): Promise<DeploymentView | undefined> {
    const hash = apiKeyHash.trim();
    if (!hash) return undefined;
    const row = await this.runtime.database
      .connection()
      .query.selectFrom(tables.deployments)
      .selectAll()
      .where('apiKeyHash', '=', hash)
      .executeTakeFirst();
    return row ? toDeployment(row) : undefined;
  }

  /**
   * Stores a new SHA-256 hash and returns the plaintext key once.
   * The plaintext is not written to the audit log.
   */
  public async rotateApiKey(
    deploymentId: string,
    actor?: ActorContext,
  ): Promise<{ readonly deploymentId: string; readonly apiKey: string }> {
    const current = await this.require(deploymentId);
    const apiKey = generateDeploymentKey();
    const apiKeyHash = hashDeploymentKey(apiKey);
    await this.runtime.transaction(async (connection) => {
      await connection.query
        .updateTable(tables.deployments)
        .set({ apiKeyHash, updatedAt: this.runtime.now() })
        .where('deploymentId', '=', deploymentId)
        .execute();
      await this.audit.append(
        {
          action: 'deployment.api_key_rotated',
          actorId: actor?.actorId,
          appId: current.appId,
          requestId: actor?.requestId,
          entityType: 'deployment',
          entityId: deploymentId,
          details: { deploymentId, appId: current.appId },
        },
        connection,
      );
    });
    return { deploymentId, apiKey };
  }

  private async require(
    deploymentId: string,
    connection = this.runtime.database.connection(),
  ): Promise<DeploymentView> {
    const row = await connection.query
      .selectFrom(tables.deployments)
      .selectAll()
      .where('deploymentId', '=', deploymentId)
      .executeTakeFirst();
    if (!row) {
      throw hubError(
        'NOT_FOUND',
        'IDENTITY_HUB_DEPLOYMENT_NOT_FOUND',
        'The deployment was not found.',
      );
    }
    return toDeployment(row);
  }
}

export class MembershipService {
  public constructor(
    private readonly runtime: HubRuntime,
    private readonly audit: IdentityAuditLog,
    private readonly persons: PersonService,
    private readonly deployments: DeploymentService,
  ) {}

  public async grant(
    input: GrantMembershipInput,
    actor?: ActorContext,
  ): Promise<MembershipView> {
    const person = await this.persons.get(input.personId);
    if (person.status === 'disabled' || person.status === 'archived') {
      throw hubError(
        'FAILED_PRECONDITION',
        'IDENTITY_HUB_PERSON_NOT_ACTIVE',
        'A disabled or archived person cannot be granted an application membership.',
      );
    }
    const deployment = await this.deployments.get(input.deploymentId);
    if (deployment.status !== 'active') {
      throw hubError(
        'FAILED_PRECONDITION',
        'IDENTITY_HUB_DEPLOYMENT_NOT_ACTIVE',
        'Membership can be granted only on an active deployment.',
      );
    }
    const existing = await this.find(input.personId, input.deploymentId);
    const status = input.status ?? 'active';
    const touchesGrant =
      input.validFrom !== undefined ||
      input.validTo !== undefined ||
      input.source !== undefined ||
      input.reason !== undefined;
    if (
      existing &&
      existing.status !== 'revoked' &&
      existing.status === status &&
      !touchesGrant
    ) {
      return existing;
    }
    const validFrom = membershipInstant(input.validFrom, existing?.validFrom);
    const validTo = membershipInstant(input.validTo, existing?.validTo);
    return this.runtime.transaction(async (connection) => {
      const now = this.runtime.now();
      const membershipId = existing?.membershipId ?? this.runtime.id();
      const revision = existing ? existing.revision + 1 : 1;
      if (existing) {
        await connection.query
          .updateTable(tables.memberships)
          .set({
            status,
            source: input.source ?? existing.source,
            validFrom,
            validTo,
            revision,
            reason:
              input.reason === undefined
                ? existing.reason
                : blankToNull(input.reason),
            updatedBy: actor?.actorId ?? null,
            updatedAt: now,
          })
          .where('membershipId', '=', membershipId)
          .execute();
      } else {
        await connection.query
          .insertInto(tables.memberships)
          .values({
            membershipId,
            personId: input.personId,
            deploymentId: input.deploymentId,
            status,
            source: blankToNull(input.source) ?? 'manual',
            validFrom,
            validTo,
            revision,
            reason: blankToNull(input.reason),
            createdBy: actor?.actorId ?? null,
            updatedBy: actor?.actorId ?? null,
            createdAt: now,
            updatedAt: now,
          })
          .execute();
      }
      await this.audit.append(
        {
          action: 'membership.granted',
          actorId: actor?.actorId,
          personId: input.personId,
          appId: deployment.appId,
          requestId: actor?.requestId,
          entityType: 'membership',
          entityId: membershipId,
          details: {
            status,
            revision,
            appId: deployment.appId,
            deploymentId: input.deploymentId,
          },
        },
        connection,
      );
      return this.require(membershipId, connection);
    });
  }

  public async revoke(
    input: {
      readonly deploymentId: string;
      readonly personId: string;
      readonly reason?: string | null;
    },
    actor?: ActorContext,
  ): Promise<MembershipView> {
    const deployment = await this.deployments.get(input.deploymentId);
    const current = await this.find(input.personId, input.deploymentId);
    if (!current) {
      throw hubError(
        'NOT_FOUND',
        'IDENTITY_HUB_MEMBERSHIP_NOT_FOUND',
        'The membership was not found.',
      );
    }
    if (current.status === 'revoked') return current;
    return this.runtime.transaction(async (connection) => {
      const now = this.runtime.now();
      await connection.query
        .updateTable(tables.memberships)
        .set({
          status: 'revoked',
          revision: current.revision + 1,
          reason: blankToNull(input.reason) ?? current.reason,
          updatedBy: actor?.actorId ?? null,
          updatedAt: now,
        })
        .where('membershipId', '=', current.membershipId)
        .execute();
      await this.audit.append(
        {
          action: 'membership.revoked',
          actorId: actor?.actorId,
          personId: input.personId,
          appId: deployment.appId,
          requestId: actor?.requestId,
          entityType: 'membership',
          entityId: current.membershipId,
          details: {
            appId: deployment.appId,
            deploymentId: input.deploymentId,
            revision: current.revision + 1,
          },
        },
        connection,
      );
      return this.require(current.membershipId, connection);
    });
  }

  public async pause(
    input: {
      readonly deploymentId: string;
      readonly personId: string;
      readonly reason?: string | null;
    },
    actor?: ActorContext,
  ): Promise<MembershipView> {
    const deployment = await this.deployments.get(input.deploymentId);
    const current = await this.find(input.personId, input.deploymentId);
    if (!current) {
      throw hubError(
        'NOT_FOUND',
        'IDENTITY_HUB_MEMBERSHIP_NOT_FOUND',
        'The membership was not found.',
      );
    }
    if (current.status === 'revoked') {
      throw hubError(
        'FAILED_PRECONDITION',
        'IDENTITY_HUB_MEMBERSHIP_REVOKED',
        'A revoked membership cannot be paused.',
      );
    }
    if (current.status === 'suspended') return current;
    return this.runtime.transaction(async (connection) => {
      const now = this.runtime.now();
      const revision = current.revision + 1;
      await connection.query
        .updateTable(tables.memberships)
        .set({
          status: 'suspended',
          revision,
          reason: blankToNull(input.reason) ?? current.reason,
          updatedBy: actor?.actorId ?? null,
          updatedAt: now,
        })
        .where('membershipId', '=', current.membershipId)
        .execute();
      await this.audit.append(
        {
          action: 'membership.suspended',
          actorId: actor?.actorId,
          personId: input.personId,
          appId: deployment.appId,
          requestId: actor?.requestId,
          entityType: 'membership',
          entityId: current.membershipId,
          details: {
            appId: deployment.appId,
            deploymentId: input.deploymentId,
            revision,
          },
        },
        connection,
      );
      return this.require(current.membershipId, connection);
    });
  }

  public async grantMany(
    input: Omit<GrantMembershipInput, 'personId'> & {
      readonly personIds: readonly string[];
    },
    actor?: ActorContext,
  ): Promise<readonly MembershipBatchItem[]> {
    if (input.personIds.length === 0) {
      throw hubError(
        'INVALID_ARGUMENT',
        'IDENTITY_HUB_PERSON_IDS_REQUIRED',
        'A membership batch needs at least one person.',
      );
    }
    if (input.personIds.length > 100) {
      throw hubError(
        'INVALID_ARGUMENT',
        'IDENTITY_HUB_PERSON_IDS_TOO_MANY',
        'A membership batch accepts at most 100 persons.',
      );
    }
    const results: MembershipBatchItem[] = [];
    for (const personId of input.personIds) {
      try {
        const membership = await this.grant({ ...input, personId }, actor);
        results.push({ personId, ok: true, membership });
      } catch (error) {
        if (!(error instanceof ApiError)) throw error;
        results.push({
          personId,
          ok: false,
          error: {
            status: error.status,
            reason: error.reason,
            message: error.message,
          },
        });
      }
    }
    return results;
  }

  public async listForPerson(
    personId: string,
  ): Promise<readonly MembershipView[]> {
    const rows = await this.runtime.database
      .connection()
      .query.selectFrom(tables.memberships)
      .selectAll()
      .where('personId', '=', personId)
      .orderBy('updatedAt', 'desc')
      .execute();
    return rows.map((row) => toMembership(row as Record<string, unknown>));
  }

  public async list(
    deploymentId: string,
    query: PageQuery = {},
  ): Promise<Page<MembershipView>> {
    const window = pageWindow(query);
    const connection = this.runtime.database.connection();
    const [rows, countRow] = await Promise.all([
      connection.query
        .selectFrom(tables.memberships)
        .selectAll()
        .where('deploymentId', '=', deploymentId)
        .orderBy('createdAt', 'desc')
        .limit(window.pageSize)
        .offset(window.offset)
        .execute(),
      connection.query
        .selectFrom(tables.memberships)
        .select(({ fn }) => [fn.countAll().as('total')])
        .where('deploymentId', '=', deploymentId)
        .executeTakeFirst(),
    ]);
    return {
      items: rows.map((row) => toMembership(row as Record<string, unknown>)),
      total: Number((countRow as { total?: unknown } | undefined)?.total ?? 0),
      page: window.page,
      pageSize: window.pageSize,
    };
  }

  public async find(
    personId: string,
    deploymentId: string,
  ): Promise<MembershipView | undefined> {
    const row = await this.runtime.database
      .connection()
      .query.selectFrom(tables.memberships)
      .selectAll()
      .where('personId', '=', personId)
      .where('deploymentId', '=', deploymentId)
      .executeTakeFirst();
    return row ? toMembership(row) : undefined;
  }

  private async require(
    membershipId: string,
    connection = this.runtime.database.connection(),
  ): Promise<MembershipView> {
    const row = await connection.query
      .selectFrom(tables.memberships)
      .selectAll()
      .where('membershipId', '=', membershipId)
      .executeTakeFirst();
    if (!row) {
      throw hubError(
        'NOT_FOUND',
        'IDENTITY_HUB_MEMBERSHIP_NOT_FOUND',
        'The membership was not found.',
      );
    }
    return toMembership(row);
  }
}

function membershipInstant(
  input: string | null | undefined,
  current: string | null | undefined,
): Date | null {
  if (input === undefined) return current ? new Date(current) : null;
  return input ? new Date(input) : null;
}

function deploymentIdOf(
  requested: string | undefined,
  appId: string,
  environment: string,
): string {
  const deploymentId = requested?.trim() || `${appId}-${environment}`;
  if (!deploymentId) {
    throw hubError(
      'INVALID_ARGUMENT',
      'IDENTITY_HUB_DEPLOYMENT_ID_REQUIRED',
      'A deployment needs an id.',
    );
  }
  if (deploymentId.length > 128) {
    throw hubError(
      'INVALID_ARGUMENT',
      'IDENTITY_HUB_DEPLOYMENT_ID_TOO_LONG',
      'A deployment id must be at most 128 characters.',
    );
  }
  return deploymentId;
}

export function toApp(row: Record<string, unknown>): AppView {
  const status = str(row.status);
  return {
    appId: str(row.appId),
    displayName: str(row.displayName),
    packageName: strOrNull(row.packageName),
    sourcePath: strOrNull(row.sourcePath),
    sourceVersion: strOrNull(row.sourceVersion),
    sourceCommit: strOrNull(row.sourceCommit),
    status: isRecordStatus(status) ? status : 'active',
    owner: strOrNull(row.owner),
    metadata: readJson<Record<string, unknown> | null>(row.metadata, null),
    createdAt: iso(toDate(row.createdAt)),
    updatedAt: iso(toDate(row.updatedAt)),
  };
}

function assertPackageUnlocked(
  current: AppView,
  packageName: string | null,
): void {
  const catalogManaged = Boolean(
    current.sourcePath || current.sourceVersion || current.sourceCommit,
  );
  if (!catalogManaged || packageName === current.packageName) return;
  throw hubError(
    'FAILED_PRECONDITION',
    'IDENTITY_HUB_APP_PACKAGE_LOCKED',
    'The package name of a catalog application cannot be changed.',
  );
}

async function assertPackageAvailable(
  connection: DatabaseConnection,
  packageName: string,
  appId: string,
): Promise<void> {
  const row = await connection.query
    .selectFrom(tables.apps)
    .select(['appId'])
    .where('packageName', '=', packageName)
    .where('appId', '!=', appId)
    .executeTakeFirst();
  if (!row || str((row as { appId?: unknown }).appId) === appId) return;
  throw hubError(
    'ALREADY_EXISTS',
    'IDENTITY_HUB_APP_PACKAGE_EXISTS',
    'Another application already uses this package name.',
  );
}

function toDeployment(row: Record<string, unknown>): DeploymentView {
  const status = str(row.status);
  return {
    deploymentId: str(row.deploymentId),
    appId: str(row.appId),
    environment: str(row.environment),
    publicOrigin: strOrNull(row.publicOrigin),
    oidcClientId: strOrNull(row.oidcClientId),
    issuer: strOrNull(row.issuer),
    redirectUris: readJson<string[]>(row.redirectUris, []),
    postLogoutRedirectUris: readJson<string[]>(row.postLogoutRedirectUris, []),
    releaseId: strOrNull(row.releaseId),
    status: isRecordStatus(status) ? status : 'active',
    metadata: readJson<Record<string, unknown> | null>(row.metadata, null),
    createdAt: iso(toDate(row.createdAt)),
    updatedAt: iso(toDate(row.updatedAt)),
  };
}

function toMembership(row: Record<string, unknown>): MembershipView {
  const status = str(row.status);
  return {
    membershipId: str(row.membershipId),
    personId: str(row.personId),
    deploymentId: str(row.deploymentId),
    status: isMembershipStatus(status) ? status : 'invited',
    source: str(row.source),
    validFrom: isoOrNull(toDateOrNull(row.validFrom)),
    validTo: isoOrNull(toDateOrNull(row.validTo)),
    revision: toInt(row.revision),
    reason: strOrNull(row.reason),
    createdBy: strOrNull(row.createdBy),
    updatedBy: strOrNull(row.updatedBy),
    createdAt: iso(toDate(row.createdAt)),
    updatedAt: iso(toDate(row.updatedAt)),
  };
}
