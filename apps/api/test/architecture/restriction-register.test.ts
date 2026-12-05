/**
 * ADR-040 Guards 2 and 3 (BL-604): the outbound register lists every way
 * personal data leaves the SRS, and the automated-outcome register every
 * place an outcome is set without a person, each with whether a restriction
 * stops it yet. These tests find code that sends data out or acts as the
 * system and is not registered, and keep the not-yet lists from growing.
 */
import { access, readdir, readFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { DELIVERY_FLOWS } from '../../src/platform/delivery/flows.js';
import { AUTOMATED_OUTCOME_REGISTER } from '../../src/platform/privacy/automated-outcome-register.js';
import { OUTBOUND_REGISTER, RELEASABLE_FLOWS } from '../../src/platform/privacy/outbound-register.js';
import { outboundFlowCodes } from '../../src/platform/privacy/restriction-guard.js';

const REPO = fileURLToPath(new URL('../../../../', import.meta.url));
const PLATFORM = join(REPO, 'apps/api/src/platform');

/**
 * What may still be unguarded, and why. It may only shrink: when a row lands,
 * remove its codes here and mark them guarded in the register.
 */
const NOT_YET_GUARDED_ALLOWED: Readonly<Record<string, string>> = {
  'rules:adjustments': 'BL-241',
};
const NOT_YET_GATED_ALLOWED: ReadonlyArray<string> = [];

async function sources(dir: string): Promise<string[]> {
  const out: string[] = [];
  for (const entry of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
    const p = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!['node_modules', 'dist', 'test', 'tests'].includes(entry.name)) out.push(...await sources(p));
    } else if (entry.name.endsWith('.ts') && !/\.(test|d)\.ts$/.test(entry.name)) {
      out.push(p);
    }
  }
  return out;
}

/** Why this source sends personal data out, or null. */
export function sendsOut(text: string): string | null {
  // An outbound direction inside an exchange being recorded, not, say, an endpoint safety check.
  for (const m of text.matchAll(/directionCode:\s*'outbound'/g)) {
    const before = text.slice(Math.max(0, m.index - 600), m.index);
    const opened = Math.max(before.lastIndexOf('recordExchange('), before.lastIndexOf('insert(integrationExchanges)'));
    if (opened >= 0 && !/\)\s*;/.test(before.slice(opened).replace(/\([^()]*\)/g, ''))) return 'records an outbound exchange';
  }
  // A line built first and then recorded (ADR-040 2.1 holds build the line once, for the held or the sent record).
  if (/directionCode:\s*'outbound' as const/.test(text) && /\brecordExchange\(/.test(text)) return 'records an outbound exchange';
  if (/insert\(adjustmentDistributions\)/.test(text)) return 'creates adjustment instructions';
  if (/class (EmailService|CommunicationService)\b|\bcommunications\.dispatch\(|\b(email|emailService)\.send\(/.test(text)) return 'sends email or a template communication';
  return null;
}

/** Whether this source decides automatically or acts as the system (not in a type union). */
export function actsAsSystem(text: string): boolean {
  return /decisionAuthorityCode:\s*'automatic'(?!\s*\|)/.test(text)
    || /actorType:\s*'system'(?!\s*\|)/.test(text)
    || /(?<!\|\s*)(?<![A-Za-z])['`]system(:[a-z-]+)?['`](?!\s*\|)/.test(text);
}

describe('the outbound register (ADR-040 Guard 2, BL-604)', () => {
  it('detects what sends data out, and what acts as the system, but not type unions', () => {
    expect(sendsOut("await x.recordExchange(t, 'c', { directionCode: 'outbound' })")).toMatch(/exchange/);
    expect(sendsOut("directionCode: 'inbound' | 'outbound'; recordExchange(")).toBeNull();
    expect(sendsOut("assertIntegrationEndpointAllowed({ directionCode: 'outbound' }); await tx.insert(integrationExchanges).values({ directionCode: 'inbound' })")).toBeNull();
    expect(sendsOut("await tx.insert(integrationExchanges).values({ tenantId: t, directionCode: 'outbound' })")).toMatch(/exchange/);
    expect(sendsOut("const line = { directionCode: 'outbound' as const, idempotencyKey: k }; await this.exchanges.recordExchange(t, c, line, a);")).toMatch(/exchange/);
    expect(sendsOut("const line = { directionCode: 'outbound' as const };")).toBeNull();
    expect(sendsOut('await tx.insert(adjustmentDistributions).values(rows)')).toMatch(/adjustment/);
    expect(sendsOut('await this.communications.dispatch(tenantId, input, actor)')).toMatch(/communication/);
    expect(sendsOut('await this.email.send(tenantId, msg, actor)')).toMatch(/email/);
    expect(actsAsSystem("{ actorId: 'system:enrolment-ended', actorType: 'system' }")).toBe(true);
    expect(actsAsSystem("decisionAuthorityCode: 'automatic',")).toBe(true);
    expect(actsAsSystem("actorType: 'user' | 'system' | 'integration';")).toBe(false);
    expect(actsAsSystem("decisionAuthorityCode: 'automatic' | 'registry-administrator';")).toBe(false);
  });

  it('lists every delivery flow, and its codes are exactly the releasable flows', () => {
    const codes = OUTBOUND_REGISTER.map((m) => m.flowCode);
    expect(new Set(codes).size).toBe(codes.length);
    for (const f of DELIVERY_FLOWS) expect(codes).toContain(f.flowCode);
    expect([...RELEASABLE_FLOWS].sort()).toEqual([...codes].sort());
    expect(outboundFlowCodes().sort()).toEqual([...codes].sort());
  });

  it('names a real test for each guarded mechanism, and real files for each', async () => {
    for (const m of OUTBOUND_REGISTER) {
      for (const f of m.files) await expect(access(join(PLATFORM, f)), `${m.flowCode}: ${f}`).resolves.toBeUndefined();
      // A test in a module is named from the repository root (modules/<name>/test/...).
      if (m.status === 'guarded') await expect(access(m.test.startsWith('modules/') ? join(REPO, m.test) : join(REPO, 'apps/api/test', m.test)), `${m.flowCode}: ${m.test}`).resolves.toBeUndefined();
    }
  });

  it('every platform file that sends personal data out is in the register', async () => {
    const listed = new Set(OUTBOUND_REGISTER.flatMap((m) => m.files));
    const missing: string[] = [];
    for (const file of await sources(PLATFORM)) {
      const why = sendsOut(await readFile(file, 'utf8'));
      const rel = relative(PLATFORM, file);
      if (why && !listed.has(rel)) missing.push(`${rel} ${why}`);
    }
    expect(missing).toEqual([]);
  });

  it('every file the register names does send data out, so the register is not stale', async () => {
    // The ledger dispatcher publishes for every delivery flow, and these
    // build aggregates, extracts or collections without recording an exchange.
    const exempt = new Set(['delivery/delivery-service.ts', 'delivery/producers/extracts.ts', 'regulatory/regulatory-collection-service.ts', 'regulatory/ofs-service.ts']);
    const stale: string[] = [];
    for (const f of new Set(OUTBOUND_REGISTER.flatMap((m) => m.files))) {
      if (!exempt.has(f) && !sendsOut(await readFile(join(PLATFORM, f), 'utf8'))) stale.push(f);
    }
    expect(stale).toEqual([]);
  });

  it('the not-yet-guarded list only shrinks', () => {
    const notYet = OUTBOUND_REGISTER.filter((m) => m.status === 'not-yet-guarded');
    for (const m of notYet) expect(NOT_YET_GUARDED_ALLOWED[m.flowCode], `${m.flowCode} became unguarded`).toBe(m.status === 'not-yet-guarded' ? m.backlog : undefined);
  });
});

describe('the automated-outcome register (ADR-040 Guard 3, BL-604)', () => {
  it('every file that decides automatically or acts as the system is registered', async () => {
    const listed = new Set(AUTOMATED_OUTCOME_REGISTER.map((s) => s.file));
    const roots = [PLATFORM, ...(await readdir(join(REPO, 'modules'))).map((m) => join(REPO, 'modules', m, 'src'))];
    const missing: string[] = [];
    for (const root of roots) {
      for (const file of await sources(root)) {
        if (actsAsSystem(await readFile(file, 'utf8')) && !listed.has(relative(REPO, file))) missing.push(relative(REPO, file));
      }
    }
    expect(missing).toEqual([]);
  });

  it('names real files; a gated site\'s file calls gate.decide (in a module, outcomeRestriction)', async () => {
    for (const s of AUTOMATED_OUTCOME_REGISTER) {
      const text = await readFile(join(REPO, s.file), 'utf8');
      // A module checks its own projection of the person's restrictions (ADR-040 1.6, P-20).
      if (s.status === 'gated' && s.kind === 'outcome' && s.file.startsWith('modules/')) expect(text, `${s.file} is gated but does not call outcomeRestriction`).toMatch(/\boutcomeRestriction\(/);
      else if (s.status === 'gated' && s.kind === 'outcome') expect(text, `${s.file} is gated but does not call gate.decide`).toMatch(/\bgate\.decide\(/);
      if (s.status === 'gated' && s.kind === 'calculation') expect(text, `${s.file} is a gated calculation but does not call gate.calculationHeld`).toMatch(/\bgate\??\.calculationHeld\(/);
      if (s.status === 'gated') expect(text, `${s.file} does not name its site code ${s.siteCode}`).toContain(`'${s.siteCode}'`);
    }
  });

  it('the not-yet-gated list only shrinks', () => {
    const notYet = AUTOMATED_OUTCOME_REGISTER.filter((s) => s.status === 'not-yet-gated').map((s) => `${s.file}: ${s.site}`);
    for (const s of notYet) expect(NOT_YET_GATED_ALLOWED, `${s} became ungated`).toContain(s);
  });
});
