import { randomUUID } from 'node:crypto';

import { and, asc, eq, getTableName, gt, isNull, lte, or, sql, type SQL, type SQLWrapper } from 'drizzle-orm';
import { timestamp, uuid } from 'drizzle-orm/pg-core';
import type { PgColumn, PgTable, PgTableWithColumns, TableConfig } from 'drizzle-orm/pg-core';

import type { Db } from './pool.js';
import type { TenantScopedDb } from './rls.js';

/**
 * Standard columns for every bitemporal table.
 *
 * Physical PK: version_id - unique row identifier per recorded version.
 * Logical ID:  id          - stable entity identifier shared by all versions.
 *
 * See docs/architecture/data-model.md sectionBitemporal Pattern.
 */
export const bitemporalColumns = {
  versionId:     uuid('version_id').primaryKey().defaultRandom(),
  id:            uuid('id').notNull(),
  validFrom:     timestamp('valid_from',    { withTimezone: true }).notNull(),
  validTo:       timestamp('valid_to',      { withTimezone: true }),
  recordedAt:    timestamp('recorded_at',   { withTimezone: true }).notNull().defaultNow(),
  recordedUntil: timestamp('recorded_until',{ withTimezone: true }),
};

/**
 * The extension and shared trigger function every split-enabled table needs
 * (also created by migration 0042; both statements are idempotent).
 */
export const BITEMPORAL_PREREQUISITES_SQL = `
    CREATE EXTENSION IF NOT EXISTS btree_gist;

    CREATE OR REPLACE FUNCTION srs_bitemporal_no_update() RETURNS trigger
    LANGUAGE plpgsql AS $fn$
    BEGIN
      IF current_setting('srs.retention_disposal', true) = 'on' THEN
        RETURN NEW;
      END IF;
      IF OLD.recorded_until IS NULL
         AND NEW.recorded_until IS NOT NULL
         AND (to_jsonb(NEW) - 'recorded_until') = (to_jsonb(OLD) - 'recorded_until') THEN
        RETURN NEW;
      END IF;
      RAISE EXCEPTION '% is bitemporal: a version may only be closed in transaction time (set recorded_until); record a change as a new version (ADR-037)', TG_TABLE_NAME
        USING ERRCODE = 'check_violation';
    END;
    $fn$;
`;

/**
 * SQL constraints for every bitemporal table - applied in migrations, not by
 * Drizzle column definitions, because they involve partial/expression indexes.
 * Also used in Testcontainers test setup for ephemeral tables.
 *
 * ADR-037: the current versions of one logical id may be several rows with
 * non-overlapping valid periods (an exclusion constraint, which needs the
 * btree_gist extension), and an UPDATE may only close a version in
 * transaction time (the srs_bitemporal_no_update() trigger, created by
 * migration 0042).
 */
export function bitemporalConstraintsSql(tableName: string): string {
  return `
    ${BITEMPORAL_PREREQUISITES_SQL}

    ALTER TABLE "${tableName}"
      ADD CONSTRAINT "${tableName}_temporal_check_valid"
        CHECK (valid_to IS NULL OR valid_to > valid_from),
      ADD CONSTRAINT "${tableName}_temporal_check_recorded"
        CHECK (recorded_until IS NULL OR recorded_until > recorded_at);

    CREATE UNIQUE INDEX IF NOT EXISTS "${tableName}_unique_logical_transaction"
      ON "${tableName}" (tenant_id, id, recorded_at, valid_from);

    ALTER TABLE "${tableName}"
      ADD CONSTRAINT "${tableName}_current_no_overlap"
      EXCLUDE USING gist (tenant_id WITH =, id WITH =, tstzrange(valid_from, valid_to, '[)') WITH &&)
      WHERE (recorded_until IS NULL);

    CREATE TRIGGER "${tableName}_bitemporal_no_update"
      BEFORE UPDATE ON "${tableName}"
      FOR EACH ROW EXECUTE FUNCTION srs_bitemporal_no_update();
  `;
}

// Minimal structural interface for a bitemporal Drizzle table's column objects.
type BitemporalTable = {
  id:            SQLWrapper;
  tenantId:      SQLWrapper;
  validFrom:     SQLWrapper;
  validTo:       SQLWrapper;
  recordedAt:    SQLWrapper;
  recordedUntil: SQLWrapper;
};

/**
 * WHERE clause returning the current state of a logical entity.
 *
 * "Current" means:
 *   - transaction-time current: recorded_until IS NULL
 *   - valid-time current:       valid_from <= now AND (valid_to IS NULL OR valid_to > now)
 *
 * Use pointInTimeWhere() for historical reads.
 */
export function currentVersionWhere(table: BitemporalTable, logicalId: string, tenantId: string): SQL | undefined {
  const now = new Date();
  return and(
    sql`${table.id} = ${logicalId}`,
    sql`${table.tenantId} = ${tenantId}`,
    isNull(table.recordedUntil),
    lte(table.validFrom, now),
    or(
      isNull(table.validTo),
      gt(table.validTo, now),
    ),
  );
}

/**
 * WHERE clause for a point-in-time read on both axes.
 *
 * validAt    - the valid-time query point (default: now)
 * recordedAt - the transaction-time query point (default: now)
 */
export function pointInTimeWhere(
  table: BitemporalTable,
  options: {
    logicalId?:  string;
    tenantId?:   string;
    validAt?:    Date;
    recordedAt?: Date;
  },
): SQL | undefined {
  const vt = options.validAt   ?? new Date();
  const tt = options.recordedAt ?? new Date();

  return and(
    options.logicalId ? sql`${table.id} = ${options.logicalId}` : undefined,
    options.tenantId  ? sql`${table.tenantId} = ${options.tenantId}` : undefined,
    lte(table.validFrom, vt),
    or(isNull(table.validTo), gt(table.validTo, vt)),
    lte(table.recordedAt, tt),
    or(isNull(table.recordedUntil), gt(table.recordedUntil, tt)),
  );
}

/**
 * @deprecated Use bitemporalChange() (ADR-037): this rewrites valid_to on the
 * retired row, and so the past belief, and allows only one current version.
 *
 * Perform a bitemporal update:
 * 1. Close the current transaction-time row (set recorded_until = now).
 * 2. Insert a new version with the same logical id and patched field values.
 *
 * Runs inside a single transaction. Throws if no transaction-current row
 * exists for the given logical id and tenant.
 *
 * validFrom / validTo optionally override the valid-time window.
 * If not supplied, the values from the closed row are carried forward.
 */
export async function bitemporalUpdate<
  TTable extends PgTableWithColumns<TableConfig>,
>(
  db:        Db,
  table:     TTable,
  logicalId: string,
  tenantId:  string,
  patch:     Partial<Record<string, unknown>>,
  validFrom?: Date,
  validTo?:   Date | null,
): Promise<void> {
  await db.transaction(async (tx) => {
    const tableName = getTableName(table);

    // 1. Close the current version using the database clock (NOW()) to avoid
    //    microsecond-precision mismatches between JS Date and PostgreSQL timestamps.
    //    RETURNING recorded_until gives us the exact timestamp to use as recorded_at
    //    on the new version, guaranteeing recorded_until > recorded_at is satisfied.
    const closeResult = await tx.execute(
      sql`UPDATE ${table}
          SET recorded_until = NOW()
          WHERE id = ${logicalId}
            AND tenant_id = ${tenantId}
            AND recorded_until IS NULL
          RETURNING *`,
    ) as Array<Record<string, unknown>>;

    if (closeResult.length === 0) {
      throw new Error(
        `bitemporalUpdate: no transaction-current version found for id=${logicalId} tenant=${tenantId} in table ${tableName}`,
      );
    }

    const closed = closeResult[0] as Record<string, unknown>;

    // Use the database-generated recorded_until as recorded_at for the new row.
    // This guarantees the new row's recorded_at is strictly after the closed row's
    // recorded_at, so all temporal constraints are satisfied.
    const newRecordedAt = closed['recorded_until'];

    // 2. Compose the new version row
    const newRow: Record<string, unknown> = {
      ...closed,
      ...patch,
      version_id:     randomUUID(),
      recorded_at:    newRecordedAt,
      recorded_until: null,
      valid_from:     validFrom ?? closed['valid_from'],
      valid_to:       validTo !== undefined ? validTo : closed['valid_to'],
    };

    // 3. Insert with parameterised values. Column names come from the row
    // returned by PostgreSQL plus caller patch keys, so callers must use
    // physical snake_case column names when patching.
    const cols = Object.keys(newRow).map((k) => `"${k}"`).join(', ');
    const vals = Object.values(newRow).map((value) => sql`${value}`);

    await tx.execute(
      sql`INSERT INTO ${table} ${sql.raw(`(${cols})`)} VALUES (${sql.join(vals, sql`, `)})`,
    );
  });
}

// ── ADR-037: sequenced changes, as-at and pending reads ──────────────────────

/** A Drizzle bitemporal table with the standard columns. */
export type SplitTable = PgTable & {
  versionId:     PgColumn;
  id:            PgColumn;
  tenantId:      PgColumn;
  validFrom:     PgColumn;
  validTo:       PgColumn;
  recordedAt:    PgColumn;
  recordedUntil: PgColumn;
};

type VersionRow = Record<string, unknown> & {
  versionId: string; id: string; tenantId: string;
  validFrom: Date; validTo: Date | null; recordedAt: Date; recordedUntil: Date | null;
};

/**
 * Current versions (transaction-current) valid at `validAt` (default now):
 * "what is true at that date, as currently recorded" (ADR-037 item 2).
 */
export function asAtWhere(table: BitemporalTable, validAt: Date = new Date()): SQL {
  return and(
    isNull(table.recordedUntil),
    lte(table.validFrom, validAt),
    or(isNull(table.validTo), gt(table.validTo, validAt)),
  )!;
}

/** Current versions that start after `after` (default now): recorded changes not yet in effect. */
export function pendingWhere(table: BitemporalTable, after: Date = new Date()): SQL {
  return and(isNull(table.recordedUntil), gt(table.validFrom, after))!;
}

/**
 * The same as-at condition for raw SQL over an aliased table, e.g.
 * sql`... FROM enrolment e WHERE ${asAtSql('e')}`.
 */
export function asAtSql(alias: string, validAt?: Date): SQL {
  const a = sql.identifier(alias);
  const at = validAt ? sql`${validAt.toISOString()}::timestamptz` : sql`now()`;
  return sql`(${a}.recorded_until IS NULL AND ${a}.valid_from <= ${at} AND (${a}.valid_to IS NULL OR ${a}.valid_to > ${at}))`;
}

/** A status-like field changed underneath a later recorded change to it (ADR-037 item 3). */
export class LaterChangePendingError extends Error {
  readonly code = 'later-change-pending';
  constructor(readonly field: string, readonly pendingFrom: Date) {
    super(`A later change to ${field} is already recorded from ${pendingFrom.toISOString()}; rescind it before recording a change underneath it`);
    this.name = 'LaterChangePendingError';
  }
}

/** The effective date falls outside every current version (before the record existed, or in a gap). */
export class EffectiveDateOutOfRangeError extends Error {
  readonly code = 'effective-date-out-of-range';
  constructor(readonly effectiveFrom: Date, readonly firstValidFrom: Date | null) {
    super(firstValidFrom && effectiveFrom < firstValidFrom
      ? `The change takes effect on ${effectiveFrom.toISOString()}, before this record begins (${firstValidFrom.toISOString()})`
      : `No current version is valid at ${effectiveFrom.toISOString()}`);
    this.name = 'EffectiveDateOutOfRangeError';
  }
}

export class BitemporalNotFoundError extends Error {
  constructor(readonly table: string, readonly logicalId: string) {
    super(`No current version of ${table} ${logicalId}`);
    this.name = 'BitemporalNotFoundError';
  }
}

export interface BitemporalChangeOptions<Row> {
  id: string;
  tenantId: string;
  /** Valid time from which the patch applies. */
  effectiveFrom: Date;
  /** The fields that change; a function receives each affected version. */
  patch: Partial<Row> | ((version: Row) => Partial<Row>);
  /** Fields a change may not be inserted underneath (ADR-037 item 3). */
  orderedFields?: Array<keyof Row & string>;
  /** Transaction time of the change (default now). */
  now?: Date;
  /**
   * Merge adjacent versions whose values are equal, including the version
   * ending at effectiveFrom. Used when rescinding a pending change, so the
   * valid-time history reads as if it had not been made (ADR-037 item 6).
   */
  coalesce?: boolean;
}

export interface BitemporalChangeResult<Row> {
  /** The version valid at effectiveFrom before the change. */
  before: Row;
  /** The version valid at effectiveFrom after the change. */
  after: Row;
  /** New version ids, in valid-time order. */
  versionIds: string[];
  /** The version id valid at effectiveFrom after the change. */
  effectiveVersionId: string;
  recordedAt: Date;
}

const TEMPORAL_KEYS = new Set(['versionId', 'validFrom', 'validTo', 'recordedAt', 'recordedUntil']);
const sameValues = (a: Record<string, unknown>, b: Record<string, unknown>): boolean => {
  const norm = (r: Record<string, unknown>) => JSON.stringify(Object.keys(r).filter((k) => !TEMPORAL_KEYS.has(k)).sort().map((k) => [k, r[k] instanceof Date ? (r[k]).toISOString() : r[k]]));
  return norm(a) === norm(b);
};
const valueOf = (v: unknown) => (v instanceof Date ? v.toISOString() : JSON.stringify(v ?? null));

/**
 * A sequenced change (ADR-037 item 1), inside the caller's transaction:
 * locks every current version of (tenant_id, id); closes, in transaction
 * time only, each version whose valid period ends after effectiveFrom; and
 * re-inserts the part before effectiveFrom unchanged and each part from
 * effectiveFrom on with the patch applied, keeping its valid_to. No version
 * is ever updated except to close it, so what the system believed before the
 * change still reads the same at an earlier transaction time.
 */
export async function bitemporalChange<T extends SplitTable>(
  tx: TenantScopedDb,
  table: T,
  options: BitemporalChangeOptions<T['$inferSelect']>,
): Promise<BitemporalChangeResult<T['$inferSelect']>> {
  type Row = T['$inferSelect'];
  const t = table as SplitTable;
  const rows = await tx.select().from(t)
    .where(and(eq(t.tenantId, options.tenantId), eq(t.id, options.id), isNull(t.recordedUntil)))
    .orderBy(asc(t.validFrom))
    .for('update') as unknown as VersionRow[];
  if (rows.length === 0) throw new BitemporalNotFoundError(getTableName(t), options.id);

  const ef = options.effectiveFrom;
  const containing = (r: VersionRow) => r.validFrom <= ef && (r.validTo === null || r.validTo > ef);
  const base = rows.find(containing);
  if (!base) throw new EffectiveDateOutOfRangeError(ef, rows[0]!.validFrom);

  const patchFor = (r: VersionRow) => (typeof options.patch === 'function' ? options.patch(r) : options.patch) as Record<string, unknown>;
  // Only an ordered field this change sets is refused underneath a later
  // change to it; other fields patch through every later version.
  const patched = patchFor(base);
  for (const field of (options.orderedFields ?? []).filter((f) => f in patched)) {
    const later = rows.find((r) => r.validFrom > ef && valueOf(r[field]) !== valueOf(base[field]));
    if (later) throw new LaterChangePendingError(field, later.validFrom);
  }

  const affected = rows.filter((r) => r.validTo === null || r.validTo > ef || (options.coalesce === true && r.validTo.getTime() === ef.getTime()));

  // One transaction time for the change, after every version it closes.
  const latest = Math.max(...rows.map((r) => r.recordedAt.getTime()));
  const recordedAt = new Date(Math.max((options.now ?? new Date()).getTime(), latest + 1));

  type Piece = Record<string, unknown> & { validFrom: Date; validTo: Date | null };
  let pieces: Piece[] = [];
  for (const r of affected) {
    const { versionId: _v, recordedAt: _ra, recordedUntil: _ru, ...values } = r;
    if (r.validFrom < ef && r !== base) { pieces.push({ ...values }); continue; } // a predecessor kept for coalescing
    if (r.validFrom < ef) pieces.push({ ...values, validTo: ef });
    pieces.push({ ...values, ...patchFor(r), validFrom: r.validFrom > ef ? r.validFrom : ef, validTo: r.validTo });
  }
  if (options.coalesce) {
    const merged: Piece[] = [];
    for (const p of pieces) {
      const prev = merged[merged.length - 1];
      if (prev && prev.validTo?.getTime() === p.validFrom.getTime() && sameValues(prev, p)) prev.validTo = p.validTo;
      else merged.push({ ...p });
    }
    pieces = merged;
  }

  for (const r of affected) {
    await tx.update(t).set({ recordedUntil: recordedAt }).where(eq(t.versionId, r.versionId));
  }
  const inserted: Array<Piece & { versionId: string }> = [];
  for (const p of pieces) {
    const row = { ...p, versionId: randomUUID(), recordedAt, recordedUntil: null };
    await tx.insert(t).values(row as never);
    inserted.push(row);
  }
  const after = inserted.find((p) => p.validFrom <= ef && (p.validTo === null || p.validTo > ef))!;
  return {
    before: base,
    after: after as unknown as Row,
    versionIds: inserted.map((p) => p.versionId),
    effectiveVersionId: after.versionId,
    recordedAt,
  };
}
