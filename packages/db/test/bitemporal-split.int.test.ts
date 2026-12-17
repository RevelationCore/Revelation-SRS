/**
 * ADR-037 guard 1 and 2 (BL-568): on a freshly migrated core database, every
 * bitemporal table either has the split form (an exclusion constraint over
 * the current versions' valid periods, and the no-update trigger) or is named
 * in NOT_YET_SPLIT, which only shrinks: a table that has moved over fails here
 * until it is removed from the list (BL-567 moves the rest).
 */
import { readFile } from 'node:fs/promises';

import { sql } from 'drizzle-orm';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createDb, type Db } from '../src/pool.js';

let container: StartedPostgreSqlContainer;
let db: Db;

beforeAll(async () => {
  container = await new PostgreSqlContainer('postgres:16-alpine').withEnvironment({ POSTGRES_DB: 'srs_split' }).start();
  db = createDb(container.getConnectionUri());
  const journal = JSON.parse(await readFile(new URL('../migrations/meta/_journal.json', import.meta.url), 'utf8')) as { entries: Array<{ tag: string }> };
  for (const { tag } of journal.entries) {
    await db.execute(sql.raw(await readFile(new URL(`../migrations/${tag}.sql`, import.meta.url), 'utf8')));
  }
});

afterAll(async () => { await container?.stop(); });

/** Bitemporal tables whose writers still rewrite valid_to on the retired row (BL-567). Shrink only. */
const NOT_YET_SPLIT = new Set([
  'academic_rule', 'assessment_candidate_attempt', 'assessment_pattern', 'award', 'business_case', 'cas_case',
  'disability_declaration', 'engagement_outcome',
  'enrolment_curriculum_binding', 'exam_entry', 'exceptional_circumstances',
  'foi_request', 'identity_verification_check', 'learning_outcome', 'mark',
  'misconduct_case_reference', 'misconduct_outcome', 'misconduct_penalty_effect', 'module', 'module_group', 'module_group_member',
  'module_registration', 'module_relationship', 'module_result', 'module_selection_proposal', 'module_subject', 'person_identity',
  'post_ratification_case', 'programme', 'programme_route', 'programme_rule_set', 'progression_decision', 'reasonable_adjustment',
  'reenrolment_confirmation', 'right_to_study_check', 'staff_assignment', 'student_address', 'student_contact_method',
  'student_regulatory_profile', 'ucas_application', 'ukvi_visa_status',
]);

describe('bitemporal tables are split-enabled or listed (ADR-037)', () => {
  it('each has the exclusion constraint and the no-update trigger, or is in NOT_YET_SPLIT, which only shrinks', async () => {
    const tables = (await db.execute(sql`
      SELECT table_name AS t FROM information_schema.columns
      WHERE table_schema = 'public' AND column_name = 'recorded_until' ORDER BY 1`) as unknown as Array<{ t: string }>).map((r) => r.t);
    const constraints = new Set((await db.execute(sql`SELECT conname AS n FROM pg_constraint WHERE contype = 'x'`) as unknown as Array<{ n: string }>).map((r) => r.n));
    const triggers = new Set((await db.execute(sql`
      SELECT tgname AS n FROM pg_trigger t JOIN pg_proc p ON p.oid = t.tgfoid WHERE p.proname = 'srs_bitemporal_no_update'`) as unknown as Array<{ n: string }>).map((r) => r.n));

    const problems: string[] = [];
    for (const t of tables) {
      const split = constraints.has(`${t}_current_no_overlap`) && triggers.has(`${t}_bitemporal_no_update`);
      const partly = constraints.has(`${t}_current_no_overlap`) !== triggers.has(`${t}_bitemporal_no_update`);
      if (partly) problems.push(`${t} has only one of ${t}_current_no_overlap and ${t}_bitemporal_no_update`);
      if (split && NOT_YET_SPLIT.has(t)) problems.push(`${t} is split-enabled: remove it from NOT_YET_SPLIT`);
      if (!split && !NOT_YET_SPLIT.has(t)) problems.push(`${t} is bitemporal but neither split-enabled nor in NOT_YET_SPLIT`);
    }
    for (const t of NOT_YET_SPLIT) if (!tables.includes(t)) problems.push(`${t} is in NOT_YET_SPLIT but is not a bitemporal table`);
    expect(problems).toEqual([]);
    expect(tables).toContain('enrolment');
    expect(NOT_YET_SPLIT.has('enrolment')).toBe(false);
  });

  it('a split-enabled table refuses overlapping current versions and any update but closing one', async () => {
    await db.execute(sql`INSERT INTO tenant (id, code, name) VALUES ('00000000-0000-0000-0000-0000000000c1', 'split-guard', 'Split guard') ON CONFLICT DO NOTHING`);
    const tenant = '00000000-0000-0000-0000-0000000000c1';
    const id = '00000000-0000-0000-0000-0000000000c2';
    const person = '00000000-0000-0000-0000-0000000000c3';
    await db.execute(sql`INSERT INTO person (id, tenant_id, student_number) VALUES (${person}::uuid, ${tenant}::uuid, 'SPLIT-1') ON CONFLICT DO NOTHING`);
    const insert = (from: string, to: string | null) => db.execute(sql`
      INSERT INTO enrolment (id, tenant_id, person_id, status_code, mode_of_study_code, academic_year_of_entry, start_date, valid_from, valid_to)
      VALUES (${id}::uuid, ${tenant}::uuid, ${person}::uuid, 'enrolled', 'full-time', '2026-27', '2026-09-20', ${from}::timestamptz, ${to}::timestamptz)`);
    const fails = async (p: Promise<unknown>, re: RegExp) => expect(p.catch((e: Error & { cause?: unknown }) => { throw e.cause instanceof Error ? e.cause : e; })).rejects.toThrow(re);
    await insert('2026-09-01', '2027-01-01');
    await insert('2027-01-01', null);
    await fails(insert('2026-12-01', null), /current_no_overlap|exclusion/);
    await fails(db.execute(sql`UPDATE enrolment SET status_code = 'withdrawn' WHERE id = ${id}::uuid`), /bitemporal/);
    await fails(db.execute(sql`UPDATE enrolment SET valid_to = '2026-12-01' WHERE id = ${id}::uuid AND valid_to IS NOT NULL`), /bitemporal/);
    await db.execute(sql`UPDATE enrolment SET recorded_until = now() + interval '1 second' WHERE id = ${id}::uuid`);
  });
});
