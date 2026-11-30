/**
 * Reads `enterpriseDeploymentBindingPublishers`. Revoked rows (`revokedAt`
 * set) never grant access. Collection names are spelled here.
 */
import type { DatabaseConnection } from '@nocobase/db';

const PUBLISHERS = 'enterpriseDeploymentBindingPublishers';
const BINDINGS = 'enterpriseDeploymentBindings';

export type AssignmentRole = 'publisher' | 'observer';

export async function activeAssignmentRole(
  connection: DatabaseConnection,
  userId: string,
  bindingId: string,
): Promise<AssignmentRole | null> {
  const row = await connection.query
    .selectFrom(PUBLISHERS)
    .select(['role', 'revokedAt'])
    .where('userId', '=', userId)
    .where('bindingId', '=', bindingId)
    .executeTakeFirst();
  if (!row || row.revokedAt != null) return null;
  return asRole(row.role);
}

export async function activeBindingIds(
  connection: DatabaseConnection,
  userId: string,
): Promise<string[]> {
  const rows = await connection.query
    .selectFrom(PUBLISHERS)
    .select('bindingId')
    .where('userId', '=', userId)
    .where('revokedAt', 'is', null)
    .execute();
  return unique(rows.map((row) => cell(row.bindingId)));
}

export async function releaseAppIdsForRoles(
  connection: DatabaseConnection,
  userIds: readonly string[],
  roles: readonly AssignmentRole[],
  among?: readonly string[],
): Promise<string[]> {
  if (userIds.length === 0 || roles.length === 0) return [];
  if (among && among.length === 0) return [];
  let selected = connection.query
    .selectFrom(`${PUBLISHERS} as publishers`)
    .innerJoin(
      `${BINDINGS} as bindings`,
      'bindings.bindingId',
      'publishers.bindingId',
    )
    .select('bindings.releaseAppId as releaseAppId')
    .where('publishers.userId', 'in', [...userIds])
    .where('publishers.revokedAt', 'is', null)
    .where('publishers.role', 'in', [...roles])
    .where('bindings.releaseAppId', 'is not', null);
  if (among) {
    selected = selected.where('bindings.releaseAppId', 'in', [...among]);
  }
  const rows = await selected.execute();
  return unique(
    rows.map((row) => cell((row as { releaseAppId?: unknown }).releaseAppId)),
  );
}

function cell(value: unknown): string {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'bigint')
    return String(value);
  return '';
}

function asRole(value: unknown): AssignmentRole | null {
  if (value === 'publisher' || value === 'observer') return value;
  return null;
}

function unique(values: readonly string[]): string[] {
  return [...new Set(values.filter((value) => value.length > 0))];
}
