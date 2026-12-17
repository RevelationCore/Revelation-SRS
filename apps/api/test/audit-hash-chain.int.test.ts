/**
 * BL-286 (BP-08 review R08-7, condition C9): the audit trail's hash chain.
 * The database chains every row (gap-free sequence, previous hash, SHA-256 of
 * the canonical full row) under a per-chain lock; audit_verify_chain and
 * audit_verify_seals find a deleted, edited or re-linked row and a seal that
 * no longer matches; a seal is bounded by its range end; the worker's
 * verifier sets the problem gauge and anchors each chain head in the log.
 */
import { randomUUID } from 'node:crypto';

import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { verifyAuditChains } from '../src/platform/audit/chain-verifier.js';

import { startTestApp, type TestApp } from './helpers/test-app.js';

let ctx: TestApp;
let dpoJwt: string;

beforeAll(async () => {
  ctx = await startTestApp();
  dpoJwt = await ctx.makeJwt({ sub: 'dpo-chain', roles: ['dpo'] });
}, 120_000);
afterAll(async () => { await ctx.teardown(); });

const write = (tenantId: string | undefined, n: number, extra: Record<string, unknown> = {}) => Promise.all(Array.from({ length: n }, (_, i) => ctx.app.audit.record({
  ...(tenantId ? { tenantId } : {}), entityType: 'person', entityId: randomUUID(), actionType: 'update', actorType: 'user', actorId: `chain-test-${i}`,
  beforeValue: { status: 'a' }, afterValue: { status: 'b', nested: { z: 1, a: [1, 2] } }, reasonCode: 'test', ...extra,
})));

type Row = { chain_seq: string; previous_record_hash: string | null; record_hash: string; hash_version: number };
const chainOf = async (tenantId: string) => ctx.db.execute(sql`
  SELECT chain_seq, previous_record_hash, record_hash, hash_version FROM audit_record WHERE tenant_id = ${tenantId}::uuid ORDER BY chain_seq`) as unknown as Promise<Row[]>;

/** Runs `tamper` as the database owner, verifies, and rolls everything back. */
async function verifyAfter(tenantId: string, tamper: string): Promise<Array<{ chain_seq?: string; seal_id?: string; problem: string }>> {
  let found: Array<{ chain_seq?: string; seal_id?: string; problem: string }> = [];
  await ctx.db.transaction(async (tx) => {
    await tx.execute(sql.raw(tamper));
    found = [
      ...await tx.execute(sql`SELECT chain_seq::text, problem FROM audit_verify_chain(${tenantId}::uuid)`) as unknown as typeof found,
      ...await tx.execute(sql`SELECT seal_id::text, problem FROM audit_verify_seals(${tenantId}::uuid)`) as unknown as typeof found,
    ];
    tx.rollback();
  }).catch((err: unknown) => { if (!(err instanceof Error && /rollback/i.test(err.message))) throw err; });
  return found;
}

describe('the audit hash chain (BL-286)', () => {
  it('chains concurrent writes without a fork: gap-free, linked, version 2, and verified clean', async () => {
    await write(ctx.tenantId, 25);
    await write(undefined, 5);
    const rows = await chainOf(ctx.tenantId);
    expect(rows.map((r) => Number(r.chain_seq))).toEqual(rows.map((_, i) => i + 1));
    rows.forEach((r, i) => {
      expect(r.hash_version).toBe(2);
      expect(r.previous_record_hash).toBe(i === 0 ? null : rows[i - 1]!.record_hash);
    });
    const tenant = await ctx.app.audit.verifyChain(ctx.tenantId);
    expect(tenant).toMatchObject({ problems: [], head: { chainSeq: rows.length, recordHash: rows.at(-1)!.record_hash } });
    expect((await ctx.app.audit.verifyChain(null)).problems).toEqual([]);
  });

  it('overwrites whatever a writer supplies for the chain columns', async () => {
    const id = randomUUID();
    await ctx.db.execute(sql`
      INSERT INTO audit_record (id, tenant_id, entity_type, entity_id, action_type, actor_type, actor_id, chain_seq, previous_record_hash, record_hash, hash_version)
      VALUES (${id}::uuid, ${ctx.tenantId}::uuid, 'person', ${randomUUID()}::uuid, 'update', 'user', 'forger', 1, 'forged', 'forged', 1)`);
    const [row] = await ctx.db.execute(sql`SELECT chain_seq, record_hash, hash_version FROM audit_record WHERE id = ${id}::uuid`) as unknown as Row[];
    expect(Number(row!.chain_seq)).toBeGreaterThan(1);
    expect(row!.record_hash).not.toBe('forged');
    expect(row!.hash_version).toBe(2);
    expect((await ctx.app.audit.verifyChain(ctx.tenantId)).problems).toEqual([]);
  });

  it('finds an edited, a deleted and a re-linked row, by sequence', async () => {
    const t = ctx.tenantId;
    expect(await verifyAfter(t, `UPDATE audit_record SET after_value = '{"status":"x"}' WHERE tenant_id = '${t}' AND chain_seq = 3`))
      .toEqual([{ chain_seq: '3', problem: 'altered' }]);
    expect(await verifyAfter(t, `UPDATE audit_record SET reason_text = 'edited' WHERE tenant_id = '${t}' AND chain_seq = 4`))
      .toEqual([{ chain_seq: '4', problem: 'altered' }]);
    expect(await verifyAfter(t, `DELETE FROM audit_record WHERE tenant_id = '${t}' AND chain_seq = 5`))
      .toEqual([{ chain_seq: '6', problem: 'gap' }]);
    expect(await verifyAfter(t, `UPDATE audit_record SET previous_record_hash = 'x' WHERE tenant_id = '${t}' AND chain_seq = 7`))
      .toEqual([{ chain_seq: '7', problem: 'link' }]);
  });

  it('hashes every column: a new audit_record column must join the canonical form', async () => {
    const columns = (await ctx.db.execute(sql`
      SELECT column_name FROM information_schema.columns WHERE table_name = 'audit_record' AND column_name <> 'record_hash'`) as unknown as Array<{ column_name: string }>)
      .map((c) => c.column_name.replace(/_([a-z])/g, (_, ch: string) => ch.toUpperCase())).sort();
    const [row] = await ctx.db.execute(sql`SELECT audit_record_canonical(a)::jsonb AS c FROM audit_record a LIMIT 1`) as unknown as Array<{ c: Record<string, unknown> }>;
    expect(Object.keys(row!.c).sort()).toEqual(columns);
  });

  it('seals a range at its end, finds a changed attested row, and refuses a range not yet ended', async () => {
    const before = await chainOf(ctx.tenantId);
    const rangeEnd = new Date();
    await new Promise((r) => setTimeout(r, 20));
    await write(ctx.tenantId, 3);

    const res = await ctx.app.inject({
      method: 'POST', url: '/api/v1/audit-review/seal', headers: { authorization: `Bearer ${dpoJwt}` },
      payload: { rangeStart: '2020-01-01T00:00:00.000Z', rangeEnd: rangeEnd.toISOString() },
    });
    expect(res.statusCode, res.body).toBe(201);
    // The head at rangeEnd, not the newest row.
    expect(res.json()).toMatchObject({ lastChainSeq: before.length, lastRecordHash: before.at(-1)!.record_hash });
    expect((await ctx.app.audit.verifyChain(ctx.tenantId)).problems).toEqual([]);

    const sealId = res.json<{ sealId: string }>().sealId;
    const attested = before.length;
    const found = await verifyAfter(ctx.tenantId, `UPDATE audit_record SET actor_id = 'someone else' WHERE tenant_id = '${ctx.tenantId}' AND chain_seq = ${attested}`);
    expect(found).toEqual(expect.arrayContaining([{ chain_seq: String(attested), problem: 'altered' }, { seal_id: sealId, problem: 'row-altered' }]));
    expect(await verifyAfter(ctx.tenantId, `UPDATE audit_partition_seal SET range_end = now() WHERE id = '${sealId}'`))
      .toEqual([{ seal_id: sealId, problem: 'seal-altered' }]);

    const future = await ctx.app.inject({
      method: 'POST', url: '/api/v1/audit-review/seal', headers: { authorization: `Bearer ${dpoJwt}` },
      payload: { rangeStart: '2020-01-01T00:00:00.000Z', rangeEnd: new Date(Date.now() + 3_600_000).toISOString() },
    });
    expect(future.statusCode).toBe(422);
  });

  it('keeps seals append-only for the application role', async () => {
    const err = await ctx.app.db.execute(sql`DELETE FROM audit_partition_seal`).then(() => null, (e: unknown) => e);
    expect(String((err as { cause?: unknown })?.cause ?? err)).toMatch(/permission denied/);
  });

  it('the verifier checks every chain and anchors each head in the log', async () => {
    const lines: Array<{ obj: Record<string, unknown>; level: string }> = [];
    const log = { info: (obj: object) => lines.push({ obj: obj as Record<string, unknown>, level: 'info' }), error: (obj: object) => lines.push({ obj: obj as Record<string, unknown>, level: 'error' }) };
    const results = await verifyAuditChains(ctx.app.audit, [ctx.tenantId, ctx.secondTenantId], log);
    expect(results.map((r) => r.tenantId)).toEqual([null, ctx.tenantId, ctx.secondTenantId]);
    expect(results.every((r) => r.problems.length === 0)).toBe(true);
    const heads = lines.filter((l) => l.obj['event'] === 'audit.chain-head');
    expect(heads.map((h) => h.obj['chain'])).toEqual(['platform', ctx.tenantId, ctx.secondTenantId]);
    const tenantHead = (await chainOf(ctx.tenantId)).at(-1)!;
    expect(heads[1]!.obj).toMatchObject({ chainSeq: Number(tenantHead.chain_seq), recordHash: tenantHead.record_hash });
    expect(lines.some((l) => l.level === 'error')).toBe(false);
  });
});
