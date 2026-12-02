import { createHash } from 'node:crypto';

import { isUniqueConstraintViolation } from '@nocobase/db';

import { hubError } from '../errors.js';
import type {
  ActorContext,
  AssignmentSource,
  AssignmentStatus,
  AssignmentSubjectType,
  Page,
  PageQuery,
  PolicyDeliveryStatus,
  RoleStatus,
} from '../model.js';
import {
  isAssignmentSource,
  isAssignmentStatus,
  isAssignmentSubjectType,
  isRoleStatus,
  pageWindow,
} from '../model.js';
import {
  iso,
  isoOrNull,
  readJson,
  str,
  strOrNull,
  toDate,
  toInt,
  writeJson,
} from '../rows.js';
import type { HubRuntime } from '../runtime.js';
import { tables } from '../tables.js';
import type { AppIdAliasService } from './app-aliases.js';
import type { AppRegistryService, DeploymentService } from './apps.js';
import type { IdentityAuditLog } from './audit.js';

const ROLE_KEY_PATTERN = /^[a-z][a-z0-9-]{0,62}$/;
const RESOURCE_KEY_PATTERN = /^[a-z][a-z0-9._-]{0,62}$/;
const FORBIDDEN_ROLE_KEYS = new Set(['root', 'unrestricted']);

export interface PermissionActionInput {
  readonly key: string;
  readonly name: string;
}

export interface PermissionResourceInput {
  readonly resource: string;
  readonly name: string;
  readonly actions: readonly PermissionActionInput[];
  readonly scopes?: readonly string[];
}

export interface PermissionManifestInput {
  readonly appId: string;
  readonly packageName: string;
  readonly appVersion: string;
  readonly manifestVersion: number;
  readonly permissions: readonly PermissionResourceInput[];
}

export interface ManifestView {
  readonly manifestId: string;
  readonly appId: string;
  readonly packageName: string;
  readonly appVersion: string;
  readonly manifestVersion: number;
  readonly digest: string;
  readonly payload: PermissionManifestInput;
  readonly status: string;
  readonly createdBy: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface RolePermissionInput {
  readonly resourceKey: string;
  readonly actionKey: string;
  readonly dataScope?: string | null;
  readonly fieldScope?: readonly string[] | null;
}

export interface RoleInput {
  readonly roleKey: string;
  readonly displayName: string;
  readonly status?: RoleStatus;
  readonly permissions: readonly RolePermissionInput[];
}

export interface RoleView {
  readonly roleId: string;
  readonly appId: string;
  readonly roleKey: string;
  readonly displayName: string;
  readonly status: RoleStatus;
  readonly revision: number;
  readonly permissions: readonly RolePermissionView[];
  readonly createdBy: string | null;
  readonly updatedBy: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface RolePermissionView {
  readonly bindingId: string;
  readonly resourceKey: string;
  readonly actionKey: string;
  readonly dataScope: string | null;
  readonly fieldScope: readonly string[] | null;
  readonly status: string;
}

export interface AssignmentInput {
  readonly roleKey: string;
  readonly subjectType: AssignmentSubjectType;
  readonly subjectId: string;
  readonly source?: AssignmentSource;
  readonly validFrom?: string | null;
  readonly validTo?: string | null;
  readonly reason?: string | null;
}

export interface AssignmentView {
  readonly assignmentId: string;
  readonly appId: string;
  readonly roleKey: string;
  readonly subjectType: AssignmentSubjectType;
  readonly subjectId: string;
  readonly status: AssignmentStatus;
  readonly source: AssignmentSource;
  readonly validFrom: string | null;
  readonly validTo: string | null;
  readonly revision: number;
  readonly reason: string | null;
  readonly createdBy: string | null;
  readonly updatedBy: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface PolicyView {
  readonly policyId: string;
  readonly appId: string;
  readonly deploymentId: string;
  readonly policyRevision: number;
  readonly manifestVersion: number;
  readonly policyDigest: string;
  readonly payload: PolicyPayload;
  readonly publishedBy: string | null;
  readonly reason: string | null;
  readonly publishedAt: string;
}

export interface PolicyPayload {
  readonly appId: string;
  readonly deploymentId: string;
  readonly manifestVersion: number;
  readonly policyRevision: number;
  readonly roles: readonly RoleView[];
  readonly assignments: readonly AssignmentView[];
}

export interface PolicyDeliveryView {
  readonly deliveryId: string;
  readonly policyId: string;
  readonly deploymentId: string;
  readonly status: PolicyDeliveryStatus;
  readonly attempts: number;
  readonly lastError: string | null;
  readonly acknowledgedRevision: number | null;
  readonly acknowledgedAt: string | null;
  readonly lastAttemptAt: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface AuthorizedAppView {
  readonly appId: string;
  readonly deploymentId: string;
  readonly displayName: string;
  readonly publicOrigin: string | null;
  readonly membershipStatus: string;
  readonly personStatus: string;
}

export class IdentityIamService {
  public constructor(
    private readonly runtime: HubRuntime,
    private readonly audit: IdentityAuditLog,
    private readonly apps: AppRegistryService,
    private readonly deployments: DeploymentService,
    private readonly aliases: AppIdAliasService,
  ) {}

  public async registerManifest(
    input: PermissionManifestInput,
    actor?: ActorContext,
  ): Promise<ManifestView> {
    const appId = await this.aliases.assertWritable(input.appId);
    await this.apps.get(appId);
    if (input.packageName.trim() === '') {
      throw hubError(
        'INVALID_ARGUMENT',
        'IDENTITY_HUB_MANIFEST_PACKAGE_REQUIRED',
        'A permission manifest needs a package name.',
      );
    }
    if (!Number.isInteger(input.manifestVersion) || input.manifestVersion < 1) {
      throw hubError(
        'INVALID_ARGUMENT',
        'IDENTITY_HUB_MANIFEST_VERSION_INVALID',
        'manifestVersion must be a positive integer.',
      );
    }
    const permissions = normalizePermissions(input.permissions);
    const payload: PermissionManifestInput = {
      appId,
      packageName: input.packageName.trim(),
      appVersion: input.appVersion.trim() || '0.0.0',
      manifestVersion: input.manifestVersion,
      permissions,
    };
    const digest = sha256(payload);
    try {
      return await this.runtime.transaction(async (connection) => {
        const current = await connection.query
          .selectFrom(tables.permissionManifests)
          .selectAll()
          .where('appId', '=', appId)
          .where('status', '=', 'active')
          .executeTakeFirst();
        if (current && toInt(current.manifestVersion) > input.manifestVersion) {
          throw hubError(
            'FAILED_PRECONDITION',
            'IDENTITY_HUB_MANIFEST_VERSION_REGRESSED',
            'A newer permission manifest is already active.',
          );
        }
        if (
          current &&
          toInt(current.manifestVersion) === input.manifestVersion
        ) {
          const existing = toManifest(current);
          if (existing.digest !== digest) {
            throw hubError(
              'ALREADY_EXISTS',
              'IDENTITY_HUB_MANIFEST_DIGEST_CONFLICT',
              'The same manifest version already exists with a different digest.',
            );
          }
          return existing;
        }
        const now = this.runtime.now();
        if (current) {
          await connection.query
            .updateTable(tables.permissionManifests)
            .set({ status: 'superseded', updatedAt: now })
            .where('manifestId', '=', str(current.manifestId))
            .execute();
        }
        const row = {
          manifestId: this.runtime.id(),
          appId,
          packageName: payload.packageName,
          appVersion: payload.appVersion,
          manifestVersion: payload.manifestVersion,
          digest,
          payload: writeJson(payload) as string,
          status: 'active',
          createdBy: actor?.actorId ?? null,
          createdAt: now,
          updatedAt: now,
        };
        await connection.query
          .insertInto(tables.permissionManifests)
          .values(row)
          .execute();
        for (const resource of permissions) {
          const resourceId = this.runtime.id();
          await connection.query
            .insertInto(tables.permissionResources)
            .values({
              resourceId,
              appId,
              manifestId: row.manifestId,
              resourceKey: resource.resource,
              displayName: resource.name,
              scopes: writeJson(resource.scopes ?? []),
              status: 'active',
              createdAt: now,
              updatedAt: now,
            })
            .execute();
          for (const action of resource.actions) {
            await connection.query
              .insertInto(tables.permissionActions)
              .values({
                actionId: this.runtime.id(),
                resourceId,
                actionKey: action.key,
                displayName: action.name,
                createdAt: now,
              })
              .execute();
          }
        }
        await this.audit.append(
          {
            action: 'app.manifest.updated',
            actorId: actor?.actorId,
            appId,
            requestId: actor?.requestId,
            entityType: 'manifest',
            entityId: row.manifestId,
            details: {
              manifestVersion: payload.manifestVersion,
              digest,
            },
          },
          connection,
        );
        return toManifest(row);
      });
    } catch (error) {
      if (isUniqueConstraintViolation(error)) {
        throw hubError(
          'ALREADY_EXISTS',
          'IDENTITY_HUB_MANIFEST_EXISTS',
          'A permission manifest with this version already exists.',
        );
      }
      throw error;
    }
  }

  public async getManifest(appId: string): Promise<ManifestView> {
    const resolved = await this.aliases.resolveRead(appId);
    const row = await this.runtime.database
      .connection()
      .query.selectFrom(tables.permissionManifests)
      .selectAll()
      .where('appId', '=', resolved)
      .where('status', '=', 'active')
      .executeTakeFirst();
    if (!row) {
      throw hubError(
        'NOT_FOUND',
        'IDENTITY_HUB_MANIFEST_NOT_FOUND',
        'No active permission manifest is registered for this application.',
      );
    }
    return toManifest(row);
  }

  public async createRole(
    appId: string,
    input: RoleInput,
    actor?: ActorContext,
  ): Promise<RoleView> {
    const resolved = await this.aliases.assertWritable(appId);
    await this.apps.get(resolved);
    const roleKey = requireRoleKey(input.roleKey);
    const permissions = await this.validatePermissions(
      resolved,
      input.permissions,
    );
    try {
      return await this.runtime.transaction(async (connection) => {
        const now = this.runtime.now();
        const roleId = this.runtime.id();
        await connection.query
          .insertInto(tables.roles)
          .values({
            roleId,
            appId: resolved,
            roleKey,
            displayName: requireName(input.displayName, 'displayName'),
            status: input.status ?? 'active',
            revision: 1,
            createdBy: actor?.actorId ?? null,
            updatedBy: actor?.actorId ?? null,
            createdAt: now,
            updatedAt: now,
          })
          .execute();
        await this.replacePermissions(connection, roleId, permissions, now);
        await this.audit.append(
          {
            action: 'role.created',
            actorId: actor?.actorId,
            appId: resolved,
            requestId: actor?.requestId,
            entityType: 'role',
            entityId: roleId,
            details: { roleKey, revision: 1 },
          },
          connection,
        );
        return this.loadRole(connection, roleId);
      });
    } catch (error) {
      if (isUniqueConstraintViolation(error)) {
        throw hubError(
          'ALREADY_EXISTS',
          'IDENTITY_HUB_ROLE_EXISTS',
          `Role "${roleKey}" already exists for this application.`,
        );
      }
      throw error;
    }
  }

  public async updateRole(
    appId: string,
    roleKey: string,
    input: Partial<RoleInput>,
    actor?: ActorContext,
  ): Promise<RoleView> {
    const resolved = await this.aliases.assertWritable(appId);
    const current = await this.requireRole(resolved, roleKey);
    if (input.status && !isRoleStatus(input.status)) {
      throw hubError(
        'INVALID_ARGUMENT',
        'IDENTITY_HUB_ROLE_STATUS_INVALID',
        'Role status must be active or disabled.',
      );
    }
    const permissions = input.permissions
      ? await this.validatePermissions(resolved, input.permissions)
      : current.permissions;
    return this.runtime.transaction(async (connection) => {
      const now = this.runtime.now();
      const revision = current.revision + 1;
      await connection.query
        .updateTable(tables.roles)
        .set({
          displayName: input.displayName
            ? requireName(input.displayName, 'displayName')
            : current.displayName,
          status: input.status ?? current.status,
          revision,
          updatedBy: actor?.actorId ?? null,
          updatedAt: now,
        })
        .where('roleId', '=', current.roleId)
        .execute();
      if (input.permissions) {
        await connection.query
          .deleteFrom(tables.rolePermissions)
          .where('roleId', '=', current.roleId)
          .execute();
        await this.replacePermissions(
          connection,
          current.roleId,
          permissions,
          now,
        );
      }
      await this.audit.append(
        {
          action: 'role.updated',
          actorId: actor?.actorId,
          appId: resolved,
          requestId: actor?.requestId,
          entityType: 'role',
          entityId: current.roleId,
          details: { roleKey: current.roleKey, revision },
        },
        connection,
      );
      return this.loadRole(connection, current.roleId);
    });
  }

  public async listRoles(
    appId: string,
    query: PageQuery = {},
  ): Promise<Page<RoleView>> {
    const resolved = await this.aliases.resolveRead(appId);
    const window = pageWindow(query);
    const connection = this.runtime.database.connection();
    const rows = await connection.query
      .selectFrom(tables.roles)
      .selectAll()
      .where('appId', '=', resolved)
      .orderBy('roleKey', 'asc')
      .limit(window.pageSize)
      .offset(window.offset)
      .execute();
    const counted = await connection.query
      .selectFrom(tables.roles)
      .select(({ fn }) => [fn.countAll().as('total')])
      .where('appId', '=', resolved)
      .executeTakeFirst();
    const items = [];
    for (const row of rows) {
      items.push(await this.loadRole(connection, str(row.roleId)));
    }
    return {
      items,
      total: toInt(counted?.total),
      page: window.page,
      pageSize: window.pageSize,
    };
  }

  public async assign(
    appId: string,
    input: AssignmentInput,
    actor?: ActorContext,
  ): Promise<AssignmentView> {
    const resolved = await this.aliases.assertWritable(appId);
    await this.requireRole(resolved, input.roleKey);
    if (!isAssignmentSubjectType(input.subjectType)) {
      throw hubError(
        'INVALID_ARGUMENT',
        'IDENTITY_HUB_ASSIGNMENT_SUBJECT_INVALID',
        'Assignment subjectType must be person or department.',
      );
    }
    const source = input.source ?? 'iam';
    if (!isAssignmentSource(source)) {
      throw hubError(
        'INVALID_ARGUMENT',
        'IDENTITY_HUB_ASSIGNMENT_SOURCE_INVALID',
        'Assignment source must be iam, migration, or emergency.',
      );
    }
    if (!input.subjectId.trim()) {
      throw hubError(
        'INVALID_ARGUMENT',
        'IDENTITY_HUB_ASSIGNMENT_SUBJECT_REQUIRED',
        'An assignment needs a subjectId.',
      );
    }
    return this.runtime.transaction(async (connection) => {
      const existing = await connection.query
        .selectFrom(tables.roleAssignments)
        .selectAll()
        .where('appId', '=', resolved)
        .where('roleKey', '=', input.roleKey)
        .where('subjectType', '=', input.subjectType)
        .where('subjectId', '=', input.subjectId)
        .where('status', '=', 'active')
        .executeTakeFirst();
      if (existing) {
        return toAssignment(existing);
      }
      const now = this.runtime.now();
      const row = {
        assignmentId: this.runtime.id(),
        appId: resolved,
        roleKey: input.roleKey,
        subjectType: input.subjectType,
        subjectId: input.subjectId,
        status: 'active',
        source,
        validFrom: input.validFrom ? new Date(input.validFrom) : null,
        validTo: input.validTo ? new Date(input.validTo) : null,
        revision: 1,
        reason: input.reason ?? null,
        createdBy: actor?.actorId ?? null,
        updatedBy: actor?.actorId ?? null,
        createdAt: now,
        updatedAt: now,
      };
      await connection.query
        .insertInto(tables.roleAssignments)
        .values(row)
        .execute();
      await this.audit.append(
        {
          action: 'role.assigned',
          actorId: actor?.actorId,
          appId: resolved,
          personId: input.subjectType === 'person' ? input.subjectId : null,
          requestId: actor?.requestId,
          entityType: 'assignment',
          entityId: row.assignmentId,
          details: {
            roleKey: input.roleKey,
            subjectType: input.subjectType,
            subjectId: input.subjectId,
            source,
            revision: 1,
          },
        },
        connection,
      );
      return toAssignment(row);
    });
  }

  public async revokeAssignment(
    appId: string,
    assignmentId: string,
    actor?: ActorContext,
  ): Promise<AssignmentView> {
    const resolved = await this.aliases.assertWritable(appId);
    return this.runtime.transaction(async (connection) => {
      const row = await connection.query
        .selectFrom(tables.roleAssignments)
        .selectAll()
        .where('assignmentId', '=', assignmentId)
        .where('appId', '=', resolved)
        .executeTakeFirst();
      if (!row) {
        throw hubError(
          'NOT_FOUND',
          'IDENTITY_HUB_ASSIGNMENT_NOT_FOUND',
          'The role assignment was not found.',
        );
      }
      const current = toAssignment(row);
      if (current.status === 'revoked') return current;
      const now = this.runtime.now();
      const revision = current.revision + 1;
      await connection.query
        .updateTable(tables.roleAssignments)
        .set({
          status: 'revoked',
          revision,
          updatedBy: actor?.actorId ?? null,
          updatedAt: now,
        })
        .where('assignmentId', '=', assignmentId)
        .execute();
      await this.audit.append(
        {
          action: 'role.revoked',
          actorId: actor?.actorId,
          appId: resolved,
          personId: current.subjectType === 'person' ? current.subjectId : null,
          requestId: actor?.requestId,
          entityType: 'assignment',
          entityId: assignmentId,
          details: {
            roleKey: current.roleKey,
            subjectType: current.subjectType,
            subjectId: current.subjectId,
            source: current.source,
            revision,
          },
        },
        connection,
      );
      return {
        ...current,
        status: 'revoked',
        revision,
        updatedBy: actor?.actorId ?? null,
        updatedAt: now.toISOString(),
      };
    });
  }

  public async listAssignments(
    appId: string,
    query: PageQuery & {
      readonly subjectId?: string;
      readonly roleKey?: string;
      readonly status?: AssignmentStatus;
    } = {},
  ): Promise<Page<AssignmentView>> {
    const resolved = await this.aliases.resolveRead(appId);
    const window = pageWindow(query);
    let listed = this.runtime.database
      .connection()
      .query.selectFrom(tables.roleAssignments)
      .selectAll()
      .where('appId', '=', resolved);
    let counted = this.runtime.database
      .connection()
      .query.selectFrom(tables.roleAssignments)
      .select(({ fn }) => [fn.countAll().as('total')])
      .where('appId', '=', resolved);
    if (query.subjectId) {
      listed = listed.where('subjectId', '=', query.subjectId);
      counted = counted.where('subjectId', '=', query.subjectId);
    }
    if (query.roleKey) {
      listed = listed.where('roleKey', '=', query.roleKey);
      counted = counted.where('roleKey', '=', query.roleKey);
    }
    if (query.status && isAssignmentStatus(query.status)) {
      listed = listed.where('status', '=', query.status);
      counted = counted.where('status', '=', query.status);
    }
    const rows = await listed
      .orderBy('createdAt', 'desc')
      .limit(window.pageSize)
      .offset(window.offset)
      .execute();
    const total = await counted.executeTakeFirst();
    return {
      items: rows.map(toAssignment),
      total: toInt(total?.total),
      page: window.page,
      pageSize: window.pageSize,
    };
  }

  public async publishPolicy(
    appId: string,
    input: { readonly deploymentId?: string; readonly reason?: string | null },
    actor?: ActorContext,
  ): Promise<{
    readonly policies: readonly PolicyView[];
    readonly deliveries: readonly PolicyDeliveryView[];
  }> {
    const resolved = await this.aliases.assertWritable(appId);
    const app = await this.apps.get(resolved);
    const deployments = input.deploymentId
      ? [await this.deployments.get(input.deploymentId)]
      : (await this.deployments.list(resolved, { page: 1, pageSize: 100 }))
          .items;
    if (deployments.length === 0) {
      throw hubError(
        'FAILED_PRECONDITION',
        'IDENTITY_HUB_POLICY_DEPLOYMENT_REQUIRED',
        'A policy publish needs at least one deployment.',
      );
    }
    const manifest = await this.getManifest(resolved).catch(
      (error: unknown) => {
        if (
          error instanceof Error &&
          'reason' in error &&
          (error as { reason?: string }).reason ===
            'IDENTITY_HUB_MANIFEST_NOT_FOUND'
        ) {
          return null;
        }
        throw error;
      },
    );
    const roles = (await this.listRoles(resolved, { page: 1, pageSize: 100 }))
      .items;
    const assignments = (
      await this.listAssignments(resolved, {
        page: 1,
        pageSize: 100,
        status: 'active',
      })
    ).items;
    return this.runtime.transaction(async (connection) => {
      const policies: PolicyView[] = [];
      const deliveries: PolicyDeliveryView[] = [];
      for (const deployment of deployments) {
        if (deployment.appId !== resolved) {
          throw hubError(
            'INVALID_ARGUMENT',
            'IDENTITY_HUB_POLICY_DEPLOYMENT_MISMATCH',
            'The deployment does not belong to this application.',
          );
        }
        const latest = await connection.query
          .selectFrom(tables.policyRevisions)
          .select('policyRevision')
          .where('deploymentId', '=', deployment.deploymentId)
          .orderBy('policyRevision', 'desc')
          .executeTakeFirst();
        const policyRevision = toInt(latest?.policyRevision) + 1;
        const payload: PolicyPayload = {
          appId: resolved,
          deploymentId: deployment.deploymentId,
          manifestVersion: manifest?.manifestVersion ?? 0,
          policyRevision,
          roles,
          assignments,
        };
        const policyDigest = sha256(payload);
        const now = this.runtime.now();
        const policyId = this.runtime.id();
        await connection.query
          .insertInto(tables.policyRevisions)
          .values({
            policyId,
            appId: resolved,
            deploymentId: deployment.deploymentId,
            policyRevision,
            manifestVersion: payload.manifestVersion,
            policyDigest,
            payload: writeJson(payload) as string,
            publishedBy: actor?.actorId ?? null,
            reason: input.reason ?? null,
            publishedAt: now,
          })
          .execute();
        const deliveryId = this.runtime.id();
        await connection.query
          .insertInto(tables.policyDeliveries)
          .values({
            deliveryId,
            policyId,
            deploymentId: deployment.deploymentId,
            status: 'pending',
            attempts: 0,
            lastError: null,
            acknowledgedRevision: null,
            acknowledgedAt: null,
            lastAttemptAt: null,
            createdAt: now,
            updatedAt: now,
          })
          .execute();
        await this.audit.append(
          {
            action: 'app.policy.published',
            actorId: actor?.actorId,
            appId: resolved,
            requestId: actor?.requestId,
            entityType: 'policy',
            entityId: policyId,
            details: {
              deploymentId: deployment.deploymentId,
              policyRevision,
              policyDigest,
              appDisplayName: app.displayName,
            },
          },
          connection,
        );
        policies.push({
          policyId,
          appId: resolved,
          deploymentId: deployment.deploymentId,
          policyRevision,
          manifestVersion: payload.manifestVersion,
          policyDigest,
          payload,
          publishedBy: actor?.actorId ?? null,
          reason: input.reason ?? null,
          publishedAt: now.toISOString(),
        });
        deliveries.push({
          deliveryId,
          policyId,
          deploymentId: deployment.deploymentId,
          status: 'pending',
          attempts: 0,
          lastError: null,
          acknowledgedRevision: null,
          acknowledgedAt: null,
          lastAttemptAt: null,
          createdAt: now.toISOString(),
          updatedAt: now.toISOString(),
        });
      }
      return { policies, deliveries };
    });
  }

  public async listPolicies(
    appId: string,
    query: PageQuery & { readonly deploymentId?: string } = {},
  ): Promise<Page<PolicyView>> {
    const resolved = await this.aliases.resolveRead(appId);
    const window = pageWindow(query);
    let listed = this.runtime.database
      .connection()
      .query.selectFrom(tables.policyRevisions)
      .selectAll()
      .where('appId', '=', resolved);
    let counted = this.runtime.database
      .connection()
      .query.selectFrom(tables.policyRevisions)
      .select(({ fn }) => [fn.countAll().as('total')])
      .where('appId', '=', resolved);
    if (query.deploymentId) {
      listed = listed.where('deploymentId', '=', query.deploymentId);
      counted = counted.where('deploymentId', '=', query.deploymentId);
    }
    const rows = await listed
      .orderBy('policyRevision', 'desc')
      .limit(window.pageSize)
      .offset(window.offset)
      .execute();
    const total = await counted.executeTakeFirst();
    return {
      items: rows.map(toPolicy),
      total: toInt(total?.total),
      page: window.page,
      pageSize: window.pageSize,
    };
  }

  public async latestPolicy(deploymentId: string): Promise<PolicyView | null> {
    const row = await this.runtime.database
      .connection()
      .query.selectFrom(tables.policyRevisions)
      .selectAll()
      .where('deploymentId', '=', deploymentId)
      .orderBy('policyRevision', 'desc')
      .executeTakeFirst();
    return row ? toPolicy(row) : null;
  }

  public async syncStatus(deploymentId: string): Promise<{
    readonly deploymentId: string;
    readonly latest: PolicyView | null;
    readonly delivery: PolicyDeliveryView | null;
  }> {
    await this.deployments.get(deploymentId);
    const latest = await this.latestPolicy(deploymentId);
    if (!latest) {
      return { deploymentId, latest: null, delivery: null };
    }
    const row = await this.runtime.database
      .connection()
      .query.selectFrom(tables.policyDeliveries)
      .selectAll()
      .where('policyId', '=', latest.policyId)
      .where('deploymentId', '=', deploymentId)
      .executeTakeFirst();
    return {
      deploymentId,
      latest,
      delivery: row ? toDelivery(row) : null,
    };
  }

  public async acknowledge(input: {
    readonly deploymentId: string;
    readonly policyRevision: number;
    readonly policyDigest: string;
    readonly status: 'acknowledged' | 'failed';
    readonly error?: string | null;
  }): Promise<PolicyDeliveryView> {
    const latest = await this.latestPolicy(input.deploymentId);
    if (!latest) {
      throw hubError(
        'NOT_FOUND',
        'IDENTITY_HUB_POLICY_NOT_FOUND',
        'No policy has been published for this deployment.',
      );
    }
    if (input.policyRevision < latest.policyRevision) {
      throw hubError(
        'FAILED_PRECONDITION',
        'IDENTITY_HUB_POLICY_REVISION_STALE',
        'The acknowledgement revision is older than the published policy.',
      );
    }
    if (
      input.status === 'acknowledged' &&
      input.policyDigest !== latest.policyDigest
    ) {
      throw hubError(
        'FAILED_PRECONDITION',
        'IDENTITY_HUB_POLICY_DIGEST_MISMATCH',
        'The acknowledged policy digest does not match the published policy.',
      );
    }
    const now = this.runtime.now();
    await this.runtime.database
      .connection()
      .query.updateTable(tables.policyDeliveries)
      .set({
        status: input.status === 'failed' ? 'failed' : 'acknowledged',
        lastError: input.error ?? null,
        acknowledgedRevision: input.policyRevision,
        acknowledgedAt: input.status === 'acknowledged' ? now : null,
        lastAttemptAt: now,
        updatedAt: now,
        attempts: latest && input.status === 'failed' ? undefined : undefined,
      })
      .where('policyId', '=', latest.policyId)
      .where('deploymentId', '=', input.deploymentId)
      .execute();
    const row = await this.runtime.database
      .connection()
      .query.selectFrom(tables.policyDeliveries)
      .selectAll()
      .where('policyId', '=', latest.policyId)
      .where('deploymentId', '=', input.deploymentId)
      .executeTakeFirst();
    if (!row) {
      throw hubError(
        'NOT_FOUND',
        'IDENTITY_HUB_POLICY_DELIVERY_NOT_FOUND',
        'The policy delivery record was not found.',
      );
    }
    return toDelivery(row);
  }

  public async markDeliveryAttempt(
    deploymentId: string,
    error?: string | null,
  ): Promise<PolicyDeliveryView | null> {
    const latest = await this.latestPolicy(deploymentId);
    if (!latest) return null;
    const current = await this.runtime.database
      .connection()
      .query.selectFrom(tables.policyDeliveries)
      .selectAll()
      .where('policyId', '=', latest.policyId)
      .where('deploymentId', '=', deploymentId)
      .executeTakeFirst();
    if (!current) return null;
    const now = this.runtime.now();
    await this.runtime.database
      .connection()
      .query.updateTable(tables.policyDeliveries)
      .set({
        status: error ? 'failed' : 'delivered',
        attempts: toInt(current.attempts) + 1,
        lastError: error ?? null,
        lastAttemptAt: now,
        updatedAt: now,
      })
      .where('deliveryId', '=', str(current.deliveryId))
      .execute();
    return this.syncStatus(deploymentId).then((status) => status.delivery);
  }

  public async authorizedApps(
    personId: string,
  ): Promise<readonly AuthorizedAppView[]> {
    const person = await this.runtime.database
      .connection()
      .query.selectFrom(tables.persons)
      .selectAll()
      .where('personId', '=', personId)
      .executeTakeFirst();
    if (!person) {
      throw hubError(
        'NOT_FOUND',
        'IDENTITY_HUB_PERSON_NOT_FOUND',
        'The person was not found.',
      );
    }
    const memberships = await this.runtime.database
      .connection()
      .query.selectFrom(tables.memberships)
      .selectAll()
      .where('personId', '=', personId)
      .where('status', '=', 'active')
      .execute();
    const items: AuthorizedAppView[] = [];
    for (const membership of memberships) {
      const deployment = await this.deployments.get(
        str(membership.deploymentId),
      );
      const app = await this.apps.get(deployment.appId);
      if (deployment.status !== 'active' || app.status !== 'active') continue;
      items.push({
        appId: app.appId,
        deploymentId: deployment.deploymentId,
        displayName: app.displayName,
        publicOrigin: deployment.publicOrigin,
        membershipStatus: str(membership.status),
        personStatus: str(person.status),
      });
    }
    return items;
  }

  private async requireRole(appId: string, roleKey: string): Promise<RoleView> {
    const connection = this.runtime.database.connection();
    const row = await connection.query
      .selectFrom(tables.roles)
      .selectAll()
      .where('appId', '=', appId)
      .where('roleKey', '=', roleKey)
      .executeTakeFirst();
    if (!row) {
      throw hubError(
        'NOT_FOUND',
        'IDENTITY_HUB_ROLE_NOT_FOUND',
        `Role "${roleKey}" was not found.`,
      );
    }
    return this.loadRole(connection, str(row.roleId));
  }

  private async loadRole(
    connection:
      | {
          query: {
            selectFrom: (table: string) => {
              selectAll(): {
                where(
                  field: string,
                  op: string,
                  value: string,
                ): { execute(): Promise<Record<string, unknown>[]> };
              };
            };
          };
        }
      | Awaited<ReturnType<HubRuntime['database']['connection']>>,
    roleId: string,
  ): Promise<RoleView> {
    const db = connection as ReturnType<HubRuntime['database']['connection']>;
    const row = await db.query
      .selectFrom(tables.roles)
      .selectAll()
      .where('roleId', '=', roleId)
      .executeTakeFirst();
    if (!row) {
      throw hubError(
        'NOT_FOUND',
        'IDENTITY_HUB_ROLE_NOT_FOUND',
        'The role was not found.',
      );
    }
    const permissions = await db.query
      .selectFrom(tables.rolePermissions)
      .selectAll()
      .where('roleId', '=', roleId)
      .execute();
    return {
      roleId: str(row.roleId),
      appId: str(row.appId),
      roleKey: str(row.roleKey),
      displayName: str(row.displayName),
      status: (isRoleStatus(str(row.status))
        ? str(row.status)
        : 'disabled') as RoleStatus,
      revision: toInt(row.revision),
      permissions: permissions.map(toRolePermission),
      createdBy: strOrNull(row.createdBy),
      updatedBy: strOrNull(row.updatedBy),
      createdAt: iso(toDate(row.createdAt)),
      updatedAt: iso(toDate(row.updatedAt)),
    };
  }

  private async validatePermissions(
    appId: string,
    permissions: readonly RolePermissionInput[],
  ): Promise<readonly RolePermissionInput[]> {
    if (permissions.length === 0) {
      throw hubError(
        'INVALID_ARGUMENT',
        'IDENTITY_HUB_ROLE_PERMISSIONS_REQUIRED',
        'A role must declare at least one resource and action.',
      );
    }
    let catalog: ManifestView | null;
    try {
      catalog = await this.getManifest(appId);
    } catch (error) {
      if (
        error instanceof Error &&
        'reason' in error &&
        (error as { reason?: string }).reason ===
          'IDENTITY_HUB_MANIFEST_NOT_FOUND'
      ) {
        catalog = null;
      } else {
        throw error;
      }
    }
    const known = new Set<string>();
    for (const resource of catalog?.payload.permissions ?? []) {
      for (const action of resource.actions) {
        known.add(`${resource.resource}:${action.key}`);
      }
    }
    for (const permission of permissions) {
      if (!RESOURCE_KEY_PATTERN.test(permission.resourceKey)) {
        throw hubError(
          'INVALID_ARGUMENT',
          'IDENTITY_HUB_RESOURCE_KEY_INVALID',
          `Resource key "${permission.resourceKey}" is not a stable identifier.`,
        );
      }
      if (!RESOURCE_KEY_PATTERN.test(permission.actionKey)) {
        throw hubError(
          'INVALID_ARGUMENT',
          'IDENTITY_HUB_ACTION_KEY_INVALID',
          `Action key "${permission.actionKey}" is not a stable identifier.`,
        );
      }
      if (
        catalog &&
        !known.has(`${permission.resourceKey}:${permission.actionKey}`)
      ) {
        throw hubError(
          'FAILED_PRECONDITION',
          'IDENTITY_HUB_UNKNOWN_PERMISSION',
          `Resource "${permission.resourceKey}" action "${permission.actionKey}" is not in the registered manifest.`,
        );
      }
    }
    return permissions;
  }

  private async replacePermissions(
    connection: ReturnType<HubRuntime['database']['connection']>,
    roleId: string,
    permissions: readonly RolePermissionInput[],
    now: Date,
  ): Promise<void> {
    for (const permission of permissions) {
      await connection.query
        .insertInto(tables.rolePermissions)
        .values({
          bindingId: this.runtime.id(),
          roleId,
          resourceKey: permission.resourceKey,
          actionKey: permission.actionKey,
          dataScope: permission.dataScope ?? null,
          fieldScope: writeJson(permission.fieldScope ?? null),
          status: 'active',
          createdAt: now,
          updatedAt: now,
        })
        .execute();
    }
  }
}

function requireRoleKey(value: string): string {
  const roleKey = value.trim();
  if (!ROLE_KEY_PATTERN.test(roleKey)) {
    throw hubError(
      'INVALID_ARGUMENT',
      'IDENTITY_HUB_ROLE_KEY_INVALID',
      'A role key must be a stable lowercase identifier.',
    );
  }
  if (FORBIDDEN_ROLE_KEYS.has(roleKey)) {
    throw hubError(
      'FAILED_PRECONDITION',
      'IDENTITY_HUB_ROLE_ROOT_FORBIDDEN',
      'A Hub role cannot be named root or unrestricted.',
    );
  }
  return roleKey;
}

function requireName(value: string, field: string): string {
  const name = value.trim();
  if (!name) {
    throw hubError(
      'INVALID_ARGUMENT',
      'IDENTITY_HUB_FIELD_REQUIRED',
      `${field} is required.`,
    );
  }
  return name;
}

function normalizePermissions(
  permissions: readonly PermissionResourceInput[],
): PermissionResourceInput[] {
  if (permissions.length === 0) {
    throw hubError(
      'INVALID_ARGUMENT',
      'IDENTITY_HUB_MANIFEST_PERMISSIONS_REQUIRED',
      'A permission manifest must declare at least one resource.',
    );
  }
  return permissions.map((resource) => {
    if (!RESOURCE_KEY_PATTERN.test(resource.resource)) {
      throw hubError(
        'INVALID_ARGUMENT',
        'IDENTITY_HUB_RESOURCE_KEY_INVALID',
        `Resource key "${resource.resource}" is not a stable identifier.`,
      );
    }
    if (resource.actions.length === 0) {
      throw hubError(
        'INVALID_ARGUMENT',
        'IDENTITY_HUB_MANIFEST_ACTIONS_REQUIRED',
        `Resource "${resource.resource}" must declare at least one action.`,
      );
    }
    return {
      resource: resource.resource,
      name: requireName(resource.name, 'resource name'),
      actions: resource.actions.map((action) => ({
        key: action.key,
        name: requireName(action.name, 'action name'),
      })),
      scopes: resource.scopes ?? [],
    };
  });
}

function sha256(value: unknown): string {
  return createHash('sha256').update(stableJson(value)).digest('hex');
}

function stableJson(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => stableJson(item)).join(',')}]`;
  }
  const entries = Object.entries(value as Record<string, unknown>).sort(
    ([left], [right]) => left.localeCompare(right),
  );
  return `{${entries
    .map(([key, child]) => `${JSON.stringify(key)}:${stableJson(child)}`)
    .join(',')}}`;
}

function toManifest(row: Record<string, unknown>): ManifestView {
  return {
    manifestId: str(row.manifestId),
    appId: str(row.appId),
    packageName: str(row.packageName),
    appVersion: str(row.appVersion),
    manifestVersion: toInt(row.manifestVersion),
    digest: str(row.digest),
    payload: readJson<PermissionManifestInput>(row.payload, {
      appId: str(row.appId),
      packageName: str(row.packageName),
      appVersion: str(row.appVersion),
      manifestVersion: toInt(row.manifestVersion),
      permissions: [],
    }),
    status: str(row.status),
    createdBy: strOrNull(row.createdBy),
    createdAt: iso(toDate(row.createdAt)),
    updatedAt: iso(toDate(row.updatedAt)),
  };
}

function toRolePermission(row: Record<string, unknown>): RolePermissionView {
  return {
    bindingId: str(row.bindingId),
    resourceKey: str(row.resourceKey),
    actionKey: str(row.actionKey),
    dataScope: strOrNull(row.dataScope),
    fieldScope: readJson<string[] | null>(row.fieldScope, null),
    status: str(row.status),
  };
}

function toAssignment(row: Record<string, unknown>): AssignmentView {
  const subjectType = str(row.subjectType);
  const status = str(row.status);
  const source = str(row.source);
  return {
    assignmentId: str(row.assignmentId),
    appId: str(row.appId),
    roleKey: str(row.roleKey),
    subjectType: isAssignmentSubjectType(subjectType) ? subjectType : 'person',
    subjectId: str(row.subjectId),
    status: isAssignmentStatus(status) ? status : 'revoked',
    source: isAssignmentSource(source) ? source : 'iam',
    validFrom: isoOrNull(row.validFrom ? toDate(row.validFrom) : null),
    validTo: isoOrNull(row.validTo ? toDate(row.validTo) : null),
    revision: toInt(row.revision),
    reason: strOrNull(row.reason),
    createdBy: strOrNull(row.createdBy),
    updatedBy: strOrNull(row.updatedBy),
    createdAt: iso(toDate(row.createdAt)),
    updatedAt: iso(toDate(row.updatedAt)),
  };
}

function toPolicy(row: Record<string, unknown>): PolicyView {
  return {
    policyId: str(row.policyId),
    appId: str(row.appId),
    deploymentId: str(row.deploymentId),
    policyRevision: toInt(row.policyRevision),
    manifestVersion: toInt(row.manifestVersion),
    policyDigest: str(row.policyDigest),
    payload: readJson<PolicyPayload>(row.payload, {
      appId: str(row.appId),
      deploymentId: str(row.deploymentId),
      manifestVersion: toInt(row.manifestVersion),
      policyRevision: toInt(row.policyRevision),
      roles: [],
      assignments: [],
    }),
    publishedBy: strOrNull(row.publishedBy),
    reason: strOrNull(row.reason),
    publishedAt: iso(toDate(row.publishedAt)),
  };
}

function toDelivery(row: Record<string, unknown>): PolicyDeliveryView {
  return {
    deliveryId: str(row.deliveryId),
    policyId: str(row.policyId),
    deploymentId: str(row.deploymentId),
    status: str(row.status) as PolicyDeliveryStatus,
    attempts: toInt(row.attempts),
    lastError: strOrNull(row.lastError),
    acknowledgedRevision:
      row.acknowledgedRevision == null ? null : toInt(row.acknowledgedRevision),
    acknowledgedAt: row.acknowledgedAt ? iso(toDate(row.acknowledgedAt)) : null,
    lastAttemptAt: row.lastAttemptAt ? iso(toDate(row.lastAttemptAt)) : null,
    createdAt: iso(toDate(row.createdAt)),
    updatedAt: iso(toDate(row.updatedAt)),
  };
}
