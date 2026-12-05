/**
 * BL-634: code reads only catalogued settings and evaluates only listed flags.
 *
 * Settings (catalogue: packages/domain/src/settings-catalogue.ts):
 * - only the settings reader and the settings administration code touch
 *   tenant.configuration, so a service cannot keep its own fallback;
 * - every key read through TenantSettings is in the catalogue;
 * - every catalogued setting is read somewhere, except those the catalogue
 *   already says are not used yet (NOT_YET_READ, which may only shrink).
 * The catalogue's own text checks are in apps/api/test/settings-catalogue.test.ts.
 *
 * Flags (packages/domain/src/evaluated-flags.ts):
 * - flags are looked up by key only by the shared evaluator (and the Temporal
 *   backend selection, which needs the flag's status and environment scope);
 * - every listed flag is defined by a migration and evaluated somewhere.
 */
import { readdir, readFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

import { EVALUATED_FLAGS, SETTINGS_CATALOGUE } from '@revelation-srs/domain';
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

/** The only files that may read or write tenant.configuration. */
const CONFIGURATION_FILES = new Set([
  'apps/api/src/platform/settings/tenant-settings.ts',
  'apps/api/src/platform/tenant-admin/service.ts',
  // The catalogue describes the stored shape; generated and schema files name the column.
  'packages/domain/src/settings-catalogue.ts',
  // Generated and schema files name the column; they do not read settings.
  'packages/db/src/schema/tenant.ts',
  'packages/db/src/seed-dev.ts',
  'packages/ui/src/api/v1.gen.ts',
]);

/**
 * Catalogued settings no code reads yet. The catalogue tells the institution
 * they are recorded for reference only or not used (BL-650 C4); BL-665
 * decides whether each is wired or removed. This list may only shrink.
 */
const NOT_YET_READ = new Set([
  'academicYearStartMonth',
  'defaultCurrencyCode',
  'defaultLocale',
  'hesaSubscriberId',
  'institutionName',
  'ucasProviderCode',
  'ukprn',
]);

/** Files allowed to look a flag up by key: the shared evaluator and the Temporal backend selection. */
const FLAG_LOOKUP_FILES = new Set([
  'apps/api/src/platform/platform-controls/flag-evaluation.ts',
  'apps/api/src/platform/platform-controls/feature-flag-service.ts',
  'apps/api/src/platform/platform-controls/review-execution-service.ts',
]);

/** Keys read through TenantSettings: value('…') or stored('…'), and template prefixes such as `curriculum.masteredBy.${…}`. */
function settingReads(text: string): { keys: string[]; prefixes: string[] } {
  const keys = [...text.matchAll(/\.(?:value|stored)<[^>]*>\(\s*'([^']+)'\s*\)/g)].map((m) => m[1]!);
  const prefixes = [...text.matchAll(/\.(?:value|stored)<[^>]*>\(\s*`([^`$]+)\$\{/g)].map((m) => m[1]!);
  return { keys, prefixes };
}

describe('settings are read only through the catalogue (BL-634)', () => {
  it('only the settings reader and settings administration touch tenant.configuration', async () => {
    const offenders = (await allSources())
      .filter((f) => !CONFIGURATION_FILES.has(f.rel))
      .filter((f) => /\btenants\.configuration\b|\btenant\.configuration\b/.test(f.text) || /configuration:\s*tenants\./.test(f.text))
      .map((f) => f.rel);
    expect(offenders, 'read settings with readTenantSettings (apps/api/src/platform/settings/tenant-settings.ts)').toEqual([]);
  });

  it('every key read is in the catalogue', async () => {
    const catalogued = new Set(SETTINGS_CATALOGUE.map((s) => s.key));
    const unknown: string[] = [];
    for (const f of await allSources()) {
      const { keys, prefixes } = settingReads(f.text);
      for (const k of keys) if (!catalogued.has(k)) unknown.push(`${f.rel}: ${k}`);
      for (const p of prefixes) if (!SETTINGS_CATALOGUE.some((s) => s.key.startsWith(p))) unknown.push(`${f.rel}: ${p}…`);
    }
    expect(unknown, 'add the setting to packages/domain/src/settings-catalogue.ts first').toEqual([]);
  });

  it('every catalogued setting is read somewhere, or is listed as not used yet', async () => {
    const read = new Set<string>();
    const prefixes: string[] = [];
    for (const f of await allSources()) {
      const r = settingReads(f.text);
      r.keys.forEach((k) => read.add(k));
      prefixes.push(...r.prefixes);
    }
    const isRead = (key: string) => read.has(key) || prefixes.some((p) => key.startsWith(p));
    const unread = SETTINGS_CATALOGUE.map((s) => s.key).filter((k) => !isRead(k) && !NOT_YET_READ.has(k));
    expect(unread, 'a catalogued setting nothing reads: read it, or remove it from the catalogue').toEqual([]);
    const nowRead = [...NOT_YET_READ].filter(isRead);
    expect(nowRead, 'these are read now: remove them from NOT_YET_READ and update their catalogue text').toEqual([]);
    const gone = [...NOT_YET_READ].filter((k) => !SETTINGS_CATALOGUE.some((s) => s.key === k));
    expect(gone, 'no longer in the catalogue: remove them from NOT_YET_READ').toEqual([]);
  });
});

describe('flags are evaluated only from the list (BL-634)', () => {
  it('only the shared evaluator looks flags up by key', async () => {
    const offenders = (await allSources())
      .filter((f) => !FLAG_LOOKUP_FILES.has(f.rel) && /\.getFlagByKey\(/.test(f.text))
      .map((f) => f.rel);
    expect(offenders, 'use flagEnabled (apps/api/src/platform/platform-controls/flag-evaluation.ts) with a key from EVALUATED_FLAGS').toEqual([]);
  });

  it('every listed flag is defined by a migration and evaluated in code', async () => {
    const migrationsDir = join(REPO, 'packages/db/migrations');
    const migrations = (await Promise.all((await readdir(migrationsDir)).filter((n) => n.endsWith('.sql'))
      .map((n) => readFile(join(migrationsDir, n), 'utf8')))).join('\n');
    const code = (await allSources()).filter((f) => f.rel !== 'packages/domain/src/evaluated-flags.ts').map((f) => f.text).join('\n');
    const keys = Object.keys(EVALUATED_FLAGS);
    expect(keys.filter((k) => !migrations.includes(`'${k}'`)), 'define the flag in a migration').toEqual([]);
    expect(keys.filter((k) => !code.includes(`'${k}'`)), 'no code evaluates these: remove them from EVALUATED_FLAGS').toEqual([]);
  });
});
