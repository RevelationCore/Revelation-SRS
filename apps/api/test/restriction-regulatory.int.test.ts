/**
 * ADR-040 Guard 4 (BL-599), the per-person regulator exchanges: a
 * processing-paused person's line is stored, held and left out of the file
 * or call; everyone else's goes. While it is held a statutory DPO deadline
 * runs (restriction-statutory-release). When the DPO releases the flow on an
 * Art. 18(2) ground, or the restriction is lifted, the line goes: in the
 * next batch, or, for a single-call exchange, straight away from current
 * state; and the deadline is met.
 */
import { randomUUID } from 'node:crypto';

import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { IntegrationBusPublisher } from '../src/platform/integration-bus/publisher.js';

import { startTestApp, type TestApp } from './helpers/test-app.js';
import { transitionEnrolment } from './helpers/transition.js';

let ctx: TestApp;
let jwt: string;
let dpoJwt: string;
const published: string[] = [];
const bus = {
  isConnected: () => true,
  publish: (type: string) => { published.push(type); return Promise.resolve(); },
} as unknown as IntegrationBusPublisher;

beforeAll(async () => {
  ctx = await startTestApp({ eventBus: bus });
  jwt = await ctx.makeJwt();
  dpoJwt = await ctx.makeJwt({ sub: 'dpo-1', roles: ['dpo'] });
}, 120_000);
afterAll(async () => { await ctx?.teardown(); });

async function call<T>(method: 'GET' | 'POST' | 'PATCH', url: string, payload?: unknown, token = jwt): Promise<{ status: number; body: T }> {
  const res = await ctx.app.inject({ method, url: `/api/v1${url}`, headers: { authorization: `Bearer ${token}` }, ...(payload ? { payload: payload as Record<string, unknown> } : {}) });
  return { status: res.statusCode, body: (res.body ? res.json<T>() : undefined) as T };
}

async function enrolment(overrides: Record<string, unknown>): Promise<{ personId: string; enrolmentId: string }> {
  const person = await call<{ personId: string }>('POST', '/students', { legalFirstName: 'Reg', legalFamilyName: randomUUID().slice(0, 6) });
  const e = await call<{ enrolmentId: string }>('POST', '/enrolments', {
    personId: person.body.personId, modeOfStudyCode: 'full-time', academicYearOfEntry: '2027-28', startDate: '2027-09-20', feeBandCode: 'home-undergraduate', ...overrides,
  });
  expect(e.status).toBe(201);
  return { personId: person.body.personId, enrolmentId: e.body.enrolmentId };
}

const restrict = async (personId: string) =>
  (await call<{ restrictionId: string }>('POST', '/rights-restrictions', { personId, restrictionTypeCode: 'processing-paused' }, dpoJwt)).body.restrictionId;
const release = (restrictionId: string, flowCode: string) =>
  call('POST', `/rights-restrictions/${restrictionId}/releases`, { flowCode, groundCode: 'required-by-enactment' }, dpoJwt);
async function lift(restrictionId: string) {
  await new Promise((r) => setTimeout(r, 5));
  return call('PATCH', `/rights-restrictions/${restrictionId}/lift`, { liftReasonCode: 'person-withdrew', subjectInformedAt: new Date().toISOString() }, dpoJwt);
}

const lines = async (personId: string) => (await ctx.db.execute(sql`
  SELECT id::text, exchange_type_code, status_code, held_by_restriction_id::text AS held_by FROM integration_exchange WHERE person_id = ${personId}::uuid ORDER BY created_at`)) as unknown as Array<{ id: string; exchange_type_code: string; status_code: string; held_by: string | null }>;
const deadlineFor = async (exchangeId: string) => ((await ctx.db.execute(sql`
  SELECT status_code, owner_role_code, deadline_type_code FROM case_deadline WHERE subject_type = 'integration_exchange' AND subject_id = ${exchangeId}::uuid`)) as unknown as Array<{ status_code: string; owner_role_code: string; deadline_type_code: string }>)[0];

describe('restricted people\'s lines in regulator exchanges (ADR-040 2.1, BL-599)', () => {
  it('SLC confirmations: the restricted person\'s line is held with a DPO deadline, others go; released on an enactment ground, it goes in the next batch', async () => {
    const restricted = await enrolment({ slcReference: `SLC-H-${randomUUID().slice(0, 6)}`, fundingSourceCode: 'slc' });
    const other = await enrolment({ slcReference: `SLC-O-${randomUUID().slice(0, 6)}`, fundingSourceCode: 'slc' });
    const restrictionId = await restrict(restricted.personId);

    // The preview shows the held line too, and changes nothing.
    const preview = await call<{ payload: { held: Array<{ enrolmentId: string }> } }>('POST', '/regulatory/slc/confirmations/generate?dryRun=true');
    expect(preview.body.payload.held).toContainEqual(expect.objectContaining({ enrolmentId: restricted.enrolmentId }));
    expect(await lines(restricted.personId)).toEqual([]);

    const first = await call<{ payload: { confirmations: Array<{ enrolmentId: string }>; held: Array<{ enrolmentId: string }> } }>('POST', '/regulatory/slc/confirmations/generate');
    const sent = first.body.payload.confirmations.map((c) => c.enrolmentId);
    expect(sent).toContain(other.enrolmentId);
    expect(sent).not.toContain(restricted.enrolmentId);
    expect(first.body.payload.held).toContainEqual(expect.objectContaining({ enrolmentId: restricted.enrolmentId }));
    const [held] = await lines(restricted.personId);
    expect(held).toMatchObject({ exchange_type_code: 'slc-confirmation', status_code: 'held', held_by: restrictionId });
    expect(await deadlineFor(held!.id)).toEqual({ status_code: 'open', owner_role_code: 'dpo', deadline_type_code: 'restriction-statutory-release' });
    // The DPO sees it in the Deadlines queue.
    const queue = await call<{ items: Array<{ subjectId: string; statutory: boolean }> }>('GET', '/case-deadlines', undefined, dpoJwt);
    expect(queue.body.items).toContainEqual(expect.objectContaining({ subjectId: held!.id, statutory: true }));

    // A second batch holds it again, and adds no second line or deadline.
    await call('POST', '/regulatory/slc/confirmations/generate');
    expect(await lines(restricted.personId)).toHaveLength(1);

    expect((await release(restrictionId, 'F-SIS-SLC-01')).status).toBe(201);
    expect((await lines(restricted.personId))[0]).toMatchObject({ status_code: 'released', held_by: null });
    expect((await deadlineFor(held!.id))!.status_code).toBe('met');

    const next = await call<{ payload: { confirmations: Array<{ enrolmentId: string }>; held: unknown[] } }>('POST', '/regulatory/slc/confirmations/generate');
    expect(next.body.payload.confirmations.map((c) => c.enrolmentId)).toEqual([restricted.enrolmentId]);
    expect((await lines(restricted.personId))).toEqual([expect.objectContaining({ id: held!.id, status_code: 'sent' })]);
  });

  it('SLC status change: held while restricted; lifting sends it from current state', async () => {
    const s = await enrolment({ slcReference: `SLC-S-${randomUUID().slice(0, 6)}`, fundingSourceCode: 'slc' });
    const restrictionId = await restrict(s.personId);
    await transitionEnrolment(ctx, s.enrolmentId, 'withdrawn', { reasonCode: 'student-request' });
    published.length = 0;
    const held = await call<{ held?: boolean; confirmationType: string }>('POST', `/enrolments/${s.enrolmentId}/slc-status-notification`);
    expect(held.status).toBe(200);
    expect(held.body).toMatchObject({ held: true, confirmationType: 'withdrawal' });
    expect((await lines(s.personId)).find((l) => l.exchange_type_code === 'slc-status-change')).toMatchObject({ status_code: 'held' });
    expect(published).not.toContain('srs.regulatory.slc-confirmation-sent');

    expect((await lift(restrictionId)).status).toBe(204);
    const line = (await lines(s.personId)).find((l) => l.exchange_type_code === 'slc-status-change')!;
    expect(line.status_code).toBe('sent');
    expect((await deadlineFor(line.id))!.status_code).toBe('met');
    expect(published).toContain('srs.regulatory.slc-confirmation-sent');
  });

  it('UCAS confirmations: the restricted person\'s line is held and left out', async () => {
    const s = await enrolment({ ucasPersonalId: `9${String(Date.now()).slice(-9)}` });
    await restrict(s.personId);
    const batch = await call<{ payload: { confirmations: Array<{ enrolmentId: string }>; held: Array<{ enrolmentId: string }> } }>('POST', '/regulatory/ucas/confirmations/generate', { cycle: '2027' });
    expect(batch.status).toBe(200);
    expect(batch.body.payload.confirmations.map((c) => c.enrolmentId)).not.toContain(s.enrolmentId);
    expect(batch.body.payload.held).toContainEqual(expect.objectContaining({ enrolmentId: s.enrolmentId }));
    expect(await lines(s.personId)).toEqual([expect.objectContaining({ exchange_type_code: 'ucas-confirmation', status_code: 'held' })]);
  });

  it('UKVI sponsor report: authorised but held; released, it is sent with its event', async () => {
    const s = await enrolment({ feeBandCode: 'international-undergraduate' });
    await ctx.db.execute(sql`
      INSERT INTO academic_period (id, tenant_id, academic_year, period_code, period_type_code, start_date, end_date)
      VALUES (${randomUUID()}, ${ctx.tenantId}, '2027-28', ${`UKVI-R-${randomUUID().slice(0, 8)}`}, 'term', '2027-09-20', '2027-12-15')`);
    const alertId = randomUUID();
    await ctx.db.execute(sql`
      INSERT INTO engagement_outcome (
        version_id, id, tenant_id, person_id, enrolment_id, outcome_code, source_alert_id, source_module, actor_id, valid_from, recorded_at,
        policy_version_id, evidence_window_from, evidence_window_to, evidence_snapshot, evidence_hash, reevaluation_required
      ) VALUES (
        ${randomUUID()}, ${randomUUID()}, ${ctx.tenantId}, ${s.personId}, ${s.enrolmentId}, 'referred-sponsor-compliance', ${alertId}, 'attendance', 'engagement-officer', NOW(), NOW(),
        ${randomUUID()}, '2027-09-20', '2027-10-20', '{"expectedCount": 12, "attendedCount": 1, "absentCount": 11}', 'verified-engagement-hash', false)`);
    const snapshot = await call<{ snapshotId: string }>('POST', '/regulatory/ukvi/engagement-evidence-snapshots', { engagementAlertId: alertId });
    const decision = await call<{ decisionId: string }>('POST', '/regulatory/ukvi/sponsor-decisions', {
      evidenceSnapshotId: snapshot.body.snapshotId, outcomeCode: 'report', rationaleCode: 'sustained-non-engagement', guidanceVersion: 'student-sponsor-guidance-2027.1',
    });
    expect(decision.status).toBe(201);
    const restrictionId = await restrict(s.personId);
    published.length = 0;
    const authorised = await call<{ statusCode: string }>('POST', `/regulatory/ukvi/sponsor-decisions/${decision.body.decisionId}/authorise`, undefined, await ctx.makeJwt({ sub: 'independent-authoriser' }));
    expect(authorised.status).toBe(200);
    expect(authorised.body.statusCode).toBe('authorised');
    const [line] = await lines(s.personId);
    expect(line).toMatchObject({ exchange_type_code: 'ukvi-sponsor-report', status_code: 'held' });
    expect(published).not.toContain('srs.regulatory.ukvi-attendance-submitted');

    expect((await release(restrictionId, 'F-SIS-UKVI-01')).status).toBe(201);
    expect((await lines(s.personId))[0]).toMatchObject({ status_code: 'sent' });
    expect(published).toContain('srs.regulatory.ukvi-attendance-submitted');
  });
});
