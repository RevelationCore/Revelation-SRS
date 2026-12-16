/**
 * Applications and offers (BPR-D01, BPR-D02; BP-01-001 to BP-01-004).
 */
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { startTestApp, type TestApp } from './helpers/test-app.js';

let ctx: TestApp;
let connectorJwt: string;
let officerJwt: string;
let selectorJwt: string;
let programmeId: string;

interface Condition { id: string; statusCode: string; description: string }
interface Offer { id: string; version: number; statusCode: string; conditions: Condition[]; confirmation: { decisionCode: string; handoffWorkflowInstanceId: string | null; conditionSnapshot: unknown[] } | null }
interface Application { id: string; statusCode: string; identityMatchCode: string; personId: string | null; routingReasonCode: string | null; latestPayloadId: string; offers: Offer[] }

beforeAll(async () => {
  ctx = await startTestApp();
  connectorJwt = await ctx.makeJwt({ sub: 'ucas-connector', roles: ['integration-service'] });
  officerJwt = await ctx.makeJwt({ sub: 'admissions-officer-1', roles: ['registry-administrator'] });
  selectorJwt = await ctx.makeJwt({ sub: 'academic-selector-1', roles: ['programme-approver'] });
  const programme = await call('POST', '/programmes', officerJwt, { code: 'ADM-BSC', title: 'BSc Admissions Studies', fheqLevel: 6, creditTotal: 360 });
  programmeId = programme.json<{ programmeId: string }>().programmeId;
}, 120_000);

afterAll(async () => { await ctx?.teardown(); });

const call = (method: 'GET' | 'POST', url: string, as: string, payload?: Record<string, unknown>) =>
  ctx.app.inject({ method, url: `/api/v1${url}`, headers: { authorization: `Bearer ${as}` }, ...(payload ? { payload } : {}) });

async function receive(ref: string, applicant: Record<string, unknown>, payload: Record<string, unknown> = { qualifications: ['A-level'] }) {
  return call('POST', '/applications', connectorJwt, {
    channelCode: 'ucas', sourceReference: ref, cycle: '2027', programmeId, intakeCode: '2027-09', modeOfStudyCode: 'full-time', applicant, payload,
  });
}

/** An application taken through assessment to an offer recommendation. */
async function recommended(ref: string, first: string): Promise<Application> {
  const app = (await receive(ref, { legalFirstName: first, legalFamilyName: `Applicant${ref}` })).json<Application>();
  await call('POST', `/applications/${app.id}/assessments`, selectorJwt, { assessmentTypeCode: 'academic', outcomeCode: 'meets', evidenceRef: 'ucas:quals', evidenceVersion: '1' });
  return (await call('POST', `/applications/${app.id}/recommendation`, officerJwt, { recommendationCode: 'offer', reason: 'Meets published criteria' })).json<Application>();
}

describe('receiving an application', () => {
  it('stores the payload as received, creates the applicant, and treats a resend as the same application', async () => {
    const first = await receive('UCAS-001', { legalFirstName: 'Ada', legalFamilyName: 'Newapplicant' });
    expect(first.statusCode).toBe(201);
    const app = first.json<Application>();
    expect(app).toMatchObject({ statusCode: 'received', identityMatchCode: 'created' });
    expect(app.personId).not.toBeNull();

    const resend = await receive('UCAS-001', { legalFirstName: 'Ada', legalFamilyName: 'Newapplicant' });
    expect(resend.statusCode).toBe(200);
    expect(resend.json<Application>()).toMatchObject({ id: app.id, latestPayloadId: app.latestPayloadId });

    const updated = (await receive('UCAS-001', { legalFirstName: 'Ada', legalFamilyName: 'Newapplicant' }, { qualifications: ['A-level', 'EPQ'] })).json<Application>();
    expect(updated.latestPayloadId).not.toBe(app.latestPayloadId);
    const payloads = (await ctx.db.execute(sql`SELECT count(*)::int AS n FROM application_received_payload WHERE source_reference = 'UCAS-001'`)) as unknown as Array<{ n: number }>;
    expect(payloads[0]!.n).toBe(2);
    await expect(ctx.db.execute(sql`UPDATE application_received_payload SET payload = '{}' WHERE source_reference = 'UCAS-001'`))
      .rejects.toMatchObject({ cause: { message: expect.stringMatching(/append-only/) as unknown } });
  });

  it('routes an uncertain identity match for review instead of merging it', async () => {
    const existing = await call('POST', '/students', officerJwt, { legalFirstName: 'Sam', legalFamilyName: 'Sameperson' });
    const personId = existing.json<{ personId: string }>().personId;
    const app = (await receive('UCAS-002', { legalFirstName: 'Sam', legalFamilyName: 'Sameperson' })).json<Application>();
    expect(app).toMatchObject({ identityMatchCode: 'needs-review', personId: null, routingReasonCode: 'identity' });
    expect((await call('POST', `/applications/${app.id}/assessments`, selectorJwt, { assessmentTypeCode: 'academic', outcomeCode: 'meets' })).statusCode).toBe(409);

    const resolved = (await call('POST', `/applications/${app.id}/identity`, officerJwt, { personId })).json<Application>();
    expect(resolved).toMatchObject({ identityMatchCode: 'matched', personId, routingReasonCode: null });
  });
});

describe('corroborated identity matching (BL-196, ADR-025 risk 6)', () => {
  async function person(first: string, family: string, dateOfBirth?: string) {
    const res = await call('POST', '/students', officerJwt, { legalFirstName: first, legalFamilyName: family, ...(dateOfBirth ? { dateOfBirth } : {}) });
    expect(res.statusCode, res.body).toBe(201);
    return res.json<{ personId: string; studentNumber: string }>();
  }

  it('binds a supplied person or student number only when the family name and date of birth agree', async () => {
    const p = await person('Cora', "O'Brien-Smith", '2008-03-04');
    const matched = (await receive('ID-001', { personId: p.personId, legalFirstName: 'Cora', legalFamilyName: 'obrien smith', dateOfBirth: '2008-03-04' })).json<Application>();
    expect(matched).toMatchObject({ identityMatchCode: 'matched', personId: p.personId, routingReasonCode: null });
    const byNumber = (await receive('ID-002', { studentNumber: p.studentNumber, legalFirstName: 'Cora', legalFamilyName: "O'Brien-Smith", dateOfBirth: '2008-03-04' })).json<Application>();
    expect(byNumber).toMatchObject({ identityMatchCode: 'matched', personId: p.personId });

    // A mistyped or false number, or one without a date of birth, is not trusted: it goes for review and no account is requested.
    for (const [ref, applicant] of [
      ['ID-003', { personId: p.personId, legalFirstName: 'Cora', legalFamilyName: 'Jones', dateOfBirth: '2008-03-04' }],
      ['ID-004', { studentNumber: p.studentNumber, legalFirstName: 'Cora', legalFamilyName: "O'Brien-Smith", dateOfBirth: '2008-03-05' }],
      ['ID-005', { personId: p.personId, legalFirstName: 'Cora', legalFamilyName: "O'Brien-Smith" }],
    ] as const) {
      const app = (await receive(ref, applicant)).json<Application>();
      expect(app, ref).toMatchObject({ identityMatchCode: 'needs-review', personId: null, routingReasonCode: 'identity' });
    }
  });

  it('routes spelling variants, and the same date of birth with either name, for review instead of creating a duplicate', async () => {
    await person('Mary-Jane', 'Watson', '2007-11-12');
    for (const [ref, applicant] of [
      ['ID-010', { legalFirstName: 'mary jane', legalFamilyName: 'WATSON' }],
      ['ID-011', { legalFirstName: 'Mary-Jane', legalFamilyName: 'Parker', dateOfBirth: '2007-11-12' }],
      ['ID-012', { legalFirstName: 'MJ', legalFamilyName: 'Watson', dateOfBirth: '2007-11-12' }],
    ] as const) {
      const app = (await receive(ref, applicant)).json<Application>();
      expect(app, ref).toMatchObject({ identityMatchCode: 'needs-review', personId: null });
    }
    // The same family name with a different date of birth and first name is someone else.
    expect((await receive('ID-013', { legalFirstName: 'Peter', legalFamilyName: 'Watson', dateOfBirth: '2006-01-01' })).json<Application>().identityMatchCode).toBe('created');
  });

  it('binds a UCAS application whose UCAS Personal ID an enrolment already holds', async () => {
    const p = await person('Uma', 'Returner', '2005-05-05');
    const enrolment = await call('POST', '/enrolments', officerJwt, { personId: p.personId, modeOfStudyCode: 'full-time', academicYearOfEntry: '2026-27', startDate: '2026-09-20', feeStatusCode: 'home' });
    await ctx.fixture(sql`UPDATE enrolment SET ucas_personal_id = '1234567890' WHERE id = ${enrolment.json<{ enrolmentId: string }>().enrolmentId}`);
    const app = (await receive('2027:1234567890', { legalFirstName: 'Uma', legalFamilyName: 'Returner-Married' })).json<Application>();
    expect(app).toMatchObject({ identityMatchCode: 'matched', personId: p.personId });
  });
});

describe('assessment, recommendation and decision', () => {
  it('a safeguarding concern blocks an offer recommendation until a suitability officer clears it (SME-75)', async () => {
    const suitabilityJwt = await ctx.makeJwt({ sub: 'suitability-officer-1', roles: ['admissions-suitability-officer'] });
    const app = (await receive('UCAS-003', { legalFirstName: 'Saf', legalFamilyName: 'Guarding' })).json<Application>();
    const assess = (as: string, body: Record<string, unknown>) => call('POST', `/applications/${app.id}/assessments`, as, body);
    expect((await assess(selectorJwt, { assessmentTypeCode: 'academic', outcomeCode: 'meets' })).statusCode).toBe(200);

    // Without application:suitability: a bare referral only.
    expect((await assess(officerJwt, { assessmentTypeCode: 'safeguarding', outcomeCode: 'concern', evidenceRef: 'case:SG-1' })).statusCode).toBe(422);
    expect((await assess(officerJwt, { assessmentTypeCode: 'safeguarding', outcomeCode: 'clear' })).statusCode).toBe(403);
    expect((await assess(officerJwt, { assessmentTypeCode: 'safeguarding', outcomeCode: 'concern' })).statusCode).toBe(200);
    expect((await call('POST', `/applications/${app.id}/recommendation`, officerJwt, { recommendationCode: 'offer', reason: 'x' })).statusCode).toBe(409);

    // The suitability officer: clear or concern only, and no academic assessments.
    expect((await assess(suitabilityJwt, { assessmentTypeCode: 'safeguarding', outcomeCode: 'meets' })).statusCode).toBe(422);
    expect((await assess(suitabilityJwt, { assessmentTypeCode: 'academic', outcomeCode: 'meets' })).statusCode).toBe(403);
    const cleared = await assess(suitabilityJwt, { assessmentTypeCode: 'safeguarding', outcomeCode: 'clear', note: 'DBS disclosure reviewed by the panel', evidenceRef: 'case:SG-1' });
    expect(cleared.statusCode, cleared.body).toBe(200);
    // The latest safeguarding assessment governs.
    expect((await call('POST', `/applications/${app.id}/recommendation`, officerJwt, { recommendationCode: 'offer', reason: 'Meets the entry requirements' })).statusCode).toBe(200);
  });

  it('shows restricted assessments redacted to readers without application:suitability, and audits a holder\'s read (SME-75)', async () => {
    const suitabilityJwt = await ctx.makeJwt({ sub: 'suitability-officer-2', roles: ['admissions-suitability-officer'] });
    const app = (await receive('UCAS-003R', { legalFirstName: 'Red', legalFamilyName: 'Acted' })).json<Application>();
    await call('POST', `/applications/${app.id}/assessments`, selectorJwt, { assessmentTypeCode: 'academic', outcomeCode: 'meets', note: 'Strong grades' });
    // The assessment action's own response is redacted too.
    const recorded = await call('POST', `/applications/${app.id}/assessments`, suitabilityJwt, { assessmentTypeCode: 'safeguarding', outcomeCode: 'concern', note: 'Unspent conviction disclosed', evidenceRef: 'case:SG-9' });
    expect(recorded.statusCode).toBe(200);
    type Row = { assessmentTypeCode: string; note: string | null; evidenceRef: string | null; assessedBy: string | null; restricted: boolean; outcomeCode: string };
    const rowsFor = async (as: string) => (await call('GET', `/applications/${app.id}`, as)).json<{ assessments: Row[] }>().assessments;

    for (const reader of [officerJwt, selectorJwt, connectorJwt]) {
      const rows = await rowsFor(reader);
      expect(rows.find((r) => r.assessmentTypeCode === 'safeguarding')).toMatchObject({ restricted: true, outcomeCode: 'concern', note: null, evidenceRef: null, assessedBy: null });
      expect(rows.find((r) => r.assessmentTypeCode === 'academic')).toMatchObject({ restricted: false, note: 'Strong grades', assessedBy: 'academic-selector-1' });
      expect(JSON.stringify(rows)).not.toContain('conviction');
    }

    const before = await ctx.db.execute(sql`SELECT count(*)::int AS n FROM audit_record WHERE entity_id = ${app.id} AND action_type = 'read'`) as unknown as Array<{ n: number }>;
    const full = await rowsFor(suitabilityJwt);
    expect(full.find((r) => r.assessmentTypeCode === 'safeguarding')).toMatchObject({ restricted: true, note: 'Unspent conviction disclosed', assessedBy: 'suitability-officer-2' });
    const after = await ctx.db.execute(sql`SELECT count(*)::int AS n FROM audit_record WHERE entity_id = ${app.id} AND action_type = 'read'`) as unknown as Array<{ n: number }>;
    expect(after[0]!.n).toBe(before[0]!.n + 1);
  });

  it('the recommender cannot decide; offer terms are validated', async () => {
    const app = await recommended('UCAS-004', 'Rec');
    expect((await call('POST', `/applications/${app.id}/decision`, officerJwt, { decisionCode: 'reject' })).statusCode).toBe(409);
    expect((await call('POST', `/applications/${app.id}/decision`, selectorJwt, {
      decisionCode: 'offer', offer: { termsVersion: 'T&C-2027.1', offerLetterRef: 'documents:offer-letter', offerTypeCode: 'unconditional', conditions: [{ conditionTypeCode: 'academic', description: 'AAB' }] },
    })).statusCode).toBe(422);
    expect((await call('POST', `/applications/${app.id}/decision`, selectorJwt, { decisionCode: 'offer', offer: { termsVersion: 'T&C-2027.1', offerLetterRef: 'documents:offer-letter', offerTypeCode: 'conditional' } })).statusCode).toBe(422);
  });
});

describe('offers, conditions and confirmation', () => {
  it('confirms only when every condition is met on verified evidence or waived, then hands the applicant to enrolment', async () => {
    const app = await recommended('UCAS-010', 'Con');
    const decided = (await call('POST', `/applications/${app.id}/decision`, selectorJwt, {
      decisionCode: 'offer',
      offer: { termsVersion: 'T&C-2027.1', offerLetterRef: 'documents:offer-letter', offerTypeCode: 'conditional', expiresOn: '2027-08-31', feeStatusBasisCode: 'home', conditions: [
        { conditionTypeCode: 'academic', description: 'AAB at A-level', requiredValue: 'AAB' },
        { conditionTypeCode: 'language', description: 'IELTS 6.5 overall', requiredValue: '6.5' },
      ] },
    })).json<Application>();
    expect(decided.statusCode).toBe('offered');
    const offer = decided.offers[0]!;
    expect(offer).toMatchObject({ version: 1, statusCode: 'made' });

    expect((await call('POST', `/admissions-offers/${offer.id}/response`, connectorJwt, { responseCode: 'accept', sourceTimestamp: '2027-05-01T12:00:00Z' })).statusCode).toBe(200);
    expect((await call('POST', `/admissions-offers/${offer.id}/confirmation`, selectorJwt, { decisionCode: 'confirmed' })).statusCode).toBe(409);

    const [academic, language] = offer.conditions.sort((a, b) => a.description.localeCompare(b.description));
    // Met needs verified evidence.
    expect((await call('POST', `/offer-conditions/${academic!.id}/decision`, selectorJwt, { statusCode: 'met' })).statusCode).toBe(409);
    // BL-191: staff evidence is recorded unverified, whatever the caller says, and verified as its own action.
    const evidence = (await call('POST', `/offer-conditions/${academic!.id}/evidence`, connectorJwt, { provenanceCode: 'ucas-results', evidenceRef: 'ucas:results:2027', reportedValue: 'AAA', verified: true }))
      .json<{ id: string; verified: boolean }>();
    expect(evidence.verified).toBe(false);
    expect((await call('POST', `/offer-conditions/${academic!.id}/decision`, selectorJwt, { statusCode: 'met' })).statusCode).toBe(409);
    const verified = await call('POST', `/condition-evidence/${evidence.id}/verification`, officerJwt, {});
    expect(verified.json()).toMatchObject({ verified: true, verifiedBy: 'admissions-officer-1' });
    expect((await call('POST', `/condition-evidence/${evidence.id}/verification`, officerJwt, {})).statusCode).toBe(409);
    // The person who verified the evidence cannot also decide the condition met.
    const own = await call('POST', `/offer-conditions/${academic!.id}/decision`, officerJwt, { statusCode: 'met' });
    expect(own.statusCode).toBe(409);
    expect(own.json<{ detail: string }>().detail).toMatch(/someone else must decide/);
    expect((await call('POST', `/offer-conditions/${academic!.id}/decision`, selectorJwt, { statusCode: 'met' })).json<Condition>().statusCode).toBe('met');
    // A waiver needs its authority and reason.
    expect((await call('POST', `/offer-conditions/${language!.id}/decision`, selectorJwt, { statusCode: 'waived' })).statusCode).toBe(422);
    await call('POST', `/offer-conditions/${language!.id}/decision`, selectorJwt, { statusCode: 'waived', note: 'Prior UK degree; English requirement waived per policy 4.2' });

    const confirmed = await call('POST', `/admissions-offers/${offer.id}/confirmation`, selectorJwt, { decisionCode: 'confirmed' });
    expect(confirmed.statusCode).toBe(200);
    const decision = confirmed.json<{ decisionCode: string; handoffWorkflowInstanceId: string; conditionSnapshot: Array<{ statusCode: string }> }>();
    expect(decision.decisionCode).toBe('confirmed');
    expect(decision.handoffWorkflowInstanceId).toBeTruthy();
    expect(decision.conditionSnapshot.map((c) => c.statusCode).sort()).toEqual(['met', 'waived']);

    // Conditions are frozen after confirmation, and the decision is append-only.
    expect((await call('POST', `/offer-conditions/${academic!.id}/decision`, selectorJwt, { statusCode: 'unmet' })).statusCode).toBe(409);
    await expect(ctx.db.execute(sql`DELETE FROM offer_confirmation_decision WHERE offer_id = ${offer.id}`))
      .rejects.toMatchObject({ cause: { message: expect.stringMatching(/append-only/) as unknown } });
  });

  it('an authorised change creates a new offer version and keeps the acceptance', async () => {
    const app = await recommended('UCAS-011', 'Cha');
    const offer = (await call('POST', `/applications/${app.id}/decision`, selectorJwt, {
      decisionCode: 'offer', offer: { termsVersion: 'T&C-2027.1', offerLetterRef: 'documents:offer-letter', offerTypeCode: 'conditional', conditions: [{ conditionTypeCode: 'academic', description: 'ABB', requiredValue: 'ABB' }] },
    })).json<Application>().offers[0]!;
    await call('POST', `/admissions-offers/${offer.id}/response`, connectorJwt, { responseCode: 'accept', sourceTimestamp: '2027-05-01T12:00:00Z' });
    // BL-195: each version has its own letter; what the applicant accepted is kept.
    expect((await call('POST', `/admissions-offers/${offer.id}/change`, selectorJwt, { reason: 'No letter', modeOfStudyCode: 'part-time' })).statusCode).toBe(400);
    const changed = await call('POST', `/admissions-offers/${offer.id}/change`, selectorJwt, {
      reason: 'Moved to part-time on request', modeOfStudyCode: 'part-time', offerLetterRef: 'documents:offer-letter-v2', termsVersion: 'T&C-2027.2',
    });
    expect(changed.json<{ version: number; statusCode: string; modeOfStudyCode: string }>()).toMatchObject({
      version: 2, statusCode: 'accepted', modeOfStudyCode: 'part-time',
      termsVersion: 'T&C-2027.2', offerLetterRef: 'documents:offer-letter-v2',
      acceptedTermsVersion: 'T&C-2027.1', acceptedOfferLetterRef: 'documents:offer-letter',
    });
    const all = (await call('GET', `/applications/${app.id}`, officerJwt)).json<Application>().offers;
    expect(all.map((o) => [o.version, o.statusCode, o.conditions.length])).toEqual([[1, 'superseded', 1], [2, 'accepted', 1]]);
  });

  // BL-195 (CMA182): the offer records its terms version and letter; acceptance snapshots them.
  it('an offer needs a terms version and letter reference, and acceptance records what was accepted', async () => {
    const app = await recommended('UCAS-195', 'Ter');
    expect((await call('POST', `/applications/${app.id}/decision`, selectorJwt, { decisionCode: 'offer', offer: { offerTypeCode: 'unconditional' } })).statusCode).toBe(400);
    const offer = (await call('POST', `/applications/${app.id}/decision`, selectorJwt, {
      decisionCode: 'offer', offer: { termsVersion: 'T&C-2027.1', offerLetterRef: 'documents:letter-195', offerTypeCode: 'unconditional' },
    })).json<Application>().offers[0]! as Offer & Record<string, unknown>;
    expect(offer).toMatchObject({ termsVersion: 'T&C-2027.1', offerLetterRef: 'documents:letter-195', acceptedTermsVersion: null });
    const accepted = await call('POST', `/admissions-offers/${offer.id}/response`, connectorJwt, { responseCode: 'accept', sourceTimestamp: '2027-05-01T12:00:00Z' });
    expect(accepted.json()).toMatchObject({ statusCode: 'accepted', acceptedTermsVersion: 'T&C-2027.1', acceptedOfferLetterRef: 'documents:letter-195' });
  });

  it('a response after the offer expired is refused', async () => {
    const app = await recommended('UCAS-012', 'Exp');
    const offer = (await call('POST', `/applications/${app.id}/decision`, selectorJwt, {
      decisionCode: 'offer', offer: { termsVersion: 'T&C-2027.1', offerLetterRef: 'documents:offer-letter', offerTypeCode: 'unconditional', expiresOn: '2027-06-30' },
    })).json<Application>().offers[0]!;
    const late = await call('POST', `/admissions-offers/${offer.id}/response`, connectorJwt, { responseCode: 'accept', sourceTimestamp: '2027-07-02T09:00:00Z' });
    expect(late.statusCode).toBe(409);
    expect((await call('GET', `/applications/${app.id}`, officerJwt)).json<Application>().offers[0]!.statusCode).toBe('expired');
  });

  // BL-193 (BP-01 pre-review F3, delegate review C4).
  describe('withdrawing an offer', () => {
    type Withdrawn = { statusCode: string; withdrawalReasonCode: string | null; withdrawalNote: string | null; withdrawalProposedBy: string | null; withdrawnBy: string | null };
    const makeOffer = async (ucasId: string, name: string) => (await call('POST', `/applications/${(await recommended(ucasId, name)).id}/decision`, selectorJwt, {
      decisionCode: 'offer', offer: { termsVersion: 'T&C-2027.1', offerLetterRef: 'documents:offer-letter', offerTypeCode: 'unconditional' },
    })).json<Application>().offers[0]!;
    const withdraw = (offerId: string, jwt: string, body: Record<string, unknown>) => call('POST', `/admissions-offers/${offerId}/withdrawal`, jwt, body);

    it('withdraws a made offer at once, recording who, a reason code and a note', async () => {
      const offer = await makeOffer('UCAS-193A', 'Wda');
      expect((await withdraw(offer.id, officerJwt, {})).statusCode).toBe(400);
      expect((await withdraw(offer.id, officerJwt, { reasonCode: 'not-a-reason', note: 'x' })).statusCode).toBe(422);
      const res = await withdraw(offer.id, officerJwt, { reasonCode: 'made-in-error', note: 'Offered to the wrong intake' });
      expect(res.json<Withdrawn>()).toMatchObject({
        statusCode: 'withdrawn', withdrawalReasonCode: 'made-in-error', withdrawalNote: 'Offered to the wrong intake', withdrawnBy: 'admissions-officer-1', withdrawalProposedBy: null,
      });
    });

    it('withdraws an accepted offer only when a second person approves the proposal', async () => {
      const offer = await makeOffer('UCAS-193B', 'Wdb');
      await call('POST', `/admissions-offers/${offer.id}/response`, connectorJwt, { responseCode: 'accept', sourceTimestamp: '2027-05-01T12:00:00Z' });
      const proposed = await withdraw(offer.id, officerJwt, { reasonCode: 'misrepresentation', note: 'Qualification certificate could not be verified' });
      expect(proposed.json<Withdrawn>()).toMatchObject({ statusCode: 'accepted', withdrawalProposedBy: 'admissions-officer-1', withdrawnBy: null });
      expect((await withdraw(offer.id, selectorJwt, { reasonCode: 'other', note: 'Again' })).statusCode).toBe(409);
      const own = await call('POST', `/admissions-offers/${offer.id}/withdrawal/approval`, officerJwt, {});
      expect(own.statusCode).toBe(409);
      expect(own.json<{ detail: string }>().detail).toMatch(/someone else must approve/);
      const approved = await call('POST', `/admissions-offers/${offer.id}/withdrawal/approval`, selectorJwt, {});
      expect(approved.json<Withdrawn>()).toMatchObject({
        statusCode: 'withdrawn', withdrawalReasonCode: 'misrepresentation', withdrawalProposedBy: 'admissions-officer-1', withdrawnBy: 'academic-selector-1',
      });
      expect((await call('POST', `/admissions-offers/${offer.id}/withdrawal/approval`, selectorJwt, {})).statusCode).toBe(409);
    });

    it('refuses in the database an accepted offer withdrawn by its own proposer', async () => {
      const offer = await makeOffer('UCAS-193C', 'Wdc');
      await expect(ctx.db.execute(sql`UPDATE admissions_offer SET withdrawal_proposed_by = 'p', withdrawn_by = 'p' WHERE id = ${offer.id}::uuid`))
        .rejects.toMatchObject({ cause: { message: expect.stringMatching(/admissions_offer_withdrawal_second_person_ck/) as unknown } });
    });
  });
});
