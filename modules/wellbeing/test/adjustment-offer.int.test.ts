/**
 * BL-241 (SME-43, adjustments pre-review F8): an approved adjustment is an
 * offer the student answers. An assessment-affecting type (exam
 * arrangements) is held until they accept, with their agreement to share it;
 * declining it sends nothing and keeps any earlier adjustment. Any other
 * type is sent at once, and a decline withdraws it at their request; left
 * unanswered past the period it is deemed accepted, unless a
 * no-automated-decision or processing-paused restriction stops that
 * (ADR-040, site adjustments.deemed-acceptance). The student may ask for a
 * review of their own case.
 */
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { withWellbeingTenantContext } from '../src/db/client.js';
import { upsertProjection } from '../src/repositories/projection-repository.js';
import { SrsAdjustmentStubClient } from '../src/srs/srs-adjustment-client.js';

import { startTestApp, type TestWellbeingApp } from './helpers/test-db.js';

const PERSON_ID    = '24124124-0000-0000-0000-000000000001';
const OTHER_ID     = '24124124-0000-0000-0000-000000000002';
const ENROLMENT_ID = '24124124-0000-0000-0000-000000000010';

let ctx: TestWellbeingApp;
let srs: SrsAdjustmentStubClient;
let staffJwt: string;
let panelJwt: string;
let studentJwt: string;
let wellbeingCaseId: string;
let disabilityCaseId: string;

const post = (url: string, jwt: string, payload?: Record<string, unknown>) =>
  ctx.app.inject({ method: 'POST', url, headers: { authorization: `Bearer ${jwt}` }, ...(payload ? { payload } : {}) });

interface Offer { offerId: string; adjustmentTypeCode: string; assessmentAffecting: boolean; respondBy: string | null; responseCode: string | null; shareAgreed: boolean | null }
const caseOf = async (caseId: string, jwt = staffJwt) =>
  (await ctx.app.inject({ method: 'GET', url: `/api/v1/adjustment-cases/${caseId}`, headers: { authorization: `Bearer ${jwt}` } }))
    .json<{ statusCode: string; srsHandoffStatus: string | null; rationale: string | null; offer: Offer | null }>();

async function approved(adjustmentTypeCode: string, scopeCode = 'exam'): Promise<{ caseId: string; status: number; body: { status: string } }> {
  const created = await post('/api/v1/adjustment-cases', staffJwt, { wellbeingCaseId, disabilitySupportCaseId: disabilityCaseId, personId: PERSON_ID, adjustmentTypeCode: 'exam-time' });
  expect(created.statusCode).toBe(201);
  const caseId = created.json<{ id: string }>().id;
  expect((await post(`/api/v1/adjustment-cases/${caseId}/start-assessment`, staffJwt)).statusCode).toBe(204);
  expect((await post(`/api/v1/adjustment-cases/${caseId}/assessments`, staffJwt, { assessedAt: '2026-08-01T10:00:00Z', outcomeCode: 'recommended' })).statusCode).toBe(201);
  const res = await post(`/api/v1/adjustment-cases/${caseId}/approve`, panelJwt, {
    enrolmentId: ENROLMENT_ID, adjustmentTypeCode, scopeCode, recommendedAdjustment: 'As assessed', validFrom: '2026-09-01',
  });
  return { caseId, status: res.statusCode, body: res.json<{ status: string }>() };
}

const respond = (caseId: string, payload: Record<string, unknown>, jwt = studentJwt) => post(`/api/v1/adjustment-cases/${caseId}/offer-response`, jwt, payload);

beforeAll(async () => {
  srs = new SrsAdjustmentStubClient();
  ctx = await startTestApp({ srsAdjustmentClient: srs });
  staffJwt = ctx.makeJwt();
  panelJwt = ctx.makeJwt({ sub: 'panel-chair-241', roles: ['wellbeing-panel-chair'] });
  studentJwt = ctx.makeJwt({ sub: 'student-241', roles: ['student'], srsPersonId: PERSON_ID });
  await withWellbeingTenantContext(ctx.db, ctx.tenantId, (tx) => upsertProjection(tx, ctx.tenantId, PERSON_ID, {
    activeEnrolmentIds: [ENROLMENT_ID], activeModuleCodes: ['CS101'], enrolmentStatus: 'active',
  }));
  const dc = await post('/api/v1/disability-cases', staffJwt, { personId: PERSON_ID, supportTypeCode: 'dsa', dsaAwardRef: 'DSA-BL-241' });
  expect(dc.statusCode).toBe(201);
  ({ wellbeingCaseId, id: disabilityCaseId } = dc.json<{ id: string; wellbeingCaseId: string }>());
}, 120_000);

afterAll(async () => { await ctx.teardown(); });

describe('an assessment-affecting adjustment waits for the student', () => {
  it('is held until accepted with agreement to share, then sent', async () => {
    const before = srs.submissions.length;
    const { caseId, status, body } = await approved('extra-time');
    expect(status).toBe(202);
    expect(body.status).toBe('awaiting_acceptance');
    expect(srs.submissions.length).toBe(before);
    expect((await caseOf(caseId, studentJwt)).offer).toMatchObject({ adjustmentTypeCode: 'extra-time', assessmentAffecting: true, respondBy: null, responseCode: null });

    // Only the student answers, and accepting needs their agreement to share.
    expect((await respond(caseId, { response: 'accept', shareAgreed: true }, staffJwt)).statusCode).toBe(403);
    expect((await respond(caseId, { response: 'accept', shareAgreed: true }, ctx.makeJwt({ sub: 'other', roles: ['student'], srsPersonId: OTHER_ID }))).statusCode).toBe(403);
    expect((await respond(caseId, { response: 'accept' })).statusCode).toBe(422);

    const accepted = await respond(caseId, { response: 'accept', shareAgreed: true });
    expect(accepted.statusCode, accepted.body).toBe(200);
    expect(accepted.json()).toMatchObject({ status: 'accepted', delivery: 'delivered' });
    expect(srs.submissions.at(-1)).toMatchObject({ adjustmentTypeCode: 'extra-time', sourceCaseId: caseId });
    expect((await caseOf(caseId)).offer).toMatchObject({ responseCode: 'accepted', shareAgreed: true });
    // Answered once.
    expect((await respond(caseId, { response: 'decline' })).statusCode).toBe(409);
  });

  it('declined, nothing is sent', async () => {
    const before = srs.submissions.length;
    const { caseId } = await approved('scribe');
    const declined = await respond(caseId, { response: 'decline' });
    expect(declined.statusCode, declined.body).toBe(200);
    expect(srs.submissions.length).toBe(before);
    const rows = await ctx.db.execute(sql`SELECT status_code FROM wellbeing.srs_handoff_outbox WHERE adjustment_case_id = ${caseId}::uuid`);
    expect([...rows].map((r) => r['status_code'])).toEqual(['cancelled']);
    expect((await caseOf(caseId)).offer).toMatchObject({ responseCode: 'declined' });
  });
});

describe('any other adjustment is sent at once', () => {
  it('a decline withdraws it from the SRS at the student\'s request', async () => {
    const { caseId, status } = await approved('deadline-extension', 'coursework');
    expect(status).toBe(202);
    const sent = srs.submissions.at(-1)!;
    expect(sent).toMatchObject({ adjustmentTypeCode: 'deadline-extension', sourceCaseId: caseId });
    const offer = (await caseOf(caseId, studentJwt)).offer!;
    expect(offer).toMatchObject({ assessmentAffecting: false, responseCode: null });
    expect(offer.respondBy! > new Date().toISOString().slice(0, 10)).toBe(true);

    expect((await respond(caseId, { response: 'decline' })).statusCode).toBe(200);
    expect(srs.withdrawals.at(-1)).toMatchObject({ withdrawalReasonCode: 'student-request', sourceCaseId: caseId });
  });

  it('unanswered past the period it is deemed accepted, unless a restriction refers it to a person', async () => {
    const { caseId } = await approved('deadline-extension', 'coursework');
    const referred = await approved('deadline-extension', 'coursework');
    await ctx.db.execute(sql`UPDATE wellbeing.adjustment_offer SET respond_by = '2026-01-02' WHERE adjustment_case_id IN (${caseId}::uuid, ${referred.caseId}::uuid)`);
    // The second offer stands for another student, who has a no-automated-decision restriction.
    await ctx.db.execute(sql`UPDATE wellbeing.adjustment_offer SET person_id = ${OTHER_ID}::uuid WHERE adjustment_case_id = ${referred.caseId}::uuid`);
    await ctx.db.execute(sql`
      INSERT INTO wellbeing.person_restriction (tenant_id, restriction_id, person_id, restriction_type_code, state, released_flow_codes)
      VALUES (${ctx.tenantId}::uuid, gen_random_uuid(), ${OTHER_ID}::uuid, 'no-automated-decision', 'applied', '{}')`);

    const swept = await post('/api/v1/adjustment-offers/deem-due', staffJwt);
    expect(swept.statusCode, swept.body).toBe(200);
    expect(swept.json()).toMatchObject({ deemed: 1, referred: 1, held: 0 });
    expect((await caseOf(caseId)).offer).toMatchObject({ responseCode: 'deemed-accepted' });
    expect((await caseOf(referred.caseId)).offer).toMatchObject({ responseCode: null });
    // A student cannot run the sweep.
    expect((await post('/api/v1/adjustment-offers/deem-due', studentJwt)).statusCode).toBe(403);
  });
});

describe('the student asks for a review (F8)', () => {
  it('of their own case, with a reason; the adjustment stays in the SRS meanwhile', async () => {
    const { caseId } = await approved('deadline-extension', 'coursework');
    const withdrawals = srs.withdrawals.length;
    expect((await post(`/api/v1/adjustment-cases/${caseId}/request-review`, studentJwt)).statusCode).toBe(422);
    expect((await post(`/api/v1/adjustment-cases/${caseId}/request-review`, ctx.makeJwt({ sub: 'other', roles: ['student'], srsPersonId: OTHER_ID }), { reason: 'x' })).statusCode).toBe(403);
    const asked = await post(`/api/v1/adjustment-cases/${caseId}/request-review`, studentJwt, { reason: 'My exams are now online' });
    expect(asked.statusCode, asked.body).toBe(204);
    const now = await caseOf(caseId);
    expect(now.statusCode).toBe('under_review');
    expect(now.rationale).toContain('Review requested: My exams are now online');
    expect(srs.withdrawals.length).toBe(withdrawals);
  });
});
