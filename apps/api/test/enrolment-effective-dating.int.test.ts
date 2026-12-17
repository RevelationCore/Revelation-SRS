import { pointInTimeWhere, enrolments } from '@revelation-srs/db';
import { and, eq, sql } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { startTestApp, type TestApp } from './helpers/test-app.js';

/**
 * ADR-037 Guard 3 (BL-212, BL-561 to BL-566, BL-568): effective-dated
 * enrolment changes are valid-time-split versions. A future change stays
 * pending and takes effect on the day through the scheduled-effect sweep; a
 * retrospective one keeps the earlier period; what was believed before is
 * never rewritten; a status change is refused underneath a later one; a
 * pending change can be rescinded; and the database refuses overlap and any
 * update but closing a version.
 */

let ctx: TestApp;
let registry: string;
let decider: string;
const DAY = 86_400_000;

beforeAll(async () => {
  ctx = await startTestApp();
  registry = await ctx.makeJwt({ sub: 'registry-ed-1', roles: ['registry-administrator'] });
  decider = await ctx.makeJwt({ sub: 'registry-ed-2', roles: ['registry-administrator'] });
}, 120_000);
afterAll(async () => { await ctx?.teardown(); });
afterEach(() => { vi.useRealTimers(); });

const call = (method: 'GET' | 'POST', url: string, jwt: string, payload?: Record<string, unknown>) =>
  ctx.app.inject({ method, url: `/api/v1${url}`, headers: { authorization: `Bearer ${jwt}` }, ...(payload ? { payload } : {}) });
const rows = async <T>(q: ReturnType<typeof sql>) => (await ctx.db.execute(q)) as unknown as T[];
const iso = (d: Date) => d.toISOString().slice(0, 10);
const svc = () => ctx.app.enrolmentService;

/** A student with an enrolment whose record began `daysAgo` days ago. */
async function enrolled(name: string, daysAgo = 0): Promise<{ personId: string; enrolmentId: string }> {
  const person = await call('POST', '/students', registry, { legalFirstName: name, legalFamilyName: 'Dated' });
  const personId = person.json<{ personId: string }>().personId;
  const res = await call('POST', '/enrolments', registry, { personId, modeOfStudyCode: 'full-time', academicYearOfEntry: '2026-27', startDate: '2026-09-21' });
  expect(res.statusCode, res.body).toBe(201);
  const enrolmentId = res.json<{ enrolmentId: string }>().enrolmentId;
  if (daysAgo > 0) {
    const from = new Date(Date.now() - daysAgo * DAY);
    await ctx.fixture(sql`UPDATE enrolment SET valid_from = ${from}, recorded_at = ${from} WHERE id = ${enrolmentId}::uuid`);
  }
  return { personId, enrolmentId };
}

const currentVersions = (enrolmentId: string) => rows<{ status_code: string; fee_status_code: string | null; valid_from: Date; valid_to: Date | null }>(sql`
  SELECT status_code, fee_status_code, valid_from, valid_to FROM enrolment WHERE id = ${enrolmentId}::uuid AND recorded_until IS NULL ORDER BY valid_from`);
const effects = (enrolmentId: string) => rows<{ change_kind: string; effective_at: Date; applied_at: Date | null; cancelled_at: Date | null }>(sql`
  SELECT change_kind, effective_at, applied_at, cancelled_at FROM scheduled_effect WHERE entity_id = ${enrolmentId}::uuid ORDER BY created_at`);
const statusEvents = (enrolmentId: string) => rows<{ valid_at: Date; payload: Record<string, unknown> }>(sql`
  SELECT valid_at, payload FROM event_outbox WHERE event_type = 'srs.student.status-changed' AND payload ->> 'enrolmentId' = ${enrolmentId}`);

describe('a future-dated change', () => {
  it('stays pending, is shown as pending, and takes effect on the day through the sweep', async () => {
    const s = await enrolled('Future');
    const from = new Date(Date.now() + 30 * DAY);
    await svc().transitionStatus(s.enrolmentId, ctx.tenantId, 'intermitting', from, 'registry-ed-1');

    expect((await svc().getEnrolment(s.enrolmentId, ctx.tenantId))!.statusCode).toBe('enrolled');
    const pending = await call('GET', `/enrolments/${s.enrolmentId}/pending-changes`, registry);
    expect(pending.statusCode, pending.body).toBe(200);
    expect(pending.json<Array<{ statusCode: string; changes: Record<string, unknown>; changeKind: string }>>()).toMatchObject([
      { statusCode: 'intermitting', changeKind: 'status', changes: { statusCode: { from: 'enrolled', to: 'intermitting' } } },
    ]);
    expect(await effects(s.enrolmentId)).toMatchObject([{ change_kind: 'status', applied_at: null }]);
    expect(await statusEvents(s.enrolmentId)).toHaveLength(0);
    // The sweep leaves it alone until the day.
    expect(await svc().applyDueEffects(ctx.tenantId)).toBe(0);

    vi.useFakeTimers({ toFake: ['Date'], now: from.getTime() + 60_000 });
    expect(await svc().applyDueEffects(ctx.tenantId)).toBeGreaterThanOrEqual(1);
    expect((await svc().getEnrolment(s.enrolmentId, ctx.tenantId))!.statusCode).toBe('intermitting');
    const [effect] = await effects(s.enrolmentId);
    expect(effect!.applied_at).not.toBeNull();
    const events = await statusEvents(s.enrolmentId);
    expect(events).toHaveLength(1);
    expect(new Date(events[0]!.valid_at).getTime()).toBe(from.getTime());
    expect(events[0]!.payload).toMatchObject({ previousStatus: 'enrolled', newStatus: 'intermitting' });
    // Applying again does nothing.
    expect(await svc().applyDueEffects(ctx.tenantId)).toBe(0);
    expect(await statusEvents(s.enrolmentId)).toHaveLength(1);
  });
});

describe('the SLC status-change trigger (BL-458)', () => {
  it('carries the date the change takes effect, not only the notification type', async () => {
    const person = await call('POST', '/students', registry, { legalFirstName: 'Slc', legalFamilyName: 'Dated' });
    const personId = person.json<{ personId: string }>().personId;
    const created = await call('POST', '/enrolments', registry, {
      personId, modeOfStudyCode: 'full-time', academicYearOfEntry: '2026-27', startDate: '2026-09-21', fundingSourceCode: 'slc', slcReference: 'SLC-EFF-458',
    });
    expect(created.statusCode, created.body).toBe(201);
    const enrolmentId = created.json<{ enrolmentId: string }>().enrolmentId;
    await ctx.fixture(sql`UPDATE enrolment SET valid_from = ${new Date(Date.now() - 60 * DAY)}, recorded_at = ${new Date(Date.now() - 60 * DAY)} WHERE id = ${enrolmentId}::uuid`);

    const from = new Date(Date.now() - 10 * DAY);
    await svc().transitionStatus(enrolmentId, ctx.tenantId, 'withdrawn', from, 'registry-ed-1');
    const triggers = await rows<{ payload_summary: Record<string, unknown> }>(sql`
      SELECT payload_summary FROM enrolment_downstream_trigger
      WHERE enrolment_id = ${enrolmentId}::uuid AND trigger_type_code = 'slc-confirmation' AND payload_summary ->> 'notificationType' = 'withdrawn'`);
    expect(triggers).toHaveLength(1);
    expect(triggers[0]!.payload_summary).toMatchObject({ slcReference: 'SLC-EFF-458', notificationType: 'withdrawn', effectiveFrom: iso(from) });
  });
});

describe('a retrospective change', () => {
  it('keeps the earlier period as currently recorded, applies its effects at once, and leaves the past belief unchanged', async () => {
    const s = await enrolled('Retro', 60);
    const believedAt = new Date();
    const before = await ctx.db.select().from(enrolments).where(and(eq(enrolments.id, s.enrolmentId as never),
      pointInTimeWhere(enrolments, { validAt: new Date(Date.now() - 20 * DAY), recordedAt: believedAt })));
    await new Promise((r) => setTimeout(r, 5));

    const from = new Date(Date.now() - 10 * DAY);
    await svc().transitionStatus(s.enrolmentId, ctx.tenantId, 'withdrawn', from, 'registry-ed-1');
    const versions = await currentVersions(s.enrolmentId);
    expect(versions.map((v) => [v.status_code, v.valid_to === null])).toEqual([['enrolled', false], ['withdrawn', true]]);
    expect(new Date(versions[0]!.valid_to!).getTime()).toBe(from.getTime());
    expect((await svc().getEnrolment(s.enrolmentId, ctx.tenantId))!.statusCode).toBe('withdrawn');
    expect((await svc().getEnrolment(s.enrolmentId, ctx.tenantId, new Date(Date.now() - 20 * DAY)))!.statusCode).toBe('enrolled');
    expect((await effects(s.enrolmentId))[0]!.applied_at).not.toBeNull();
    const [event] = await statusEvents(s.enrolmentId);
    expect(new Date(event!.valid_at).getTime()).toBe(from.getTime());

    // As at a transaction time before the change: exactly what was believed then.
    const after = await ctx.db.select().from(enrolments).where(and(eq(enrolments.id, s.enrolmentId as never),
      pointInTimeWhere(enrolments, { validAt: new Date(Date.now() - 20 * DAY), recordedAt: believedAt })));
    expect(after.map((r) => [r.versionId, r.statusCode, r.validTo])).toEqual(before.map((r) => [r.versionId, r.statusCode, r.validTo]));
    expect(after[0]!.validTo).toBeNull();
  });

  it('refuses a date before the record begins', async () => {
    const s = await enrolled('TooEarly');
    await expect(svc().transitionStatus(s.enrolmentId, ctx.tenantId, 'withdrawn', new Date(Date.now() - 400 * DAY), 'registry-ed-1'))
      .rejects.toMatchObject({ code: 'validation-error' });
  });
});

describe('ordering, patch-through and rescinding', () => {
  it('refuses a status change underneath a later one (409), patches a fee status through both, and rescinds back to one version', async () => {
    const s = await enrolled('Order', 5);
    const later = new Date(Date.now() + 40 * DAY);
    await svc().transitionStatus(s.enrolmentId, ctx.tenantId, 'withdrawn', later, 'registry-ed-1');
    await expect(svc().transitionStatus(s.enrolmentId, ctx.tenantId, 'intermitting', new Date(Date.now() + 10 * DAY), 'registry-ed-1'))
      .rejects.toMatchObject({ code: 'later-change-pending', statusCode: 409 });

    await svc().setFeeStatus(ctx.tenantId, s.enrolmentId, 'overseas', 'registry-ed-1');
    const patched = await currentVersions(s.enrolmentId);
    expect(patched.map((v) => v.status_code)).toEqual(['enrolled', 'enrolled', 'withdrawn']);
    expect(patched.slice(1).every((v) => v.fee_status_code === 'overseas')).toBe(true);

    await svc().rescindPendingChange(ctx.tenantId, s.enrolmentId, later, 'registry-ed-2', 'Student decided to stay');
    const merged = await currentVersions(s.enrolmentId);
    expect(merged.map((v) => [v.status_code, v.fee_status_code, v.valid_to])).toEqual([['enrolled', null, merged[0]!.valid_to], ['enrolled', 'overseas', null]]);
    expect((await effects(s.enrolmentId)).find((e) => e.change_kind === 'status')!.cancelled_at).not.toBeNull();
    expect(await call('GET', `/enrolments/${s.enrolmentId}/pending-changes`, registry).then((r) => r.json<unknown[]>())).toEqual([]);
  });

  it('two concurrent changes never record overlapping versions', async () => {
    const s = await enrolled('Race', 5);
    const results = await Promise.allSettled([
      svc().transitionStatus(s.enrolmentId, ctx.tenantId, 'intermitting', new Date(Date.now() + 20 * DAY), 'registry-ed-1'),
      svc().transitionStatus(s.enrolmentId, ctx.tenantId, 'withdrawn', new Date(Date.now() + 10 * DAY), 'registry-ed-1'),
    ]);
    expect(results.some((r) => r.status === 'fulfilled')).toBe(true);
    const [overlap] = await rows<{ n: number }>(sql`
      SELECT count(*)::int AS n FROM enrolment a JOIN enrolment b ON a.id = b.id AND a.version_id < b.version_id
      WHERE a.id = ${s.enrolmentId}::uuid AND a.recorded_until IS NULL AND b.recorded_until IS NULL
        AND tstzrange(a.valid_from, a.valid_to) && tstzrange(b.valid_from, b.valid_to)`);
    expect(overlap!.n).toBe(0);
  });
});

describe('the database guards', () => {
  it('the application role cannot update an enrolment version other than to close it', async () => {
    const s = await enrolled('Direct');
    const asApp = (q: ReturnType<typeof sql>) => ctx.db.transaction(async (tx) => {
      await tx.execute(sql`SET LOCAL ROLE srs_app`);
      await tx.execute(sql`SELECT set_config('app.current_tenant_id', ${ctx.tenantId}, true)`);
      await tx.execute(q);
    }).catch((e: Error & { cause?: unknown }) => { throw e.cause instanceof Error ? e.cause : e; });
    await expect(asApp(sql`UPDATE enrolment SET status_code = 'withdrawn' WHERE id = ${s.enrolmentId}::uuid`)).rejects.toThrow(/bitemporal/);
    await expect(asApp(sql`UPDATE enrolment SET valid_to = now() + interval '1 day' WHERE id = ${s.enrolmentId}::uuid`)).rejects.toThrow(/bitemporal/);
  });
});

describe('through a status case', () => {
  const openInterruption = async (enrolmentId: string, effective: string, back: string) => {
    const res = await call('POST', `/enrolments/${enrolmentId}/status-cases`, registry, {
      caseTypeCode: 'interruption', reasonCategoryCode: 'health', requestedEffectiveDate: effective, expectedReturnDate: back,
    });
    expect(res.statusCode, res.body).toBe(201);
    return res.json<{ statusCaseId: string }>().statusCaseId;
  };

  it('refuses a date beyond statusCase.futureLimitDays, starts the date at local midnight, and can rescind before the day', async () => {
    const s = await enrolled('Case', 3);
    const tooFar = iso(new Date(Date.now() + 400 * DAY));
    const far = await openInterruption(s.enrolmentId, tooFar, iso(new Date(Date.now() + 500 * DAY)));
    const refused = await call('POST', `/status-cases/${far}/decision`, decider, { decisionCode: 'approved', lastAttendanceDate: '2020-01-01', reason: 'ok', studentReason: 'As discussed with you.' });
    expect(refused.statusCode).toBe(422);
    expect(refused.body).toMatch(/futureLimitDays/);
    await call('POST', `/status-cases/${far}/withdrawal`, registry);

    // A summer date: 00:00 in London is 23:00 UTC the day before.
    const effective = `${new Date(Date.now() + 200 * DAY).getUTCFullYear()}-07-01`;
    const target = new Date(`${effective}T00:00:00Z`);
    if (target.getTime() - Date.now() > 360 * DAY) target.setUTCFullYear(target.getUTCFullYear() - 1);
    const date = iso(target.getTime() < Date.now() ? new Date(`${target.getUTCFullYear() + 1}-07-01T00:00:00Z`) : target);
    const id = await openInterruption(s.enrolmentId, date, `${Number(date.slice(0, 4)) + 1}-01-10`);
    const approved = await call('POST', `/status-cases/${id}/decision`, decider, { decisionCode: 'approved', lastAttendanceDate: '2020-01-01', reason: 'Health', studentReason: 'As discussed with you.' });
    expect(approved.statusCode, approved.body).toBe(200);
    const versions = await currentVersions(s.enrolmentId);
    const pending = versions.find((v) => v.status_code === 'intermitting')!;
    expect(new Date(pending.valid_from).toISOString()).toBe(new Date(`${date}T00:00:00+01:00`).toISOString());
    expect((await svc().getEnrolment(s.enrolmentId, ctx.tenantId))!.statusCode).toBe('enrolled');

    const rescinded = await call('POST', `/status-cases/${id}/rescission`, decider, { reason: 'Recovered before the date' });
    expect(rescinded.statusCode, rescinded.body).toBe(200);
    expect(rescinded.json()).toMatchObject({ statusCode: 'rescinded', rescindReason: 'Recovered before the date' });
    expect((await currentVersions(s.enrolmentId)).map((v) => v.status_code)).toEqual(['enrolled']);
  });
});
