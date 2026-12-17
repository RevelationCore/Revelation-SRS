/**
 * BL-240 (adjustments pre-review F7, ADR-034 item 4): a review reaches what
 * was sent to the SRS. A modified outcome records its replacement and then
 * withdraws the old adjustment as superseded; a confirmed one sends nothing;
 * a rejection or closure withdraws it; an approval never delivered is
 * cancelled. Approved adjustments carry a review date and a due list.
 */
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { withWellbeingTenantContext } from '../src/db/client.js';
import { upsertProjection } from '../src/repositories/projection-repository.js';
import type {
  SrsAdjustmentClient,
  SubmitAdjustmentInput,
  SubmitAdjustmentResult,
  WithdrawAdjustmentInput,
} from '../src/srs/srs-adjustment-client.js';

import { startTestApp, type TestWellbeingApp } from './helpers/test-db.js';

const PERSON_ID    = '24024024-0000-0000-0000-000000000001';
const ENROLMENT_ID = '24024024-0000-0000-0000-000000000010';

class SwitchableSrsClient implements SrsAdjustmentClient {
  failing = false;
  submissions: SubmitAdjustmentInput[] = [];
  withdrawals: WithdrawAdjustmentInput[] = [];
  calls: string[] = [];

  // eslint-disable-next-line @typescript-eslint/require-await
  async submitAdjustment(input: SubmitAdjustmentInput): Promise<SubmitAdjustmentResult> {
    this.calls.push(`record:${input.idempotencyKey}`);
    if (this.failing) throw new Error('SRS unavailable (simulated)');
    this.submissions.push(input);
    return { adjustmentId: `core-${input.idempotencyKey}` };
  }

  // eslint-disable-next-line @typescript-eslint/require-await
  async withdrawAdjustment(input: WithdrawAdjustmentInput): Promise<{ adjustmentId: string }> {
    this.calls.push(`withdraw:${input.adjustmentId}`);
    if (this.failing) throw new Error('SRS unavailable (simulated)');
    this.withdrawals.push(input);
    return { adjustmentId: input.adjustmentId };
  }

  // BL-241: acceptance before the hand-off has its own tests (adjustment-offer.int.test.ts).
  // eslint-disable-next-line @typescript-eslint/require-await
  async isAssessmentAffecting(): Promise<boolean | 'unknown-type' | null> { return false; }
}

let ctx: TestWellbeingApp;
let srs: SwitchableSrsClient;
let staffJwt: string;
let panelJwt: string;
let wellbeingCaseId: string;
let disabilityCaseId: string;

const terms = (over: Record<string, unknown> = {}) => ({
  enrolmentId:           ENROLMENT_ID,
  adjustmentTypeCode:    'extra-time',
  scopeCode:             'all',
  recommendedAdjustment: '25% extra time',
  validFrom:             '2026-09-01',
  amount:                { value: 25, unitCode: 'percent-of-duration' },
  ...over,
});

async function post(url: string, jwt: string, payload?: Record<string, unknown>) {
  return ctx.app.inject({ method: 'POST', url, headers: { authorization: `Bearer ${jwt}` }, ...(payload ? { payload } : {}) });
}

/** A case through a recommending assessment, ready to approve. */
async function assessedCase(): Promise<string> {
  const res = await post('/api/v1/adjustment-cases', staffJwt, {
    wellbeingCaseId, disabilitySupportCaseId: disabilityCaseId, personId: PERSON_ID, adjustmentTypeCode: 'exam-time',
  });
  expect(res.statusCode).toBe(201);
  const id = res.json<{ id: string }>().id;
  expect((await post(`/api/v1/adjustment-cases/${id}/start-assessment`, staffJwt)).statusCode).toBe(204);
  const a = await post(`/api/v1/adjustment-cases/${id}/assessments`, staffJwt, { assessedAt: '2026-08-01T10:00:00Z', outcomeCode: 'recommended' });
  expect(a.statusCode).toBe(201);
  return id;
}

async function approvedCase(over: Record<string, unknown> = {}): Promise<{ caseId: string; adjustmentId: string }> {
  const caseId = await assessedCase();
  const res = await post(`/api/v1/adjustment-cases/${caseId}/approve`, panelJwt, terms(over));
  expect(res.statusCode, res.body).toBe(202);
  return { caseId, adjustmentId: res.json<{ adjustmentId: string }>().adjustmentId };
}

async function outbox(caseId: string) {
  const r = await ctx.db.execute(sql`
      SELECT handoff_kind_code AS kind, status_code AS status, idempotency_key AS key,
             target_adjustment_id AS target, withdrawal_reason_code AS reason
      FROM wellbeing.srs_handoff_outbox WHERE adjustment_case_id = ${caseId}::uuid
      ORDER BY created_at, handoff_kind_code`);
  return [...r] as unknown as { kind: string; status: string; key: string; target: string | null; reason: string | null }[];
}

async function caseOf(caseId: string) {
  const res = await ctx.app.inject({ method: 'GET', url: `/api/v1/adjustment-cases/${caseId}`, headers: { authorization: `Bearer ${staffJwt}` } });
  return res.json<{ statusCode: string; srsApplicationRef: string | null; reviewDate: string | null }>();
}

beforeAll(async () => {
  srs = new SwitchableSrsClient();
  ctx = await startTestApp({ srsAdjustmentClient: srs });
  staffJwt = ctx.makeJwt();
  panelJwt = ctx.makeJwt({ sub: 'panel-chair-240', roles: ['wellbeing-panel-chair'] });

  await withWellbeingTenantContext(ctx.db, ctx.tenantId, (tx) => upsertProjection(tx, ctx.tenantId, PERSON_ID, {
    activeEnrolmentIds: [ENROLMENT_ID], activeModuleCodes: ['CS101'], enrolmentStatus: 'active',
  }));
  const dc = await post('/api/v1/disability-cases', staffJwt, { personId: PERSON_ID, supportTypeCode: 'dsa', dsaAwardRef: 'DSA-BL-240' });
  expect(dc.statusCode).toBe(201);
  ({ wellbeingCaseId, id: disabilityCaseId } = dc.json<{ id: string; wellbeingCaseId: string }>());
}, 120_000);

afterAll(async () => {
  await ctx.teardown();
});

describe('BL-240 — a review that modifies the outcome', () => {
  it('records the replacement first, then withdraws the old adjustment as superseded', async () => {
    const { caseId, adjustmentId: first } = await approvedCase();
    expect((await post(`/api/v1/adjustment-cases/${caseId}/request-review`, staffJwt)).statusCode).toBe(204);

    const res = await post(`/api/v1/adjustment-cases/${caseId}/approve`, panelJwt, terms({ amount: { value: 50, unitCode: 'percent-of-duration' } }));
    expect(res.statusCode, res.body).toBe(202);
    const second = res.json<{ adjustmentId: string }>().adjustmentId;
    expect(second).not.toBe(first);

    expect(srs.calls.slice(-2)).toEqual([`record:adj-handoff-${caseId}-r2`, `withdraw:${first}`]);
    expect(srs.withdrawals.at(-1)).toMatchObject({
      adjustmentId: first, sourceCaseId: caseId, withdrawalReasonCode: 'superseded', replacementAdjustmentId: second, personId: PERSON_ID,
    });
    expect((await caseOf(caseId)).srsApplicationRef).toBe(second);
    expect((await outbox(caseId)).map((r) => [r.kind, r.status])).toEqual([['record', 'sent'], ['record', 'sent'], ['withdraw', 'sent']]);
  });

  it('a review that confirms the same terms sends nothing and moves the review date', async () => {
    const { caseId, adjustmentId } = await approvedCase({ reviewDate: '2027-01-15' });
    expect((await caseOf(caseId)).reviewDate).toBe('2027-01-15');
    const calls = srs.calls.length;

    expect((await post(`/api/v1/adjustment-cases/${caseId}/request-review`, staffJwt)).statusCode).toBe(204);
    const res = await post(`/api/v1/adjustment-cases/${caseId}/approve`, panelJwt, terms({ reviewDate: '2027-07-15' }));
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ status: 'already_sent', adjustmentId });
    expect(srs.calls.length).toBe(calls);
    expect(await caseOf(caseId)).toMatchObject({ statusCode: 'approved', srsApplicationRef: adjustmentId, reviewDate: '2027-07-15' });
    expect((await outbox(caseId)).length).toBe(1);
  });

  it('when the SRS is down, the withdrawal waits for its replacement, and the retry sends both in order', async () => {
    const { caseId, adjustmentId: first } = await approvedCase();
    expect((await post(`/api/v1/adjustment-cases/${caseId}/request-review`, staffJwt)).statusCode).toBe(204);

    srs.failing = true;
    const failed = await post(`/api/v1/adjustment-cases/${caseId}/approve`, panelJwt, terms({ scopeCode: 'exams-only' }));
    expect(failed.statusCode).toBe(502);
    // Only the record was tried: the withdrawal never overtakes it.
    expect(srs.calls.at(-1)).toBe(`record:adj-handoff-${caseId}-r2`);
    expect((await outbox(caseId)).map((r) => [r.kind, r.status])).toEqual([['record', 'sent'], ['record', 'failed'], ['withdraw', 'pending']]);
    // The old adjustment still stands in the SRS meanwhile.
    expect((await caseOf(caseId)).srsApplicationRef).toBe(first);

    srs.failing = false;
    const retry = await post(`/api/v1/adjustment-cases/${caseId}/handoffs/delivery`, panelJwt);
    expect(retry.statusCode).toBe(202);
    const second = retry.json<{ adjustmentId: string }>().adjustmentId;
    expect(srs.withdrawals.at(-1)).toMatchObject({ adjustmentId: first, replacementAdjustmentId: second, withdrawalReasonCode: 'superseded' });
    expect((await outbox(caseId)).every((r) => r.status === 'sent')).toBe(true);
  });
});

describe('BL-240 — a rejection or closure ends the adjustment in the SRS', () => {
  it('rejecting on review withdraws it with the reason given; closing afterwards sends nothing more', async () => {
    const { caseId, adjustmentId } = await approvedCase();
    expect((await post(`/api/v1/adjustment-cases/${caseId}/request-review`, staffJwt)).statusCode).toBe(204);

    const res = await post(`/api/v1/adjustment-cases/${caseId}/reject`, panelJwt, { rationale: 'Student no longer wants it', withdrawalReasonCode: 'student-request' });
    expect(res.statusCode).toBe(202);
    expect(srs.withdrawals.at(-1)).toMatchObject({ adjustmentId, withdrawalReasonCode: 'student-request', sourceCaseId: caseId });
    expect(srs.withdrawals.at(-1)?.replacementAdjustmentId).toBeUndefined();

    const calls = srs.calls.length;
    expect((await post(`/api/v1/adjustment-cases/${caseId}/close`, staffJwt)).statusCode).toBe(204);
    expect(srs.calls.length).toBe(calls);
  });

  it('closing an approved case withdraws its adjustment as no longer needed', async () => {
    const { caseId, adjustmentId } = await approvedCase();
    const res = await post(`/api/v1/adjustment-cases/${caseId}/close`, staffJwt);
    expect(res.statusCode).toBe(202);
    expect(srs.withdrawals.at(-1)).toMatchObject({ adjustmentId, withdrawalReasonCode: 'no-longer-needed' });
    expect((await outbox(caseId)).at(-1)).toMatchObject({ kind: 'withdraw', status: 'sent', target: adjustmentId, reason: 'no-longer-needed', key: `adj-withdraw-${caseId}-${adjustmentId}` });
  });

  it('closing with the student-request reason passes it on', async () => {
    const { caseId, adjustmentId } = await approvedCase();
    const res = await post(`/api/v1/adjustment-cases/${caseId}/close?withdrawalReasonCode=student-request`, staffJwt);
    expect(res.statusCode).toBe(202);
    expect(srs.withdrawals.at(-1)).toMatchObject({ adjustmentId, withdrawalReasonCode: 'student-request' });
  });

  it('superseded is not a reason a rejection may give', async () => {
    const { caseId } = await approvedCase();
    await post(`/api/v1/adjustment-cases/${caseId}/request-review`, staffJwt);
    const res = await post(`/api/v1/adjustment-cases/${caseId}/reject`, panelJwt, { rationale: 'x', withdrawalReasonCode: 'superseded' });
    expect(res.statusCode).toBe(400);
  });

  it('an approval the SRS never received is cancelled, not sent, when the case is closed', async () => {
    const caseId = await assessedCase();
    srs.failing = true;
    expect((await post(`/api/v1/adjustment-cases/${caseId}/approve`, panelJwt, terms())).statusCode).toBe(502);
    srs.failing = false;
    const calls = srs.calls.length;

    expect((await post(`/api/v1/adjustment-cases/${caseId}/close`, staffJwt)).statusCode).toBe(204);
    expect(await outbox(caseId)).toEqual([expect.objectContaining({ kind: 'record', status: 'cancelled' })]);
    expect((await post(`/api/v1/adjustment-cases/${caseId}/handoffs/delivery`, panelJwt)).statusCode).toBe(202);
    expect(srs.calls.length).toBe(calls);
  });
});

describe('BL-240 — review dates', () => {
  it('lists approved adjustments due for review within the window, soonest first', async () => {
    const soon  = new Date(Date.now() + 10 * 86_400_000).toISOString().slice(0, 10);
    const later = new Date(Date.now() + 90 * 86_400_000).toISOString().slice(0, 10);
    const { caseId: dueSoon } = await approvedCase({ reviewDate: soon });
    const { caseId: dueLater } = await approvedCase({ reviewDate: later });

    const list = async (q: string) => {
      const res = await ctx.app.inject({ method: 'GET', url: `/api/v1/adjustment-cases/due-for-review${q}`, headers: { authorization: `Bearer ${staffJwt}` } });
      expect(res.statusCode).toBe(200);
      return res.json<{ items: { id: string }[] }>().items.map((c) => c.id);
    };
    expect(await list('')).toContain(dueSoon);
    expect(await list('')).not.toContain(dueLater);
    expect(await list('?withinDays=0')).not.toContain(dueSoon);
    const wide = await list('?withinDays=120');
    expect(wide.indexOf(dueSoon)).toBeLessThan(wide.indexOf(dueLater));
  });

  it('refuses a review date before the adjustment starts', async () => {
    const caseId = await assessedCase();
    const res = await post(`/api/v1/adjustment-cases/${caseId}/approve`, panelJwt, terms({ reviewDate: '2026-08-01' }));
    expect(res.statusCode).toBe(422);
  });

  it('a student cannot read the due list', async () => {
    const res = await ctx.app.inject({
      method: 'GET', url: '/api/v1/adjustment-cases/due-for-review',
      headers: { authorization: `Bearer ${ctx.makeJwt({ sub: 'stu', roles: ['student'], srsPersonId: PERSON_ID })}` },
    });
    expect(res.statusCode).toBe(403);
  });
});
