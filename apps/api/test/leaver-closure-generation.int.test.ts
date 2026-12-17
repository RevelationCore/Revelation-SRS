/**
 * BL-230 (pre-review BP-02-011/012 F3, F4, F11): a leaver closure opens itself
 * when an enrolment is withdrawn or graduates, with a worklist generated from
 * the record, each item owned by a role; the worker opens any that were
 * missed; and an ageing view shows the leavers whose closure is not approved.
 */
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { startTestApp, type TestApp } from './helpers/test-app.js';

let ctx: TestApp;
let registry: string;
let secondRegistry: string;
let chair: string;

const call = (method: 'GET' | 'POST', url: string, jwt: string, payload?: Record<string, unknown>) =>
  ctx.app.inject({ method, url: `/api/v1${url}`, headers: { authorization: `Bearer ${jwt}` }, ...(payload ? { payload } : {}) });

interface Item { conditionId: string; conditionTypeCode: string; description: string; statusCode: string; ownerRoleCode: string | null; sourceCode: string }
interface Closure { statusCaseId: string; caseTypeCode: string; statusCode: string; openedAutomatically: boolean; createdBy: string; conditions: Item[] }

beforeAll(async () => {
  ctx = await startTestApp();
  registry = await ctx.makeJwt({ sub: 'bl230-registry', roles: ['registry-administrator'] });
  secondRegistry = await ctx.makeJwt({ sub: 'bl230-registry-2', roles: ['registry-administrator'] });
  chair = await ctx.makeJwt({ sub: 'bl230-chair', roles: ['exam-board-chair'] });
}, 120_000);
afterAll(async () => { await ctx?.teardown(); });

async function enrolled(name: string): Promise<{ personId: string; enrolmentId: string }> {
  const personId = (await call('POST', '/students', registry, { legalFirstName: name, legalFamilyName: 'Leaver' })).json<{ personId: string }>().personId;
  const enrolmentId = (await call('POST', '/enrolments', registry, { personId, modeOfStudyCode: 'full-time', academicYearOfEntry: '2025-26', startDate: '2025-09-22' }))
    .json<{ enrolmentId: string }>().enrolmentId;
  await ctx.fixture(sql`UPDATE enrolment SET valid_from = '2025-09-01'::timestamptz, recorded_at = '2025-09-01'::timestamptz WHERE id = ${enrolmentId}::uuid`);
  return { personId, enrolmentId };
}

const closureOf = async (enrolmentId: string): Promise<Closure | undefined> =>
  (await call('GET', `/enrolments/${enrolmentId}/status-cases`, registry)).json<Closure[]>().find((c) => c.caseTypeCode === 'leaver-closure');

describe('a leaver closure opens itself (F3) with a generated worklist (F4, F11)', () => {
  it('a graduation opens the closure with items for funding, fees, an open appeal, a pending award, documents and hand-offs', async () => {
    const s = await enrolled('Graduate');
    await ctx.fixture(sql`UPDATE enrolment SET funding_source_code = 'slc' WHERE id = ${s.enrolmentId}::uuid AND recorded_until IS NULL`);
    const appeal = await call('POST', `/enrolments/${s.enrolmentId}/correction-cases`, chair, { caseTypeCode: 'appeal', reference: 'APP-230' });
    expect(appeal.statusCode, appeal.body).toBe(201);
    await ctx.fixture(sql`
      INSERT INTO award_recommendation (tenant_id, enrolment_id, person_id, award_type_code, qualification_code, classification_code, recommended_by)
      VALUES (${ctx.tenantId}::uuid, ${s.enrolmentId}::uuid, ${s.personId}::uuid, 'final', 'BSC', 'upper-second', 'board')`);

    await ctx.app.enrolmentService.transitionStatus(s.enrolmentId, ctx.tenantId, 'graduated', new Date(), 'test-conferment', {});

    const closure = await closureOf(s.enrolmentId);
    expect(closure).toMatchObject({ statusCode: 'requested', openedAutomatically: true, createdBy: 'system:leaver-closure' });
    const items = Object.fromEntries(closure!.conditions.map((c) => [c.conditionTypeCode, c]));
    expect(items['funding-notification']).toMatchObject({ sourceCode: 'generated', ownerRoleCode: 'registry-administrator', description: 'Confirm the Student Loans Company has the course completion' });
    expect(items['fee-clearance']).toMatchObject({ ownerRoleCode: 'finance-administrator' });
    expect(items['open-case']).toMatchObject({ description: 'The appeal APP-230 is still open' });
    expect(items['pending-award']).toMatchObject({ description: 'An award the board recommended is not yet conferred' });
    expect(items['final-documents']).toMatchObject({ description: 'Issue the final transcript and award certificate' });
    expect(items['sponsor-clearance']).toBeUndefined();

    // The closure is not approved while an item is open.
    expect((await call('POST', `/status-cases/${closure!.statusCaseId}/decision`, secondRegistry, { decisionCode: 'approved', reason: 'Closed' })).statusCode).toBe(409);

    // Generating again adds nothing already there.
    const again = await call('POST', `/status-cases/${closure!.statusCaseId}/closure-items`, registry);
    expect(again.statusCode, again.body).toBe(200);
    expect(again.json<Closure>().conditions).toHaveLength(closure!.conditions.length);

    // Opening one by hand gives the same case.
    const manual = await call('POST', `/enrolments/${s.enrolmentId}/status-cases`, registry, { caseTypeCode: 'leaver-closure', requestedEffectiveDate: '2026-07-01' });
    expect(manual.json<Closure>().statusCaseId).toBe(closure!.statusCaseId);
  });

  it('the worker opens a closure that was missed, never for a migrated leaver, and the ageing view lists both', async () => {
    const missed = await enrolled('Missed');
    // Withdrawn by a recorded status change whose closure never opened (as if the API stopped).
    await ctx.fixture(sql`UPDATE enrolment SET status_code = 'withdrawn', actual_end_date = '2026-06-30' WHERE id = ${missed.enrolmentId}::uuid AND recorded_until IS NULL`);
    await ctx.fixture(sql`
      INSERT INTO enrolment_status_transition (tenant_id, enrolment_id, from_status_code, to_status_code, effective_at, actor_id)
      VALUES (${ctx.tenantId}::uuid, ${missed.enrolmentId}::uuid, 'enrolled', 'withdrawn', '2026-06-30'::timestamptz, 'test')`);
    // Loaded already withdrawn: no transition.
    const migrated = await enrolled('Migrated');
    await ctx.fixture(sql`UPDATE enrolment SET status_code = 'withdrawn', actual_end_date = '2020-06-30' WHERE id = ${migrated.enrolmentId}::uuid AND recorded_until IS NULL`);

    expect(await closureOf(missed.enrolmentId)).toBeUndefined();
    expect(await ctx.app.statusCaseService.openMissingLeaverClosures(ctx.tenantId)).toBeGreaterThanOrEqual(1);
    expect(await ctx.app.statusCaseService.openMissingLeaverClosures(ctx.tenantId)).toBe(0);
    const closure = await closureOf(missed.enrolmentId);
    expect(closure).toMatchObject({ openedAutomatically: true });
    expect(closure!.conditions.find((c) => c.conditionTypeCode === 'final-documents')).toMatchObject({ description: 'Issue a transcript of the credit achieved' });
    expect(await closureOf(migrated.enrolmentId)).toBeUndefined();

    const view = await call('GET', '/leaver-closures/unclosed', registry);
    expect(view.statusCode, view.body).toBe(200);
    const rows = view.json<Array<{ enrolmentId: string; closureCaseId: string | null; openItems: number; endedOn: string | null; daysSinceEnd: number | null }>>();
    const old = rows.findIndex((r) => r.enrolmentId === migrated.enrolmentId);
    const recent = rows.findIndex((r) => r.enrolmentId === missed.enrolmentId);
    expect(rows[old]).toMatchObject({ closureCaseId: null, openItems: 0, endedOn: '2020-06-30' });
    expect(rows[recent]).toMatchObject({ closureCaseId: closure!.statusCaseId, endedOn: '2026-06-30' });
    expect(rows[recent]!.openItems).toBeGreaterThan(0);
    expect(old).toBeLessThan(recent); // oldest ending first
  });
});
