import type { DatabaseConnection } from '@nocobase/db';

import type {
  ActorContext,
  DepartmentKind,
  OrganizationStatus,
  Page,
  PageQuery,
} from '../model.js';
import { isOrganizationStatus, pageWindow } from '../model.js';
import { hubError } from '../errors.js';
import { blankToNull, iso, str, toDate } from '../rows.js';
import {
  initialOrganizationStatus,
  nextOrganizationStatus,
} from '../status-machine.js';
import type { HubRuntime } from '../runtime.js';
import { tables } from '../tables.js';
import type { IdentityAuditLog } from './audit.js';

export interface OrganizationInput {
  readonly displayName: string;
  readonly code?: string | null;
  readonly parentId?: string | null;
  readonly status?: OrganizationStatus;
}

export interface OrganizationView {
  readonly organizationId: string;
  readonly displayName: string;
  readonly code: string | null;
  readonly parentId: string | null;
  readonly status: OrganizationStatus;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface DepartmentInput {
  readonly organizationId: string;
  readonly displayName: string;
  readonly code?: string | null;
  readonly ownerPersonId?: string | null;
  readonly parentId?: string | null;
  readonly status?: OrganizationStatus;
}

export interface DepartmentView {
  readonly departmentId: string;
  readonly organizationId: string;
  readonly displayName: string;
  readonly code: string | null;
  readonly ownerPersonId: string | null;
  readonly parentId: string | null;
  readonly status: OrganizationStatus;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface PersonDepartmentView {
  readonly id: string;
  readonly personId: string;
  readonly departmentId: string;
  readonly kind: DepartmentKind;
}

/**
 * Disabling an organization or department does not clear `person.organizationId`
 * or `person.departmentId`. Those references stay so history remains readable.
 * Creating or moving a person onto an inactive organization or department is rejected.
 */
export const INACTIVE_ORGANIZATION_ASSIGNMENT_POLICY =
  'leave-organization-id' as const;

export const INACTIVE_DEPARTMENT_ASSIGNMENT_POLICY =
  'leave-department-id' as const;

export interface PersonAssignmentInput {
  readonly organizationId: string | null;
  readonly departmentId: string | null;
  readonly previousOrganizationId?: string | null;
  readonly previousDepartmentId?: string | null;
}

export class OrganizationService {
  public constructor(
    private readonly runtime: HubRuntime,
    private readonly audit: IdentityAuditLog,
  ) {}

  public async createOrganization(
    input: OrganizationInput,
    actor?: ActorContext,
  ): Promise<OrganizationView> {
    const parentId = blankToNull(input.parentId);
    await this.assertOrganizationParent(null, parentId);
    const status = initialOrganizationStatus(input.status);
    const code = this.boundedCode(input.code);
    return this.runtime.transaction(async (connection) => {
      const now = this.runtime.now();
      const organizationId = this.runtime.id();
      await connection.query
        .insertInto(tables.organizations)
        .values({
          organizationId,
          displayName: input.displayName.trim(),
          code,
          parentId,
          status,
          createdAt: now,
          updatedAt: now,
        })
        .execute();
      await this.audit.append(
        {
          action: 'organization.created',
          actorId: actor?.actorId,
          requestId: actor?.requestId,
          entityType: 'organization',
          entityId: organizationId,
          details: {
            displayName: input.displayName.trim(),
            status,
            ...(status !== 'active'
              ? {
                  personAssignmentPolicy:
                    INACTIVE_ORGANIZATION_ASSIGNMENT_POLICY,
                }
              : {}),
          },
        },
        connection,
      );
      return this.getOrganization(organizationId, connection);
    });
  }

  public async updateOrganization(
    organizationId: string,
    input: Partial<OrganizationInput>,
    actor?: ActorContext,
  ): Promise<OrganizationView> {
    const current = await this.getOrganization(organizationId);
    const parentId =
      input.parentId === undefined
        ? current.parentId
        : blankToNull(input.parentId);
    await this.assertOrganizationParent(organizationId, parentId);
    const status =
      input.status === undefined
        ? current.status
        : nextOrganizationStatus(current.status, input.status);
    const code =
      input.code === undefined ? current.code : this.boundedCode(input.code);
    return this.runtime.transaction(async (connection) => {
      await connection.query
        .updateTable(tables.organizations)
        .set({
          displayName: input.displayName?.trim() || current.displayName,
          code,
          parentId,
          status,
          updatedAt: this.runtime.now(),
        })
        .where('organizationId', '=', organizationId)
        .execute();
      await this.audit.append(
        {
          action: 'organization.updated',
          actorId: actor?.actorId,
          requestId: actor?.requestId,
          entityType: 'organization',
          entityId: organizationId,
          details: {
            displayName: input.displayName ?? current.displayName,
            status,
            previousStatus: current.status,
            ...(status !== 'active'
              ? {
                  personAssignmentPolicy:
                    INACTIVE_ORGANIZATION_ASSIGNMENT_POLICY,
                }
              : {}),
          },
        },
        connection,
      );
      return this.getOrganization(organizationId, connection);
    });
  }

  public async listOrganizations(
    query: PageQuery = {},
  ): Promise<Page<OrganizationView>> {
    return listPage(
      this.runtime,
      tables.organizations,
      query,
      (row: Record<string, unknown>) => toOrganization(row),
    );
  }

  public async getOrganization(
    organizationId: string,
    connection: DatabaseConnection = this.runtime.database.connection(),
  ): Promise<OrganizationView> {
    const row = await connection.query
      .selectFrom(tables.organizations)
      .selectAll()
      .where('organizationId', '=', organizationId)
      .executeTakeFirst();
    if (!row) {
      throw hubError(
        'NOT_FOUND',
        'IDENTITY_HUB_ORGANIZATION_NOT_FOUND',
        'The organization was not found.',
      );
    }
    return toOrganization(row);
  }

  public archiveOrganization(
    organizationId: string,
    actor?: ActorContext,
  ): Promise<OrganizationView> {
    return this.updateOrganization(
      organizationId,
      { status: 'archived' },
      actor,
    );
  }

  public async createDepartment(
    input: DepartmentInput,
    actor?: ActorContext,
  ): Promise<DepartmentView> {
    await this.getOrganization(input.organizationId);
    const parentId = blankToNull(input.parentId);
    await this.assertDepartmentParent(null, input.organizationId, parentId);
    const status = initialOrganizationStatus(input.status);
    const code = this.boundedCode(input.code);
    const ownerPersonId = blankToNull(input.ownerPersonId);
    await this.assertOwner(ownerPersonId);
    return this.runtime.transaction(async (connection) => {
      const now = this.runtime.now();
      const departmentId = this.runtime.id();
      await connection.query
        .insertInto(tables.departments)
        .values({
          departmentId,
          organizationId: input.organizationId,
          displayName: input.displayName.trim(),
          code,
          ownerPersonId,
          parentId,
          status,
          createdAt: now,
          updatedAt: now,
        })
        .execute();
      await this.audit.append(
        {
          action: 'department.created',
          actorId: actor?.actorId,
          requestId: actor?.requestId,
          entityType: 'department',
          entityId: departmentId,
          details: {
            organizationId: input.organizationId,
            status,
            ...(status !== 'active'
              ? {
                  personAssignmentPolicy: INACTIVE_DEPARTMENT_ASSIGNMENT_POLICY,
                }
              : {}),
          },
        },
        connection,
      );
      return this.getDepartment(departmentId, connection);
    });
  }

  public async updateDepartment(
    departmentId: string,
    input: Partial<DepartmentInput>,
    actor?: ActorContext,
  ): Promise<DepartmentView> {
    const current = await this.getDepartment(departmentId);
    const organizationId = input.organizationId ?? current.organizationId;
    if (input.organizationId) await this.getOrganization(input.organizationId);
    const parentId =
      input.parentId === undefined
        ? current.parentId
        : blankToNull(input.parentId);
    await this.assertDepartmentParent(departmentId, organizationId, parentId);
    const status =
      input.status === undefined
        ? current.status
        : nextOrganizationStatus(current.status, input.status);
    const code =
      input.code === undefined ? current.code : this.boundedCode(input.code);
    const ownerPersonId =
      input.ownerPersonId === undefined
        ? current.ownerPersonId
        : blankToNull(input.ownerPersonId);
    await this.assertOwner(ownerPersonId);
    return this.runtime.transaction(async (connection) => {
      await connection.query
        .updateTable(tables.departments)
        .set({
          organizationId,
          displayName: input.displayName?.trim() || current.displayName,
          code,
          ownerPersonId,
          parentId,
          status,
          updatedAt: this.runtime.now(),
        })
        .where('departmentId', '=', departmentId)
        .execute();
      await this.audit.append(
        {
          action: 'department.updated',
          actorId: actor?.actorId,
          requestId: actor?.requestId,
          entityType: 'department',
          entityId: departmentId,
          details: {
            organizationId,
            status,
            previousStatus: current.status,
            ...(status !== 'active'
              ? {
                  personAssignmentPolicy: INACTIVE_DEPARTMENT_ASSIGNMENT_POLICY,
                }
              : {}),
          },
        },
        connection,
      );
      return this.getDepartment(departmentId, connection);
    });
  }

  public async listDepartments(
    query: PageQuery & { readonly organizationId?: string } = {},
  ): Promise<Page<DepartmentView>> {
    const window = pageWindow(query);
    const connection = this.runtime.database.connection();
    let listed = connection.query.selectFrom(tables.departments).selectAll();
    let counted = connection.query
      .selectFrom(tables.departments)
      .select(({ fn }) => [fn.countAll().as('total')]);
    if (query.organizationId) {
      listed = listed.where('organizationId', '=', query.organizationId);
      counted = counted.where('organizationId', '=', query.organizationId);
    }
    const [rows, countRow] = await Promise.all([
      listed
        .orderBy('displayName', 'asc')
        .limit(window.pageSize)
        .offset(window.offset)
        .execute(),
      counted.executeTakeFirst(),
    ]);
    return {
      items: rows.map((row) => toDepartment(row as Record<string, unknown>)),
      total: Number((countRow as { total?: unknown } | undefined)?.total ?? 0),
      page: window.page,
      pageSize: window.pageSize,
    };
  }

  public async getDepartment(
    departmentId: string,
    connection: DatabaseConnection = this.runtime.database.connection(),
  ): Promise<DepartmentView> {
    const row = await connection.query
      .selectFrom(tables.departments)
      .selectAll()
      .where('departmentId', '=', departmentId)
      .executeTakeFirst();
    if (!row) {
      throw hubError(
        'NOT_FOUND',
        'IDENTITY_HUB_DEPARTMENT_NOT_FOUND',
        'The department was not found.',
      );
    }
    return toDepartment(row);
  }

  public archiveDepartment(
    departmentId: string,
    actor?: ActorContext,
  ): Promise<DepartmentView> {
    return this.updateDepartment(departmentId, { status: 'archived' }, actor);
  }

  /**
   * Keeps `persons.departmentId` as the primary department and mirrors it,
   * plus any concurrent departments, in `identityHubPersonDepartments`.
   * Passing `concurrentDepartmentIds` replaces the concurrent set. Omitting
   * it leaves existing concurrent rows in place.
   */
  public async syncPersonDepartments(
    connection: DatabaseConnection,
    input: {
      readonly personId: string;
      readonly organizationId: string | null;
      readonly primaryDepartmentId: string | null;
      readonly concurrentDepartmentIds?: readonly string[] | null;
    },
  ): Promise<void> {
    const existing = await connection.query
      .selectFrom(tables.personDepartments)
      .selectAll()
      .where('personId', '=', input.personId)
      .execute();
    const rows = existing.map((row) => row as Record<string, unknown>);
    const desired = new Map<string, DepartmentKind>();
    if (input.primaryDepartmentId) {
      desired.set(input.primaryDepartmentId, 'primary');
    }
    if (input.concurrentDepartmentIds) {
      for (const value of input.concurrentDepartmentIds) {
        const departmentId = value.trim();
        if (!departmentId || departmentId === input.primaryDepartmentId) {
          continue;
        }
        if (!desired.has(departmentId)) desired.set(departmentId, 'concurrent');
      }
    } else {
      for (const row of rows) {
        const departmentId = str(row.departmentId);
        if (str(row.kind) !== 'concurrent') continue;
        if (departmentId === input.primaryDepartmentId) continue;
        desired.set(departmentId, 'concurrent');
      }
    }
    const known = new Set(rows.map((row) => str(row.departmentId)));
    for (const departmentId of desired.keys()) {
      if (known.has(departmentId)) continue;
      await this.assertDepartmentForPerson(departmentId, input.organizationId);
    }
    const now = this.runtime.now();
    for (const row of rows) {
      const departmentId = str(row.departmentId);
      const kind = desired.get(departmentId);
      if (!kind) {
        await connection.query
          .deleteFrom(tables.personDepartments)
          .where('id', '=', str(row.id))
          .execute();
        continue;
      }
      if (str(row.kind) !== kind) {
        await connection.query
          .updateTable(tables.personDepartments)
          .set({ kind, updatedAt: now })
          .where('id', '=', str(row.id))
          .execute();
      }
    }
    for (const [departmentId, kind] of desired) {
      if (known.has(departmentId)) continue;
      await connection.query
        .insertInto(tables.personDepartments)
        .values({
          id: this.runtime.id(),
          personId: input.personId,
          departmentId,
          kind,
          createdAt: now,
          updatedAt: now,
        })
        .execute();
    }
  }

  public async listPersonDepartments(
    personId: string,
  ): Promise<readonly PersonDepartmentView[]> {
    const rows = await this.runtime.database
      .connection()
      .query.selectFrom(tables.personDepartments)
      .selectAll()
      .where('personId', '=', personId)
      .execute();
    return rows.map((row) => {
      const record = row as Record<string, unknown>;
      const kind = str(record.kind);
      return {
        id: str(record.id),
        personId: str(record.personId),
        departmentId: str(record.departmentId),
        kind: kind === 'concurrent' ? 'concurrent' : 'primary',
      };
    });
  }

  /**
   * Rejects a new person assignment to an inactive organization or department.
   * An unchanged reference is allowed, including after the record was disabled.
   */
  public async assertAssignment(input: PersonAssignmentInput): Promise<void> {
    const previousOrganizationId = input.previousOrganizationId ?? null;
    const previousDepartmentId = input.previousDepartmentId ?? null;
    const organizationChanged = input.organizationId !== previousOrganizationId;
    const departmentChanged = input.departmentId !== previousDepartmentId;
    if (!organizationChanged && !departmentChanged) return;
    if (
      input.organizationId &&
      (organizationChanged || (departmentChanged && input.departmentId))
    ) {
      const organization = await this.getOrganization(input.organizationId);
      if (organization.status !== 'active') {
        throw hubError(
          'FAILED_PRECONDITION',
          'IDENTITY_HUB_ORGANIZATION_INACTIVE',
          'A person cannot be assigned to an inactive organization.',
        );
      }
    }
    if (input.departmentId && (departmentChanged || organizationChanged)) {
      const department = await this.getDepartment(input.departmentId);
      if (departmentChanged && department.status !== 'active') {
        throw hubError(
          'FAILED_PRECONDITION',
          'IDENTITY_HUB_DEPARTMENT_INACTIVE',
          'A person cannot be assigned to an inactive department.',
        );
      }
      if (department.organizationId !== input.organizationId) {
        throw hubError(
          'INVALID_ARGUMENT',
          'IDENTITY_HUB_DEPARTMENT_ORGANIZATION_MISMATCH',
          'The department does not belong to the person organization.',
        );
      }
    }
  }

  private boundedCode(value: string | null | undefined): string | null {
    const code = blankToNull(value);
    if (code && code.length > 64) {
      throw hubError(
        'INVALID_ARGUMENT',
        'IDENTITY_HUB_CODE_TOO_LONG',
        'A code must be at most 64 characters.',
      );
    }
    return code;
  }

  private async assertOwner(ownerPersonId: string | null): Promise<void> {
    if (!ownerPersonId) return;
    const row = await this.runtime.database
      .connection()
      .query.selectFrom(tables.persons)
      .select(['personId'])
      .where('personId', '=', ownerPersonId)
      .executeTakeFirst();
    if (!row) {
      throw hubError(
        'INVALID_ARGUMENT',
        'IDENTITY_HUB_OWNER_NOT_FOUND',
        'The department owner was not found.',
      );
    }
  }

  private async assertDepartmentForPerson(
    departmentId: string,
    organizationId: string | null,
  ): Promise<void> {
    const department = await this.getDepartment(departmentId);
    if (department.organizationId !== organizationId) {
      throw hubError(
        'INVALID_ARGUMENT',
        'IDENTITY_HUB_DEPARTMENT_ORGANIZATION_MISMATCH',
        'The department does not belong to the person organization.',
      );
    }
    if (department.status !== 'active') {
      throw hubError(
        'FAILED_PRECONDITION',
        'IDENTITY_HUB_DEPARTMENT_INACTIVE',
        'A person cannot be assigned to an inactive department.',
      );
    }
  }

  private async assertOrganizationParent(
    organizationId: string | null,
    parentId: string | null,
  ): Promise<void> {
    if (!parentId) return;
    if (organizationId && parentId === organizationId) {
      throw hubError(
        'INVALID_ARGUMENT',
        'IDENTITY_HUB_ORGANIZATION_CYCLE',
        'An organization cannot be its own ancestor.',
      );
    }
    const seen = new Set<string>();
    if (organizationId) seen.add(organizationId);
    let cursor: string | null = parentId;
    while (cursor) {
      if (seen.has(cursor)) {
        throw hubError(
          'INVALID_ARGUMENT',
          'IDENTITY_HUB_ORGANIZATION_CYCLE',
          'An organization cannot be its own ancestor.',
        );
      }
      seen.add(cursor);
      const parent = await this.getOrganization(cursor);
      cursor = parent.parentId;
    }
  }

  private async assertDepartmentParent(
    departmentId: string | null,
    organizationId: string,
    parentId: string | null,
  ): Promise<void> {
    if (!parentId) return;
    if (departmentId && parentId === departmentId) {
      throw hubError(
        'INVALID_ARGUMENT',
        'IDENTITY_HUB_DEPARTMENT_CYCLE',
        'A department cannot be its own ancestor.',
      );
    }
    const seen = new Set<string>();
    if (departmentId) seen.add(departmentId);
    let cursor: string | null = parentId;
    while (cursor) {
      if (seen.has(cursor)) {
        throw hubError(
          'INVALID_ARGUMENT',
          'IDENTITY_HUB_DEPARTMENT_CYCLE',
          'A department cannot be its own ancestor.',
        );
      }
      seen.add(cursor);
      const parent = await this.getDepartment(cursor);
      if (parent.organizationId !== organizationId) {
        throw hubError(
          'INVALID_ARGUMENT',
          'IDENTITY_HUB_DEPARTMENT_PARENT_ORGANIZATION',
          'A department parent must belong to the same organization.',
        );
      }
      cursor = parent.parentId;
    }
  }
}

async function listPage<T>(
  runtime: HubRuntime,
  table: string,
  query: PageQuery,
  map: (row: Record<string, unknown>) => T,
): Promise<Page<T>> {
  const window = pageWindow(query);
  const connection = runtime.database.connection();
  const [rows, countRow] = await Promise.all([
    connection.query
      .selectFrom(table)
      .selectAll()
      .orderBy('displayName', 'asc')
      .limit(window.pageSize)
      .offset(window.offset)
      .execute(),
    connection.query
      .selectFrom(table)
      .select(({ fn }) => [fn.countAll().as('total')])
      .executeTakeFirst(),
  ]);
  return {
    items: rows.map((row) => map(row as Record<string, unknown>)),
    total: Number((countRow as { total?: unknown } | undefined)?.total ?? 0),
    page: window.page,
    pageSize: window.pageSize,
  };
}

function toOrganization(row: Record<string, unknown>): OrganizationView {
  const status = str(row.status);
  return {
    organizationId: str(row.organizationId),
    displayName: str(row.displayName),
    code: row.code == null ? null : str(row.code) || null,
    parentId: row.parentId == null ? null : str(row.parentId),
    status: isOrganizationStatus(status) ? status : 'active',
    createdAt: iso(toDate(row.createdAt)),
    updatedAt: iso(toDate(row.updatedAt)),
  };
}

function toDepartment(row: Record<string, unknown>): DepartmentView {
  const status = str(row.status);
  return {
    departmentId: str(row.departmentId),
    organizationId: str(row.organizationId),
    displayName: str(row.displayName),
    code: row.code == null ? null : str(row.code) || null,
    ownerPersonId:
      row.ownerPersonId == null ? null : str(row.ownerPersonId) || null,
    parentId: row.parentId == null ? null : str(row.parentId),
    status: isOrganizationStatus(status) ? status : 'active',
    createdAt: iso(toDate(row.createdAt)),
    updatedAt: iso(toDate(row.updatedAt)),
  };
}
