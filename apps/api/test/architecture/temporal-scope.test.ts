/**
 * ADR-039 Guard 1 (BL-582): governed cases stay off Temporal. Only the
 * workflow bridge and its review machinery (platform/platform-controls/) and
 * the worker import Temporal or @revelation-srs/workflow; no module does, or
 * depends on them.
 */
import { readdir, readFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const REPO = fileURLToPath(new URL('../../../../', import.meta.url));
const TEMPORAL = /from\s+'(@temporalio\/[^']+|@revelation-srs\/workflow[^']*)'|import\(\s*'(@temporalio\/[^']+|@revelation-srs\/workflow[^']*)'\s*\)/;

async function sources(dir: string): Promise<string[]> {
  const out: string[] = [];
  for (const e of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
    const p = join(dir, e.name);
    if (e.isDirectory()) { if (!['node_modules', 'dist'].includes(e.name)) out.push(...await sources(p)); }
    else if (/\.tsx?$/.test(e.name) && !e.name.endsWith('.d.ts')) out.push(p);
  }
  return out;
}

describe('Temporal stays in the workflow bridge (ADR-039 Guard 1)', () => {
  it('in the API, only platform-controls/ and worker.ts import Temporal or @revelation-srs/workflow', async () => {
    const offenders: string[] = [];
    for (const file of await sources(join(REPO, 'apps/api/src'))) {
      const rel = relative(REPO, file);
      if (rel.startsWith('apps/api/src/platform/platform-controls/') || rel === 'apps/api/src/worker.ts') continue;
      if (TEMPORAL.test(await readFile(file, 'utf8'))) offenders.push(rel);
    }
    expect(offenders, 'start a GovernedReview through the workflow bridge instead (ADR-039 decision 2)').toEqual([]);
  });

  it('no module imports Temporal or the workflow package, or depends on them', async () => {
    const offenders: string[] = [];
    for (const mod of await readdir(join(REPO, 'modules'), { withFileTypes: true })) {
      if (!mod.isDirectory()) continue;
      for (const file of await sources(join(REPO, 'modules', mod.name, 'src'))) {
        if (TEMPORAL.test(await readFile(file, 'utf8'))) offenders.push(relative(REPO, file));
      }
      const pkg = JSON.parse(await readFile(join(REPO, 'modules', mod.name, 'package.json'), 'utf8')) as Record<string, Record<string, string> | undefined>;
      for (const deps of [pkg['dependencies'], pkg['devDependencies']]) {
        for (const name of Object.keys(deps ?? {})) if (/^@temporalio\/|^@revelation-srs\/workflow$/.test(name)) offenders.push(`modules/${mod.name}/package.json: ${name}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it('the pattern finds an import', () => {
    expect(TEMPORAL.test("import { Client } from '@temporalio/client';")).toBe(true);
    expect(TEMPORAL.test("import { connectWorker } from '@revelation-srs/workflow';")).toBe(true);
    expect(TEMPORAL.test("// @temporalio/client is mentioned")).toBe(false);
  });
});
