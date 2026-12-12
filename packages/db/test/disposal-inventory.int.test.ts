/**
 * BL-291 guard: on a freshly migrated core database, DISPOSAL_INVENTORY
 * classifies every store that holds data about a person, and every entry can
 * be applied by the app role. A new person table, or a new payload or
 * free-text column on a table linked to a person, fails here until someone
 * decides what anonymisation does with it.
 */
import { readFile } from 'node:fs/promises';

import { sql } from 'drizzle-orm';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { DISPOSAL_INVENTORY, type DisposalEntry } from '../src/disposal-inventory.js';
import { PERSON_REFERENCES } from '../src/person-references.js';
import { createDb, type Db } from '../src/pool.js';

let container: StartedPostgreSqlContainer;
let db: Db;

beforeAll(async () => {
  container = await new PostgreSqlContainer('postgres:16-alpine').withEnvironment({ POSTGRES_DB: 'srs_disposal' }).start();
  db = createDb(container.getConnectionUri());
  const journal = JSON.parse(await readFile(new URL('../migrations/meta/_journal.json', import.meta.url), 'utf8')) as { entries: Array<{ tag: string }> };
  for (const { tag } of journal.entries) {
    await db.execute(sql.raw(await readFile(new URL(`../migrations/${tag}.sql`, import.meta.url), 'utf8')));
  }
});

afterAll(async () => { await container?.stop(); });

type Column = { schema: string; table: string; column: string; type: string; nullable: boolean };

const columns = async (): Promise<Column[]> => (await db.execute(sql`
  SELECT table_schema AS schema, table_name AS "table", column_name AS "column", data_type AS type, is_nullable = 'YES' AS nullable
  FROM information_schema.columns WHERE table_schema IN ('public', 'documents')`)) as unknown as Column[];

const key = (e: Pick<DisposalEntry, 'schema' | 'table'>) => `${e.schema ?? 'public'}.${e.table}`;

/** Columns that carry content about a person: payloads, snapshots, free text, contact details, references. */
const CONTENT = /(note|narrative|reason$|reason_text|body|summary|comment|description|address|email|phone|name$|_value$|share_code|reference$|snapshot|payload|_diff$|profile_data|context$|document$|proposed$)/;
const LINKS = ['person_id', 'enrolment_id', 'application_id', 'student_document_id'];

describe('DISPOSAL_INVENTORY (BL-291)', () => {
  it('classifies every table that references a person', () => {
    const classified = new Set(DISPOSAL_INVENTORY.map((e) => e.table));
    const missing = [...new Set(PERSON_REFERENCES.map((r) => r.table))].filter((t) => !classified.has(t)).sort();
    expect(missing).toEqual([]);
  });

  it('every payload or free-text column on a table linked to a person is scrubbed, deleted with its row, or kept with a reason', async () => {
    const cols = await columns();
    const linked = new Set(cols.filter((c) => c.schema === 'public' && LINKS.includes(c.column)).map((c) => c.table));
    const content = cols.filter((c) => c.schema === 'public' && linked.has(c.table)
      && (['jsonb', 'json', 'bytea'].includes(c.type) || CONTENT.test(c.column)) && !/(_code|_hash|_id)$/.test(c.column));
    const covered = new Set<string>();
    for (const e of DISPOSAL_INVENTORY) {
      if (e.disposal.action === 'delete') covered.add(`${e.table}.*`);
      if (e.disposal.action === 'scrub') for (const c of Object.keys(e.disposal.set)) covered.add(`${e.table}.${c}`);
      for (const c of Object.keys(e.kept ?? {})) covered.add(`${e.table}.${c}`);
    }
    const unclassified = content.map((c) => `${c.table}.${c.column}`).filter((k) => !covered.has(k) && !covered.has(`${k.split('.')[0]}.*`)).sort();
    expect(unclassified).toEqual([]);
  });

  it('every kept table says why, and every kept column says why', () => {
    expect(DISPOSAL_INVENTORY.filter((e) => e.disposal.action === 'keep' && !e.note).map(key)).toEqual([]);
    expect(DISPOSAL_INVENTORY.flatMap((e) => Object.entries(e.kept ?? {}).filter(([, why]) => why.trim() === '').map(([c]) => `${key(e)}.${c}`))).toEqual([]);
  });

  it('every scrubbed column exists and can take its value; every applied table is tenant-scoped and has its link column', async () => {
    const byKey = new Map((await columns()).map((c) => [`${c.schema}.${c.table}.${c.column}`, c]));
    const problems: string[] = [];
    for (const e of DISPOSAL_INVENTORY) {
      const has = (c: string) => byKey.get(`${key(e)}.${c}`);
      const linkColumn = e.link.by === 'person' ? e.link.column
        : e.link.by === 'enrolment' ? 'enrolment_id' : e.link.by === 'application' ? 'application_id'
        : e.link.by === 'student-document' ? 'student_document_id' : e.link.by === 'ec-claim' ? 'exceptional_circumstances_id' : e.link.by === 'application-payload' ? 'source_reference' : 'id';
      if (!has(linkColumn)) problems.push(`${key(e)} has no ${linkColumn} for its ${e.link.by} link`);
      for (const c of Object.keys(e.kept ?? {})) if (!has(c)) problems.push(`${key(e)}.${c} is kept but does not exist`);
      if (e.disposal.action === 'keep') continue;
      if (!has('tenant_id')) problems.push(`${key(e)} has no tenant_id, so cannot be applied per tenant`);
      if (e.disposal.action !== 'scrub') continue;
      for (const [c, v] of Object.entries(e.disposal.set)) {
        const col = has(c);
        if (!col) { problems.push(`${key(e)}.${c} does not exist`); continue; }
        if (v === 'null' && !col.nullable) problems.push(`${key(e)}.${c} is set to null but is NOT NULL`);
        if (v === 'token' && col.type !== 'text') problems.push(`${key(e)}.${c} is set to a token but is ${col.type}`);
        if (v === 'empty-object' && col.type !== 'jsonb') problems.push(`${key(e)}.${c} is set to {} but is ${col.type}`);
      }
    }
    expect(problems).toEqual([]);
  });

  it('the app role may apply every entry, and append-only stores are marked as such', async () => {
    const triggers = new Set(((await db.execute(sql`
      SELECT DISTINCT event_object_schema || '.' || event_object_table AS t FROM information_schema.triggers
      WHERE action_timing = 'BEFORE' AND event_manipulation = 'UPDATE'`)) as unknown as Array<{ t: string }>).map((r) => r.t));
    const problems: string[] = [];
    for (const e of DISPOSAL_INVENTORY) {
      if (e.disposal.action === 'keep') continue;
      const privilege = e.disposal.action === 'delete' ? 'DELETE' : 'UPDATE';
      const [row] = (await db.execute(sql`SELECT has_table_privilege('srs_app', ${key(e)}, ${privilege}) AS ok`)) as unknown as Array<{ ok: boolean }>;
      if (!row?.ok) problems.push(`srs_app cannot ${privilege} ${key(e)}`);
      if (e.disposal.action === 'scrub' && triggers.has(key(e)) !== Boolean(e.appendOnly)) {
        problems.push(`${key(e)} ${triggers.has(key(e)) ? 'has an update trigger but is not marked appendOnly' : 'is marked appendOnly but has no update trigger'}`);
      }
    }
    expect(problems).toEqual([]);
  });

  it('an append-only store lets an update through only inside a disposal transaction, and never a delete', async () => {
    await db.execute(sql`INSERT INTO tenant (id, code, name) VALUES ('00000000-0000-0000-0000-0000000000aa', 'disposal-guard', 'Disposal guard') ON CONFLICT DO NOTHING`);
    await db.execute(sql`
      INSERT INTO application_received_payload (id, tenant_id, channel_code, source_reference, cycle, payload, payload_hash, received_by)
      VALUES ('00000000-0000-0000-0000-0000000000ab', '00000000-0000-0000-0000-0000000000aa', 'ucas', 'REF-1', '2026', '{"name":"A"}', 'h', 'test')`);
    await expect(db.execute(sql`UPDATE application_received_payload SET payload = '{}' WHERE id = '00000000-0000-0000-0000-0000000000ab'`)).rejects.toThrow();
    await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT set_config('srs.retention_disposal', 'on', true)`);
      await tx.execute(sql`UPDATE application_received_payload SET payload = '{}' WHERE id = '00000000-0000-0000-0000-0000000000ab'`);
      await expect(tx.transaction((sp) => sp.execute(sql`DELETE FROM application_received_payload WHERE id = '00000000-0000-0000-0000-0000000000ab'`))).rejects.toThrow();
    });
    const [row] = (await db.execute(sql`SELECT payload FROM application_received_payload WHERE id = '00000000-0000-0000-0000-0000000000ab'`)) as unknown as Array<{ payload: unknown }>;
    expect(row?.payload).toEqual({});
    // The setting was local to that transaction.
    await expect(db.execute(sql`UPDATE application_received_payload SET payload = '{"x":1}' WHERE id = '00000000-0000-0000-0000-0000000000ab'`)).rejects.toThrow();
  });
});
