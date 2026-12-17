/**
 * ADR-036 Guard 4: the egress register, the code that calls external hosts,
 * and the base allow-lists stay in step. A new external call that is not in
 * docs/integrations/egress-register.md, or a register host that is not on the
 * proxy's list (or a list host that no row explains), fails here.
 */
import { readdir, readFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const REPO = fileURLToPath(new URL('../../../../', import.meta.url));
const ROOTS = ['apps', 'packages', 'modules', 'adapters'];

async function sourceFiles(dir: string): Promise<string[]> {
  const out: string[] = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const p = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (['node_modules', 'dist', 'test', 'tests', 'e2e'].includes(entry.name)) continue;
      out.push(...await sourceFiles(p));
    } else if (/\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name)) {
      out.push(p);
    }
  }
  return out;
}

interface Row { client: string; host: string; file: string }
async function register(): Promise<Row[]> {
  const text = await readFile(join(REPO, 'docs/integrations/egress-register.md'), 'utf8');
  return text.split('\n').filter((l) => /^\| `[a-z-]+` \(\d+\) \|/.test(l)).map((l) => {
    const cells = l.split('|').map((c) => c.trim());
    return { client: /`([a-z-]+)`/.exec(cells[1]!)![1]!, host: cells[3]!, file: /`([^`]+)`/.exec(cells[5]!)![1]! };
  });
}

describe('egress register (ADR-036)', () => {
  it('lists every file that calls externalFetch, and every listed code file calls it', async () => {
    const rows = await register();
    const callers: string[] = [];
    for (const root of ROOTS) {
      for (const f of await sourceFiles(join(REPO, root))) {
        const rel = relative(REPO, f);
        if (rel.startsWith('packages/service-client/')) continue; // the helper itself
        const text = await readFile(f, 'utf8');
        const uses = text.split('\n').filter((l) => /\bexternalFetch\b/.test(l) && !/^\s*import\b|^\s*\/\//.test(l) && !/^\s*\*/.test(l));
        if (uses.length) callers.push(rel);
      }
    }
    const listed = new Set(rows.map((r) => r.file).filter((f) => /\.ts$/.test(f)));
    expect(callers.filter((f) => !listed.has(f)), 'files calling externalFetch that the register does not list').toEqual([]);
    expect([...listed].filter((f) => !callers.includes(f)), 'register rows whose file does not call externalFetch').toEqual([]);
  });

  it('puts every product-known host on its client\'s base allow-list, and nothing else', async () => {
    const rows = await register();
    const lists = join(REPO, 'infra/k8s/base/egress-proxy/allow');
    for (const file of await readdir(lists)) {
      const client = file.replace(/(-smtp)?\.txt$/, '');
      const hosts = (await readFile(join(lists, file), 'utf8')).split('\n').map((l) => l.trim()).filter(Boolean);
      const known = rows.filter((r) => r.client === client && !r.host.startsWith('institution-supplied')).map((r) => r.host.replace(/`/g, ''));
      if (file.endsWith('-smtp.txt')) { expect(hosts, `${file}: SMTP hosts are institution-supplied`).toEqual([]); continue; }
      expect(hosts.sort(), `${file} and the register's product-known hosts for ${client}`).toEqual([...new Set(known)].sort());
    }
  });
});
