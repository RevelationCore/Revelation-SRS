/**
 * ADR-037 Guard 2 (BL-568): a split-enabled table is written only through
 * bitemporalChange and read only through its as-at helpers, and the writers
 * that still rewrite valid_to on a retired row only decrease (BL-567). The
 * database half (constraint and trigger per table, NOT_YET_SPLIT) is
 * packages/db/test/bitemporal-split.int.test.ts.
 */
import { readdir, readFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const REPO = fileURLToPath(new URL('../../../../', import.meta.url));
const ROOTS = ['apps', 'modules', 'packages'];

async function sources(dir: string): Promise<string[]> {
  const out: string[] = [];
  for (const e of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
    const p = join(dir, e.name);
    if (e.isDirectory()) {
      if (!['node_modules', 'dist', 'test', 'tests', 'e2e'].includes(e.name)) out.push(...await sources(p));
    } else if (/\.tsx?$/.test(e.name) && !e.name.endsWith('.d.ts') && !/\.test\.tsx?$/.test(e.name)) out.push(p);
  }
  return out;
}

async function allSources(): Promise<Array<{ rel: string; text: string }>> {
  const files: Array<{ rel: string; text: string }> = [];
  for (const root of ROOTS) {
    for (const top of await readdir(join(REPO, root), { withFileTypes: true }).catch(() => [])) {
      if (!top.isDirectory()) continue;
      for (const f of await sources(join(REPO, root, top.name, 'src'))) files.push({ rel: relative(REPO, f), text: await readFile(f, 'utf8') });
    }
  }
  return files;
}

/** Split-enabled tables: Drizzle name, SQL name, and the one file allowed to select their current rows. */
const SPLIT = [{ drizzle: 'enrolments', table: 'enrolment', reads: 'packages/db/src/enrolment-reads.ts' }];
const HELPER = 'packages/db/src/temporal.ts';

/**
 * Files that still close a version and rewrite its valid_to in one UPDATE
 * (recordedUntil plus validTo), with how many such writes. BL-567 moves them
 * to bitemporalChange; the counts may only go down.
 */
const VALID_TO_REWRITERS: Record<string, number> = {
  'apps/api/src/platform/assessment/mark-service.ts': 1,
  'apps/api/src/platform/assessment/module-result-service.ts': 1,
  'apps/api/src/platform/cases/business-case-service.ts': 1,
  'apps/api/src/platform/catalogue/service.ts': 2,
  'apps/api/src/platform/curriculum/publication-service.ts': 1,
  'apps/api/src/platform/governance/correction-service.ts': 1,
  'apps/api/src/platform/module-selection/joint-honours.ts': 1,
  'apps/api/src/platform/progression/hear-service.ts': 1,
  'apps/api/src/platform/registration/right-to-study-service.ts': 3,
  'apps/api/src/platform/registration/service.ts': 1,
  'apps/api/src/platform/regulatory/cas-case-service.ts': 1,
  'apps/api/src/platform/students/service.ts': 5,
  'apps/api/src/platform/tenant-admin/service.ts': 1,
};
const REWRITE = /recordedUntil:\s*[\w.()]+,\s*validTo/g;

describe('bitemporal writes and reads (ADR-037 Guard 2)', () => {
  it('a split-enabled table is never updated directly: changes go through bitemporalChange', async () => {
    const offenders: string[] = [];
    for (const { rel, text } of await allSources()) {
      if (rel === HELPER) continue;
      for (const t of SPLIT) {
        if (new RegExp(`\\.update\\(\\s*${t.drizzle}\\s*\\)`).test(text)) offenders.push(`${rel}: .update(${t.drizzle})`);
        if (new RegExp(`UPDATE\\s+"?${t.table}"?\\s+SET`, 'i').test(text)) offenders.push(`${rel}: UPDATE ${t.table}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it('current rows of a split-enabled table are selected only through its as-at helpers', async () => {
    const offenders: string[] = [];
    for (const { rel, text } of await allSources()) {
      for (const t of SPLIT) {
        if (rel !== t.reads && new RegExp(`isNull\\(\\s*${t.drizzle}\\.recordedUntil\\s*\\)`).test(text)) offenders.push(`${rel}: isNull(${t.drizzle}.recordedUntil)`);
        // Raw SQL: an alias of the table followed by "<alias>.recorded_until IS NULL" in the same query.
        for (const m of text.matchAll(new RegExp(`(?:FROM|JOIN)\\s+"?${t.table}"?\\s+(?:AS\\s+)?([a-z]\\w*)\\b`, 'gi'))) {
          const alias = m[1]!;
          if (/^(on|where|join|left|inner|group|order|using)$/i.test(alias)) continue;
          const query = text.slice(m.index, m.index + 1500);
          if (new RegExp(`\\b${alias}\\.recorded_until\\s+IS\\s+NULL`, 'i').test(query)) offenders.push(`${rel}: ${alias}.recorded_until IS NULL on ${t.table}`);
        }
      }
    }
    expect(offenders, 'use enrolmentCurrent() / enrolmentCurrentSql(alias), which also apply the valid-time predicate').toEqual([]);
  });

  it('writers that rewrite valid_to on a retired version only decrease', async () => {
    const found: Record<string, number> = {};
    for (const { rel, text } of await allSources()) {
      const n = (text.match(REWRITE) ?? []).length;
      if (n > 0) found[rel] = n;
    }
    const problems: string[] = [];
    for (const [rel, n] of Object.entries(found)) {
      const allowed = VALID_TO_REWRITERS[rel] ?? 0;
      if (n > allowed) problems.push(`${rel} rewrites valid_to ${n} time(s), allowed ${allowed}: use bitemporalChange (ADR-037)`);
    }
    for (const [rel, allowed] of Object.entries(VALID_TO_REWRITERS)) {
      if ((found[rel] ?? 0) < allowed) problems.push(`${rel} now rewrites valid_to ${found[rel] ?? 0} time(s): lower its entry to that`);
    }
    expect(problems).toEqual([]);
  });
});
