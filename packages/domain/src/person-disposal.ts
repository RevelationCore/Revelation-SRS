/**
 * BL-291: what a module does with its own data about a person when core
 * anonymises them (srs.privacy.person-anonymised). Each module keeps an
 * inventory of its person-linked tables, as it keeps its PERSON_REFERENCES,
 * and a guard test fails when a person table or a content column in one is
 * unclassified. Core sends the event only once every record class held about
 * the person is past its period, every hold and restriction checked.
 */

export type ModuleScrubValue = 'null' | 'token' | 'empty-object';

export type ModuleDisposalLink =
  /** A column holding the person id. */
  | { by: 'person'; column: string }
  /** A column holding the id of a parent row that holds the person id. */
  | { by: 'parent'; column: string; parentTable: string; parentPersonColumn?: string };

export interface ModuleDisposalEntry {
  table:    string;
  link:     ModuleDisposalLink;
  disposal: { action: 'scrub'; set: Readonly<Record<string, ModuleScrubValue>> } | { action: 'delete' } | { action: 'keep' };
  /** Content columns deliberately left, and why. */
  kept?:    Readonly<Record<string, string>>;
  /** Why the table is kept or deleted. */
  note?:    string;
  /** Append-only by trigger; the trigger lets a disposal transaction through. */
  appendOnly?: boolean;
}

export interface DisposalSqlKit<Q> {
  sql: {
    (strings: TemplateStringsArray, ...values: unknown[]): Q;
    identifier(name: string): Q;
    join(chunks: Q[], separator: Q): Q;
  };
  execute(query: Q): Promise<unknown>;
}

export interface ModuleDisposalTarget { store: string; action: 'scrubbed' | 'deleted'; rows: number }

const SCHEMA = /^[a-z_]+$/;

/** Applies a module's inventory to one person, in the caller's transaction. */
export async function applyModuleDisposal<Q>(kit: DisposalSqlKit<Q>, input: {
  schema: string; inventory: readonly ModuleDisposalEntry[]; tenantId: string; personId: string;
}): Promise<ModuleDisposalTarget[]> {
  if (!SCHEMA.test(input.schema)) throw new Error(`Unexpected schema ${input.schema}`);
  const { sql } = kit;
  const token = `ANON-${input.personId.slice(0, 8).toUpperCase()}`;
  await kit.execute(sql`SELECT set_config('srs.retention_disposal', 'on', true)`);
  const targets: ModuleDisposalTarget[] = [];
  for (const e of input.inventory) {
    if (e.disposal.action === 'keep') continue;
    const table = sql`${sql.identifier(input.schema)}.${sql.identifier(e.table)}`;
    const link = e.link.by === 'person'
      ? sql`${sql.identifier(e.link.column)} = ${input.personId}::uuid`
      : sql`${sql.identifier(e.link.column)} IN (SELECT id FROM ${sql.identifier(input.schema)}.${sql.identifier(e.link.parentTable)}
             WHERE tenant_id = ${input.tenantId}::uuid AND ${sql.identifier(e.link.parentPersonColumn ?? 'person_id')} = ${input.personId}::uuid)`;
    const where = sql`tenant_id = ${input.tenantId}::uuid AND ${link}`;
    const value = (v: ModuleScrubValue) => (v === 'null' ? sql`NULL` : v === 'token' ? sql`${token}` : sql`'{}'::jsonb`);
    const rows = e.disposal.action === 'delete'
      ? await kit.execute(sql`DELETE FROM ${table} WHERE ${where} RETURNING 1`)
      : await kit.execute(sql`UPDATE ${table} SET ${sql.join(Object.entries(e.disposal.set).map(([c, v]) => sql`${sql.identifier(c)} = ${value(v)}`), sql`, `)} WHERE ${where} RETURNING 1`);
    const n = (rows as unknown[]).length;
    if (n > 0) targets.push({ store: `${input.schema}.${e.table}`, action: e.disposal.action === 'delete' ? 'deleted' : 'scrubbed', rows: n });
  }
  await kit.execute(sql`SELECT set_config('srs.retention_disposal', 'off', true)`);
  return targets;
}

/** Columns that carry content about a person (the guard's test for "unclassified"). */
export const DISPOSAL_CONTENT_COLUMN = /(note|narrative|rationale|findings|reason$|reason_text|body|summary|comment|description|address|email|phone|name$|_value$|share_code|reference$|_ref$|_url$|snapshot|payload|_diff$|_data$|context$|content$|details$|goals$|explanation$|instruction$|recommended_\w+|_response$|error_detail$)/;

/**
 * The guard: every person-linked table is in the inventory, and every content
 * column of a linked table is scrubbed, deleted with its row or kept with a reason.
 */
export function moduleDisposalProblems(
  personTables: readonly string[],
  columns: ReadonlyArray<{ table: string; column: string; type: string; nullable: boolean }>,
  inventory: readonly ModuleDisposalEntry[],
): string[] {
  const problems: string[] = [];
  const classified = new Set(inventory.map((e) => e.table));
  for (const t of personTables) if (!classified.has(t)) problems.push(`${t} references a person but is not in the disposal inventory`);
  const byKey = new Map(columns.map((c) => [`${c.table}.${c.column}`, c]));
  const covered = new Set<string>();
  for (const e of inventory) {
    if (e.disposal.action === 'keep' && !e.note) problems.push(`${e.table} is kept without a note saying why`);
    if (e.disposal.action === 'delete') covered.add(`${e.table}.*`);
    if (e.disposal.action === 'scrub') {
      for (const [c, v] of Object.entries(e.disposal.set)) {
        covered.add(`${e.table}.${c}`);
        const col = byKey.get(`${e.table}.${c}`);
        if (!col) { problems.push(`${e.table}.${c} does not exist`); continue; }
        if (v === 'null' && !col.nullable) problems.push(`${e.table}.${c} is set to null but is NOT NULL`);
        if (v === 'token' && col.type !== 'text') problems.push(`${e.table}.${c} is set to a token but is ${col.type}`);
        if (v === 'empty-object' && col.type !== 'jsonb') problems.push(`${e.table}.${c} is set to {} but is ${col.type}`);
      }
    }
    for (const [c, why] of Object.entries(e.kept ?? {})) {
      covered.add(`${e.table}.${c}`);
      if (!byKey.has(`${e.table}.${c}`)) problems.push(`${e.table}.${c} is kept but does not exist`);
      if (why.trim() === '') problems.push(`${e.table}.${c} is kept without a reason`);
    }
    const linkCol = e.link.column;
    if (!byKey.has(`${e.table}.${linkCol}`)) problems.push(`${e.table} has no ${linkCol} for its link`);
  }
  const linked = new Set(inventory.map((e) => e.table));
  for (const c of columns) {
    if (!linked.has(c.table) || /(_code|_hash|_id)$/.test(c.column)) continue;
    if (!(['jsonb', 'json', 'bytea'].includes(c.type) || DISPOSAL_CONTENT_COLUMN.test(c.column))) continue;
    const k = `${c.table}.${c.column}`;
    if (!covered.has(k) && !covered.has(`${c.table}.*`)) problems.push(`${k} carries content but is not classified for disposal`);
  }
  return problems.sort();
}
