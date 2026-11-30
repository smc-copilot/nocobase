import type { DatabaseConnection, DatabaseManager } from '@nocobase/db';

/**
 * Reads a bounded batch of rows that are already due.
 *
 * The due predicate belongs in the query. A page of pending rows that is
 * filtered in memory lets future `nextAttemptAt` values fill the limit and
 * starve a due row that sorts later.
 *
 * PostgreSQL reads that page with `FOR UPDATE SKIP LOCKED`, so a scan skips
 * rows another worker already holds and does not wait on them. Other dialects
 * use the same predicate without a row lock; the query layer has no skip-locked
 * clause.
 */
export async function selectDueRows(
  database: DatabaseManager,
  spec: DueScan,
): Promise<Record<string, unknown>[]> {
  if (spec.limit < 1 || spec.statusValues.length === 0) return [];
  const connection = database.connection();
  if (connection.dialect === 'postgres') {
    const table = await physicalTable(connection, spec.table);
    return database.transaction((tx) => lockDueRows(tx, spec, table));
  }
  return queryDueRows(connection, spec);
}

export interface DueScan {
  /** Logical collection name. */
  readonly table: string;
  readonly statusColumn: string;
  readonly statusValues: readonly string[];
  /**
   * Nullable instants. A row is due when every one of them is null or at or
   * before `now`.
   */
  readonly dueColumns: readonly string[];
  /** Stable order. The first column is the fairness key; the rest break ties. */
  readonly orderBy: readonly string[];
  readonly limit: number;
  readonly now: Date;
  /** Logical columns to read. Omit to read every stored column. */
  readonly columns?: readonly string[];
}

async function queryDueRows(
  connection: DatabaseConnection,
  spec: DueScan,
): Promise<Record<string, unknown>[]> {
  let query = (
    spec.columns
      ? connection.query.selectFrom(spec.table).select([...spec.columns])
      : connection.query.selectFrom(spec.table).selectAll()
  ).where(spec.statusColumn, 'in', [...spec.statusValues]);
  for (const column of spec.dueColumns) {
    query = query.where((eb) =>
      eb.or([eb(column, 'is', null), eb(column, '<=', spec.now)]),
    );
  }
  for (const column of spec.orderBy) {
    query = query.orderBy(column, 'asc');
  }
  return query.limit(spec.limit).execute();
}

async function lockDueRows(
  connection: DatabaseConnection,
  spec: DueScan,
  table: PhysicalTable,
): Promise<Record<string, unknown>[]> {
  const knex = await connection.client<KnexClient>();
  const selected = spec.columns ?? [...table.columns.keys()];
  let query = knex(table.tableName);
  if (table.schema) query = query.withSchema(table.schema);
  query = query
    .select(
      selected.map((logical) =>
        knex.raw('?? as ??', [columnOf(table, logical), logical]),
      ),
    )
    .whereIn(columnOf(table, spec.statusColumn), [...spec.statusValues]);
  for (const logical of spec.dueColumns) {
    const column = columnOf(table, logical);
    query = query.where((builder) => {
      builder.whereNull(column).orWhere(column, '<=', spec.now);
    });
  }
  for (const logical of spec.orderBy) {
    query = query.orderBy(columnOf(table, logical), 'asc');
  }
  const rows = await query.limit(spec.limit).forUpdate().skipLocked();
  return logicalRows(asRows(rows), table.columns);
}

interface PhysicalTable {
  readonly schema: string;
  readonly tableName: string;
  readonly columns: ReadonlyMap<string, string>;
}

async function physicalTable(
  connection: DatabaseConnection,
  logicalName: string,
): Promise<PhysicalTable> {
  const physical = await connection.collections.getPhysical(logicalName);
  const definition = await connection.collections.get(logicalName);
  if (!physical || !definition) {
    throw new Error(
      `Collection ${logicalName} is not available for a due scan.`,
    );
  }
  const physicalNames = new Set(
    physical.columns.map((column) => column.columnName),
  );
  const columns = new Map<string, string>();
  for (const field of definition.fields ?? []) {
    const match = physicalColumn(physicalNames, field.name);
    if (match) columns.set(field.name, match);
  }
  return {
    schema: physical.schema,
    tableName: physical.tableName,
    columns,
  };
}

function physicalColumn(
  physicalNames: ReadonlySet<string>,
  logical: string | undefined,
): string | undefined {
  if (!logical) return undefined;
  if (physicalNames.has(logical)) return logical;
  const underscored = snakeCase(logical);
  if (physicalNames.has(underscored)) return underscored;
  return undefined;
}

function columnOf(table: PhysicalTable, logical: string): string {
  const column = table.columns.get(logical);
  if (!column) {
    throw new Error(
      `Column ${logical} is not on collection ${table.tableName}.`,
    );
  }
  return column;
}

function logicalRows(
  rows: readonly Record<string, unknown>[],
  columns: ReadonlyMap<string, string>,
): Record<string, unknown>[] {
  const physicalToLogical = new Map<string, string>();
  for (const [logical, physical] of columns) {
    physicalToLogical.set(physical, logical);
    physicalToLogical.set(physical.toLowerCase(), logical);
  }
  return rows.map((row) => {
    const mapped: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(row)) {
      mapped[physicalToLogical.get(key) ?? key] = value;
    }
    return mapped;
  });
}

function asRows(value: unknown): Record<string, unknown>[] {
  if (Array.isArray(value)) return value as Record<string, unknown>[];
  if (
    value &&
    typeof value === 'object' &&
    'rows' in value &&
    Array.isArray(value.rows)
  ) {
    return value.rows as Record<string, unknown>[];
  }
  return [];
}

/** Matches the default underscored naming so a physical column can be found. */
function snakeCase(value: string): string {
  return value
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/[-\s]+/g, '_')
    .toLowerCase();
}

interface LockPredicate {
  whereNull(column: string): LockPredicate;
  orWhere(column: string, operator: '<=', value: Date): LockPredicate;
}

interface LockQuery extends PromiseLike<unknown> {
  withSchema(schema: string): LockQuery;
  select(columns: readonly unknown[]): LockQuery;
  whereIn(column: string, values: readonly string[]): LockQuery;
  where(callback: (builder: LockPredicate) => void): LockQuery;
  orderBy(column: string, direction: 'asc' | 'desc'): LockQuery;
  limit(count: number): LockQuery;
  forUpdate(): LockQuery;
  skipLocked(): LockQuery;
}

interface KnexClient {
  (table: string): LockQuery;
  raw(sql: string, bindings: readonly unknown[]): unknown;
}
