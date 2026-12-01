/**
 * ADR-039 Guard 2 (BL-582): every stored deadline is registered with what
 * acts on it (deadline-register.ts), so none passes with nothing happening.
 */
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { DEADLINE_REGISTER } from './deadline-register.js';

const REPO = fileURLToPath(new URL('../../../../', import.meta.url));
const DEADLINE_NAME = /deadline|due_at|due_date|due_by|reminder_at|closes_at|review_date|expires_at|expiry_date/;

/** The display-only columns waiting for a backlog row. Shrink only: remove a column when its row wires it. */
const DISPLAY_ONLY_ALLOWED = [
  'individual_rights_request.statutory_deadline_date', 'foi_request.statutory_deadline_date',
  'reenrolment_period.reminder_at', 'reenrolment_period.closes_at',
  'thesis_correction_requirement.deadline_date', 'thesis_submission.restriction_review_date',
  'status_case_condition.due_date', 'reassessment_plan.due_date',
  'engagement_intervention_case.due_at', 'engagement_action.due_at',
  'ec_claim.evidence_deadline', 'intervention_plan.review_date', 'wellbeing_case.retention_due_date',
];

/** Every timestamp or date column with a deadline-like name, as table.column. */
export function deadlineColumns(text: string): string[] {
  const out: string[] = [];
  let table: string | null = null;
  for (const line of text.split('\n')) {
    const t = /(?:pgTable|\.table)\(\s*'([a-z_]+)'/.exec(line);
    if (t) table = t[1]!;
    for (const m of line.matchAll(/\b(?:timestamp|date)\(\s*'([a-z_]+)'/g)) {
      if (table && DEADLINE_NAME.test(m[1]!)) out.push(`${table}.${m[1]}`);
    }
  }
  return out;
}

async function schemaFiles(): Promise<string[]> {
  const files: string[] = [];
  const add = async (dir: string) => {
    for (const e of await readdir(dir, { withFileTypes: true }).catch(() => [])) if (e.isFile() && e.name.endsWith('.ts')) files.push(join(dir, e.name));
  };
  await add(join(REPO, 'packages/db/src/schema'));
  for (const m of await readdir(join(REPO, 'modules'), { withFileTypes: true })) if (m.isDirectory()) await add(join(REPO, 'modules', m.name, 'src/db/schema'));
  return files;
}

describe('every stored deadline is registered (ADR-039 Guard 2, BL-582)', () => {
  it('finds deadline-like columns, and only those', () => {
    expect(deadlineColumns("export const x = pgTable('foi_request', {\n  due: date('statutory_deadline_date'),\n  at: timestamp('created_at'),\n});")).toEqual(['foi_request.statutory_deadline_date']);
    expect(deadlineColumns("const t = s.table('ec_claim', {\n  d: timestamp('evidence_deadline', { withTimezone: true }),")).toEqual(['ec_claim.evidence_deadline']);
  });

  it('every deadline column is in the register, and the register names no column that does not exist', async () => {
    const found = new Set<string>();
    for (const f of await schemaFiles()) for (const c of deadlineColumns(await readFile(f, 'utf8'))) found.add(c);
    const registered = new Set(DEADLINE_REGISTER.map((e) => e.column));
    expect([...found].filter((c) => !registered.has(c)).sort(), 'register what acts on each new deadline').toEqual([]);
    expect([...registered].filter((c) => !found.has(c)).sort(), 'remove stale register entries').toEqual([]);
  });

  it('the display-only list waiting for a backlog row only shrinks', () => {
    const waiting = DEADLINE_REGISTER.filter((e) => e.kind === 'display-only' && 'backlog' in e).map((e) => e.column);
    for (const c of waiting) expect(DISPLAY_ONLY_ALLOWED, `${c} became display-only`).toContain(c);
  });
});
