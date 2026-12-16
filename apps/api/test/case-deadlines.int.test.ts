/**
 * ADR-039 Guard 3 and ADR-041 (BL-581): case deadlines, as the application
 * role. A deadline is set, moved and closed in its case's transaction; the
 * sweep warns once, marks a missed deadline once (recording the escalation
 * role and publishing srs.case.deadline-missed through the outbox), acts
 * once with two sweeps at once, writes no notification or task, and changes
 * no case. The rows are the staff queue, scoped by role.
 */
import { randomUUID } from 'node:crypto';

import { withTenantContext } from '@revelation-srs/db';
import { EVENT_TYPES } from '@revelation-srs/domain';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import type { CaseDeadlineService, SetDeadlineInput } from '../src/platform/cases/case-deadline-service.js';

import { startTestApp, type TestApp } from './helpers/test-app.js';

let ctx: TestApp;
let deadlines: CaseDeadlineService;
const DAY = 24 * 60 * 60 * 1000;
const TYPE = 'restriction-statutory-release';

beforeAll(async () => {
  ctx = await startTestApp();
  deadlines = ctx.app.caseDeadlineService;
}, 120_000);
afterAll(async () => { await ctx?.teardown(); });
beforeEach(async () => {
  await ctx.db.execute(sql`DELETE FROM case_deadline`);
  await ctx.db.execute(sql`DELETE FROM event_outbox`);
});

const input = (over: Partial<SetDeadlineInput> = {}): SetDeadlineInput => ({
  tenantId: ctx.tenantId, subjectType: 'person', subjectId: randomUUID(), processId: 'BP-08-004',
  deadlineTypeCode: TYPE, dueAt: new Date(Date.now() + 10 * DAY), ownerRoleCode: 'dpo', actorId: 'dpo-1', ...over,
});
const set = (over: Partial<SetDeadlineInput> = {}) => withTenantContext(ctx.app.db, ctx.tenantId, (tx) => deadlines.set(tx, input(over)));
const row = async (id: string) => ((await ctx.db.execute(sql`SELECT * FROM case_deadline WHERE id = ${id}::uuid`)) as unknown as Array<Record<string, unknown>>)[0]!;
const count = async (q: ReturnType<typeof sql>) => ((await ctx.db.execute(q)) as unknown as Array<{ n: number }>)[0]!.n;
const missedEvents = () => count(sql`SELECT count(*)::int AS n FROM event_outbox WHERE event_type = ${EVENT_TYPES.CASE_DEADLINE_MISSED}`);
const call = async (url: string, roles: string[], sub = `user-${roles[0]}`) =>
  ctx.app.inject({ method: 'GET', url: `/api/v1${url}`, headers: { authorization: `Bearer ${await ctx.makeJwt({ sub, roles })}` } });

describe('case deadlines (ADR-039, ADR-041, BL-581)', () => {
  it('a deadline set in a case transaction that rolls back leaves no row', async () => {
    await expect(withTenantContext(ctx.app.db, ctx.tenantId, async (tx) => {
      await deadlines.set(tx, input());
      throw new Error('the case change failed');
    })).rejects.toThrow(/case change failed/);
    expect(await count(sql`SELECT count(*)::int AS n FROM case_deadline`)).toBe(0);
  });

  it('refuses an owner role that is not a role, and a type that is not a case deadline type', async () => {
    await expect(set({ ownerRoleCode: 'data-protection' })).rejects.toThrow(/not a role/);
    await expect(set({ deadlineTypeCode: 'no-such-type' })).rejects.toThrow(/not a case deadline type/);
  });

  it('warns once at warn_at, and at due_at marks it missed once, records the escalation role and publishes one event; nothing else is written', async () => {
    const before = {
      notifications: await count(sql`SELECT count(*)::int AS n FROM notification`),
      tasks: await count(sql`SELECT count(*)::int AS n FROM workflow_task`),
      cases: await count(sql`SELECT count(*)::int AS n FROM business_case`),
      caseHash: ((await ctx.db.execute(sql`SELECT md5(coalesce(string_agg(t::text, '' ORDER BY id), '')) AS h FROM business_case t`)) as unknown as Array<{ h: string }>)[0]!.h,
    };
    // Two working days' warning (the type's metadata): due tomorrow is already in its warning window.
    const soon = await set({ dueAt: new Date(Date.now() + DAY) });
    expect((await row(soon))['warn_at']).not.toBeNull();
    expect(await deadlines.sweep()).toEqual({ warned: 1, missed: 0 });
    expect(await deadlines.sweep()).toEqual({ warned: 0, missed: 0 });
    expect((await row(soon))['warned_at']).not.toBeNull();

    const late = await set({ dueAt: new Date(Date.now() - 1000) });
    expect(await deadlines.sweep()).toEqual({ warned: 0, missed: 1 });
    expect(await deadlines.sweep()).toEqual({ warned: 0, missed: 0 });
    const missed = await row(late);
    // A deadline already past is not warned: the miss takes it.
    expect(missed).toMatchObject({ status_code: 'missed', warned_at: null, escalated_to_role_code: 'regulatory-officer' }); // SME-76 (BL-728)
    expect(await missedEvents()).toBe(1);
    const [event] = (await ctx.db.execute(sql`SELECT payload, partition_key FROM event_outbox WHERE event_type = ${EVENT_TYPES.CASE_DEADLINE_MISSED}`)) as unknown as Array<{ payload: Record<string, unknown>; partition_key: string }>;
    expect(event!.payload).toMatchObject({ deadlineId: late, statutory: true, deadlineTypeCode: TYPE, ownerRoleCode: 'dpo', escalatedToRoleCode: 'regulatory-officer' });
    expect(event!.partition_key).toBe(missed['subject_id']);

    expect(await count(sql`SELECT count(*)::int AS n FROM notification`)).toBe(before.notifications);
    expect(await count(sql`SELECT count(*)::int AS n FROM workflow_task`)).toBe(before.tasks);
    expect(await count(sql`SELECT count(*)::int AS n FROM business_case`)).toBe(before.cases);
    expect(((await ctx.db.execute(sql`SELECT md5(coalesce(string_agg(t::text, '' ORDER BY id), '')) AS h FROM business_case t`)) as unknown as Array<{ h: string }>)[0]!.h).toBe(before.caseHash);
  });

  it('two sweeps at once act once', async () => {
    for (let i = 0; i < 20; i++) await set({ dueAt: new Date(Date.now() - 1000) });
    const [a, b] = await Promise.all([deadlines.sweep(), deadlines.sweep()]);
    while ((await deadlines.sweep()).missed > 0) { /* any left by a skipped lock */ }
    expect(a.missed + b.missed).toBeLessThanOrEqual(20);
    expect(await count(sql`SELECT count(*)::int AS n FROM case_deadline WHERE status_code = 'missed'`)).toBe(20);
    expect(await missedEvents()).toBe(20);
  });

  it('meeting the deadline in the case transaction stops the sweep; a late met keeps missed_at; moving a missed deadline reopens it', async () => {
    const met = await set({ dueAt: new Date(Date.now() + 1000) });
    await withTenantContext(ctx.app.db, ctx.tenantId, (tx) => deadlines.close(tx, ctx.tenantId, met, 'met', 'dpo-1'));
    await new Promise((r) => setTimeout(r, 1100));
    expect(await deadlines.sweep()).toEqual({ warned: 0, missed: 0 });
    expect(await row(met)).toMatchObject({ status_code: 'met', missed_at: null, closed_by: 'dpo-1' });

    const late = await set({ dueAt: new Date(Date.now() - 1000) });
    await deadlines.sweep();
    await withTenantContext(ctx.app.db, ctx.tenantId, (tx) => deadlines.close(tx, ctx.tenantId, late, 'met', 'dpo-1'));
    expect(await row(late)).toMatchObject({ status_code: 'met' });
    expect((await row(late))['missed_at']).not.toBeNull();

    const extended = await set({ dueAt: new Date(Date.now() - 1000) });
    await deadlines.sweep();
    await withTenantContext(ctx.app.db, ctx.tenantId, (tx) => deadlines.move(tx, ctx.tenantId, extended, new Date(Date.now() + 30 * DAY), 'dpo-1'));
    expect(await row(extended)).toMatchObject({ status_code: 'open', missed_at: null, warned_at: null, escalated_to_role_code: null });
  });

  it('the queue: the owner role sees its rows, the escalation role only once missed, a named owner only their own; all needs its permission', async () => {
    const warned = await set({ dueAt: new Date(Date.now() + DAY) });
    const missed = await set({ dueAt: new Date(Date.now() - 1000) });
    const named = await set({ ownerActorId: 'dpo-2' });
    const later = await set();
    await deadlines.sweep();

    const ids = async (url: string, roles: string[], sub?: string) => { const r = await call(url, roles, sub); expect(r.statusCode, r.body).toBe(200); return r.json<{ items: Array<{ id: string }> }>().items.map((i) => i.id); };
    expect(await ids('/case-deadlines', ['dpo'], 'dpo-1')).toEqual([missed, warned, later]);
    expect(await ids('/case-deadlines', ['dpo'], 'dpo-2')).toEqual([missed, warned, named, later].sort(byDue(await dueMap())));
    expect(await ids('/case-deadlines?scope=team', ['dpo'], 'dpo-1')).toHaveLength(4);
    expect(await ids('/case-deadlines?attention=true', ['dpo'], 'dpo-1')).toEqual([missed, warned]);
    // SME-76 (BL-728): a miss escalates to the regulatory officer, which needs no other permission to see it.
    expect(await ids('/case-deadlines', ['regulatory-officer'])).toEqual([missed]);
    expect(await ids('/case-deadlines', ['tenant-administrator'])).toEqual([]);
    expect(await ids('/case-deadlines', ['registry-administrator'])).toEqual([]);
    expect(await ids('/case-deadlines?scope=all', ['registry-administrator'])).toHaveLength(4);
    expect((await call('/case-deadlines?scope=all', ['regulatory-officer'])).statusCode).toBe(403);
    expect((await call('/case-deadlines', ['student'])).statusCode).toBe(403);

    expect((await call('/case-deadlines/attention-count', ['dpo'], 'dpo-1')).json()).toEqual({ count: 2, missed: 1 });
    expect((await call('/case-deadlines/attention-count', ['regulatory-officer'])).json()).toEqual({ count: 1, missed: 1 });

    // Pages in due order.
    const first = (await call('/case-deadlines?limit=2', ['dpo'], 'dpo-1')).json<{ items: Array<{ id: string }>; nextCursor: string }>();
    expect(first.items.map((i) => i.id)).toEqual([missed, warned]);
    const second = (await call(`/case-deadlines?limit=2&cursor=${encodeURIComponent(first.nextCursor)}`, ['dpo'], 'dpo-1')).json<{ items: Array<{ id: string }>; nextCursor: string | null }>();
    expect(second).toEqual({ items: [expect.objectContaining({ id: later })], nextCursor: null });
  });
});

async function dueMap(): Promise<Map<string, number>> {
  const rows = (await ctx.db.execute(sql`SELECT id::text, due_at FROM case_deadline`)) as unknown as Array<{ id: string; due_at: string | Date }>;
  return new Map(rows.map((r) => [r.id, new Date(r.due_at).getTime()]));
}
const byDue = (due: Map<string, number>) => (a: string, b: string) => due.get(a)! - due.get(b)!;
