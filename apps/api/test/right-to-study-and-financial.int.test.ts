/**
 * Right to study (D-17, BP-02-002) and financial registration (D-18, BP-02-004).
 */
import { randomUUID } from 'node:crypto';

import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { startTestApp, type TestApp } from './helpers/test-app.js';

let ctx: TestApp;
let registryJwt: string;
let officerJwt: string;
let financeJwt: string;
let secondFinanceJwt: string;
let adminJwt: string;

const call = (method: 'GET' | 'POST' | 'PATCH', url: string, jwt: string, payload?: Record<string, unknown>) =>
  ctx.app.inject({ method, url: `/api/v1${url}`, headers: { authorization: `Bearer ${jwt}` }, ...(payload ? { payload } : {}) });

interface Check { checkId: string; outcomeCode: string; basisCode: string | null; shareCodeSubmitted: boolean; checkedBy: string }
interface Registration { confirmation: { confirmationId: string; statusCode: string }; blockers: Array<{ code: string }> }
interface Liability { liabilityId: string; academicYear: string; financialStatusCode: string; payerArrangementCode: string | null; holdReasonCode: string | null; financiallyRegistered: boolean; feeStatusCode: string | null }

beforeAll(async () => {
  ctx = await startTestApp();
  registryJwt = await ctx.makeJwt({ sub: 'rts-registry', roles: ['registry-administrator'] });
  officerJwt = await ctx.makeJwt({ sub: 'rts-officer', roles: ['regulatory-officer'] });
  financeJwt = await ctx.makeJwt({ sub: 'fin-1', roles: ['finance-administrator'] });
  secondFinanceJwt = await ctx.makeJwt({ sub: 'fin-2', roles: ['finance-administrator'] });
  adminJwt = await ctx.makeJwt({ sub: 'rts-admin', roles: ['tenant-administrator'] });
  await call('PATCH', '/tenant/configuration', adminJwt, { registrationTermsVersion: '2040.1' });
}, 120_000);

afterAll(async () => { await ctx?.teardown(); });

/** A completed identity check (BL-206): initial registration needs one. */
async function verifyIdentity(personId: string, statusCode: 'verified' | 'failed' = 'verified'): Promise<string> {
  const checkId = (await call('POST', `/students/${personId}/identity-verifications`, registryJwt, {})).json<{ verificationCheckId: string }>().verificationCheckId;
  expect((await call('POST', `/students/${personId}/identity-verifications/${checkId}/completion`, registryJwt, { statusCode })).statusCode).toBe(204);
  return checkId;
}

/** A pre-registration enrolment (as applicant conversion leaves one), entering in the given year; identity verified unless told not to. */
async function preRegistered(name: string, entryYear: string, identity = true): Promise<{ personId: string; enrolmentId: string; jwt: string }> {
  const personId = (await call('POST', '/students', registryJwt, { legalFirstName: name, legalFamilyName: 'Check' })).json<{ personId: string }>().personId;
  const enrolmentId = (await call('POST', '/enrolments', registryJwt, { personId, modeOfStudyCode: 'full-time', academicYearOfEntry: entryYear, startDate: `${entryYear.slice(0, 4)}-09-20`, feeStatusCode: 'home' }))
    .json<{ enrolmentId: string }>().enrolmentId;
  await ctx.fixture(sql`UPDATE enrolment SET status_code = 'pre-registration' WHERE id = ${enrolmentId} AND recorded_until IS NULL`);
  if (identity) await verifyIdentity(personId);
  return { personId, enrolmentId, jwt: await ctx.makeJwt({ sub: `rts-student-${name}`, roles: ['student'], srsPersonId: personId }) };
}

const registrations = async (s: { personId: string; jwt: string }) => (await call('GET', `/students/${s.personId}/registrations`, s.jwt)).json<Registration[]>();

describe('right to study (D-17)', () => {
  it('blocks initial registration until a current eligible check; a share code is completed in place; not eligible is referred', async () => {
    const s = await preRegistered('Rita', '2040-41');
    expect((await call('POST', '/registration-periods', registryJwt, { academicYear: '2040-41', opensAt: '2026-01-01T00:00:00Z', closesAt: '2099-01-01T00:00:00Z', periodTypeCode: 'initial' })).statusCode).toBe(201);
    const [mine] = await registrations(s);
    expect(mine!.blockers.map((b) => b.code)).toEqual(['right-to-study']);
    expect((await call('POST', `/registration-confirmations/${mine!.confirmation.confirmationId}/confirmation`, s.jwt, { acceptedTermsVersion: '2040.1' })).statusCode).toBe(409);

    // The student shares a code from the portal; others cannot.
    expect((await call('POST', `/students/${s.personId}/right-to-study/share-code`, s.jwt, { shareCode: 'bad' })).statusCode).toBe(400);
    const shared = await call('POST', `/students/${s.personId}/right-to-study/share-code`, s.jwt, { shareCode: 'W2X 4YZ 7AB' });
    expect(shared.statusCode).toBe(201);
    expect(shared.json<Check>()).toMatchObject({ outcomeCode: 'pending', shareCodeSubmitted: true });
    const other = await ctx.makeJwt({ sub: 'other', roles: ['student'], srsPersonId: randomUUID() });
    expect((await call('POST', `/students/${s.personId}/right-to-study/share-code`, other, { shareCode: 'W2X4YZ7AB' })).statusCode).toBe(403);
    expect((await call('GET', '/right-to-study/worklist', registryJwt)).json<Array<{ reason: string; check: Check }>>()
      .find((w) => w.check.checkId === shared.json<Check>().checkId)?.reason).toBe('share-code-submitted');

    // Recording not eligible refers it to a regulatory officer, who is someone else.
    const referred = await call('POST', `/students/${s.personId}/right-to-study`, registryJwt, { basisCode: 'other-permission', methodCode: 'view-and-prove', outcomeCode: 'not-eligible' });
    expect(referred.json<Check>()).toMatchObject({ checkId: shared.json<Check>().checkId, outcomeCode: 'referred', shareCodeSubmitted: false });
    expect((await call('POST', `/right-to-study/${referred.json<Check>().checkId}/decision`, registryJwt, { outcomeCode: 'eligible', note: 'x' })).statusCode).toBe(403);
    const decided = await call('POST', `/right-to-study/${referred.json<Check>().checkId}/decision`, officerJwt, { outcomeCode: 'eligible', note: 'Permission allows study (graduate route)' });
    expect(decided.json<Check>()).toMatchObject({ outcomeCode: 'eligible', checkedBy: 'rts-officer' });

    expect((await registrations(s))[0]!.blockers).toEqual([]);
    expect((await call('POST', `/registration-confirmations/${mine!.confirmation.confirmationId}/confirmation`, s.jwt, { acceptedTermsVersion: '2040.1' })).statusCode).toBe(200);
  });

  it('a sponsored student also needs the UK entry date; an expired permission blocks re-registration and raises a UKVI alert', async () => {
    const s = await preRegistered('Sami', '2041-42');
    await ctx.db.execute(sql`
      INSERT INTO cas_case (version_id, id, tenant_id, person_id, enrolment_id, cas_reference, status_code, actor_id, valid_from)
      VALUES (${randomUUID()}, ${randomUUID()}, ${ctx.tenantId}, ${s.personId}, ${s.enrolmentId}, 'CASSAMI0000001', 'assigned', 'fixture', now())`);
    await call('POST', '/registration-periods', registryJwt, { academicYear: '2041-42', opensAt: '2026-01-01T00:00:00Z', closesAt: '2099-01-01T00:00:00Z', periodTypeCode: 'initial' });
    expect((await call('POST', `/students/${s.personId}/right-to-study`, registryJwt, { basisCode: 'student-route', methodCode: 'view-and-prove', outcomeCode: 'eligible' })).statusCode).toBe(422); // needs expiry
    await call('POST', `/students/${s.personId}/right-to-study`, registryJwt, { basisCode: 'student-route', methodCode: 'view-and-prove', outcomeCode: 'eligible', permissionExpiresOn: '2099-01-31' });
    expect((await registrations(s))[0]!.blockers.map((b) => b.code)).toEqual(['uk-entry-date']);
    await call('POST', `/students/${s.personId}/right-to-study`, registryJwt, { basisCode: 'student-route', methodCode: 'view-and-prove', outcomeCode: 'eligible', permissionExpiresOn: '2099-01-31', ukEntryDate: '2041-09-10' });
    expect((await registrations(s))[0]!.blockers).toEqual([]);

    // The permission lapses: a warning, a UKVI alert, and a blocked re-registration; the enrolment is untouched.
    await ctx.db.execute(sql`UPDATE right_to_study_check SET permission_expires_on = '2026-01-01' WHERE person_id = ${s.personId} AND recorded_until IS NULL`);
    await ctx.fixture(sql`UPDATE enrolment SET status_code = 'enrolled' WHERE id = ${s.enrolmentId} AND recorded_until IS NULL`);
    const scan = await ctx.app.rightToStudyService.scanExpiry(ctx.tenantId);
    expect(scan.alerts).toBeGreaterThanOrEqual(1);
    expect((await ctx.app.rightToStudyService.scanExpiry(ctx.tenantId)).alerts).toBe(0); // idempotent
    const alerts = (await ctx.db.execute(sql`SELECT count(*)::int AS n FROM ukvi_compliance_alert WHERE enrolment_id = ${s.enrolmentId} AND alert_type_code = 'permission-expired'`)) as unknown as Array<{ n: number }>;
    expect(alerts[0]!.n).toBe(1);
    await call('POST', '/registration-periods', registryJwt, { academicYear: '2042-43', opensAt: '2026-01-01T00:00:00Z', closesAt: '2099-01-01T00:00:00Z' });
    expect((await registrations(s)).find((r) => r.blockers.length > 0)?.blockers.map((b) => b.code)).toEqual(['permission-expired']);
    expect((await call('GET', `/enrolments/${s.enrolmentId}`, registryJwt)).json<{ statusCode: string }>().statusCode).toBe('enrolled');
  });
});

describe('right-to-study scope (institution-confirmations pre-review F-5, BL-182)', () => {
  const setConfig = (patch: Record<string, unknown>) => call('PATCH', '/tenant/configuration', adminJwt, patch);
  const nationality = (personId: string, code: string | null) => ctx.db.execute(sql`UPDATE person_identity SET nationality_code = ${code} WHERE person_id = ${personId}::uuid AND recorded_until IS NULL`);

  it("refuses scope 'none' unless the institution records it holds no sponsor licence", async () => {
    const refused = await setConfig({ rightToStudy: { scope: 'none' } });
    expect(refused.statusCode).toBe(422);
    expect(refused.body).toContain('holdsSponsorLicence');
    expect((await setConfig({ ukvi: { holdsSponsorLicence: false }, rightToStudy: { scope: 'none' } })).statusCode).toBe(200);
    expect((await setConfig({ ukvi: { holdsSponsorLicence: true }, rightToStudy: { scope: 'all' } })).statusCode).toBe(200);
  });

  it("a stored 'none' without that record still checks; 'sponsored' still checks non-UK, non-Irish and unknown nationalities", async () => {
    const year = '2042-43';
    const french = await preRegistered('Francoise', year);
    const british = await preRegistered('Britta', year);
    const unknown = await preRegistered('Unknown', year);
    expect((await call('POST', '/registration-periods', registryJwt, { academicYear: year, opensAt: '2026-01-01T00:00:00Z', closesAt: '2099-01-01T00:00:00Z', periodTypeCode: 'initial' })).statusCode).toBe(201);
    await nationality(french.personId, 'FRA');
    await nationality(british.personId, 'GBR');
    await nationality(unknown.personId, null);
    const blockers = async (s: { personId: string; jwt: string }) => (await registrations(s))[0]!.blockers.map((b) => b.code);
    const setStored = (configuration: Record<string, unknown>) => ctx.db.execute(sql`UPDATE tenant SET configuration = configuration || ${JSON.stringify(configuration)}::jsonb WHERE id = ${ctx.tenantId}::uuid`);
    try {
      // Written around the route, with no record that the tenant holds no licence.
      await setStored({ rightToStudy: { scope: 'none' }, ukvi: {} });
      expect(await blockers(french)).toEqual(['right-to-study']);

      await setStored({ rightToStudy: { scope: 'sponsored' } });
      expect(await blockers(french)).toEqual(['right-to-study']);
      expect(await blockers(unknown)).toEqual(['right-to-study']);
      expect(await blockers(british)).toEqual([]);
    } finally {
      await setStored({ rightToStudy: { scope: 'all' } });
    }
  });
});

describe('financial registration (D-18)', () => {
  it('is a separate state per year: set by finance or SLC, sent to Finance, and never blocks by default', async () => {
    const s = await preRegistered('Fay', '2043-44');
    await ctx.fixture(sql`UPDATE enrolment SET status_code = 'enrolled' WHERE id = ${s.enrolmentId} AND recorded_until IS NULL`);
    const [liability] = (await call('GET', `/enrolments/${s.enrolmentId}/financial-registration`, financeJwt)).json<Liability[]>();
    expect(liability).toMatchObject({ academicYear: '2043-44', financialStatusCode: 'pending', financiallyRegistered: false, feeStatusCode: 'home' });

    expect((await call('POST', `/fee-liabilities/${liability!.liabilityId}/financial-status`, financeJwt, { financialStatusCode: 'hold' })).statusCode).toBe(422); // needs a reason
    expect((await call('POST', `/fee-liabilities/${liability!.liabilityId}/financial-status`, registryJwt, { financialStatusCode: 'arranged' })).statusCode).toBe(403);
    const hold = await call('POST', `/fee-liabilities/${liability!.liabilityId}/financial-status`, financeJwt, { financialStatusCode: 'hold', holdReasonCode: 'tuition-unpaid' });
    expect(hold.json<Liability>()).toMatchObject({ financialStatusCode: 'hold', holdReasonCode: 'tuition-unpaid' });
    const delivered = (await ctx.db.execute(sql`SELECT count(*)::int AS n FROM delivery_item WHERE flow_code = 'F-SIS-FIN-01' AND subject_id = ${liability!.liabilityId}`)) as unknown as Array<{ n: number }>;
    expect(delivered[0]!.n).toBeGreaterThanOrEqual(1);

    // Default: a hold does not block re-registration.
    await call('POST', '/registration-periods', registryJwt, { academicYear: '2044-45', opensAt: '2026-01-01T00:00:00Z', closesAt: '2099-01-01T00:00:00Z' });
    const next = (await registrations(s)).find((r) => r.confirmation.statusCode === 'pending');
    expect(next?.blockers.map((b) => b.code) ?? []).not.toContain('tuition-hold');

    // With the tuition-hold policy, only a tuition hold blocks.
    await call('PATCH', '/tenant/configuration', adminJwt, { registration: { financialHoldBlocks: 'tuition-hold' } });
    expect((await registrations(s)).find((r) => r.confirmation.statusCode === 'pending')!.blockers.map((b) => b.code)).toContain('tuition-hold');
    await call('POST', `/fee-liabilities/${liability!.liabilityId}/financial-status`, financeJwt, { financialStatusCode: 'hold', holdReasonCode: 'accommodation-debt' });
    expect((await registrations(s)).find((r) => r.confirmation.statusCode === 'pending')!.blockers.map((b) => b.code)).not.toContain('tuition-hold');
    await call('PATCH', '/tenant/configuration', adminJwt, { registration: { financialHoldBlocks: 'none' } });

    // Finance's own report (F-FIN-SIS-01) and an SLC tuition-fee-loan confirmation both arrange a year.
    const finance = await call('POST', '/financial-registration/finance-updates', financeJwt, { enrolmentId: s.enrolmentId, academicYear: '2043-44', financialStatusCode: 'arranged', payerArrangementCode: 'self-pay', financeReference: 'FIN-77' });
    expect(finance.json<Liability>()).toMatchObject({ financialStatusCode: 'arranged', financiallyRegistered: true, payerArrangementCode: 'self-pay' });
    await ctx.db.execute(sql`INSERT INTO fee_liability (tenant_id, enrolment_id, person_id, academic_year, status_code) VALUES (${ctx.tenantId}, ${s.enrolmentId}, ${s.personId}, '2045-46', 'generated')`);
    const slc = await call('POST', '/regulatory/slc/notifications', registryJwt, { enrolmentId: s.enrolmentId, notificationTypeCode: 'entitlement-confirmed', effectiveDate: '2045-10-01' });
    expect(slc.statusCode).toBe(201);
    const years = (await call('GET', `/enrolments/${s.enrolmentId}/financial-registration`, financeJwt)).json<Liability[]>();
    expect(years.find((y) => y.academicYear === '2045-46')).toMatchObject({ financialStatusCode: 'arranged', payerArrangementCode: 'slc-tuition-loan' });
  });

  it('a fee-status change after conversion is a reassessment decided by another finance administrator', async () => {
    const s = await preRegistered('Gus', '2046-47');
    expect((await call('POST', `/enrolments/${s.enrolmentId}/fee-status-reassessments`, registryJwt, { feeStatusCode: 'home', reason: 'x' })).statusCode).toBe(409); // already home
    const proposed = await call('POST', `/enrolments/${s.enrolmentId}/fee-status-reassessments`, registryJwt, { feeStatusCode: 'overseas', reason: 'Residency evidence did not meet the three-year rule' });
    expect(proposed.statusCode).toBe(201);
    const caseId = proposed.json<{ caseId: string }>().caseId;
    expect((await call('POST', `/enrolments/${s.enrolmentId}/fee-status-reassessments`, financeJwt, { feeStatusCode: 'islands', reason: 'y' })).statusCode).toBe(409); // one open at a time
    expect((await call('POST', `/fee-status-reassessments/${caseId}/decision`, registryJwt, { outcome: 'approved' })).statusCode).toBe(403);
    const decided = await call('POST', `/fee-status-reassessments/${caseId}/decision`, secondFinanceJwt, { outcome: 'approved', note: 'Evidence reviewed' });
    expect(decided.json()).toMatchObject({ statusCode: 'decided', currentFeeStatusCode: 'overseas', decision: { outcome: 'approved', decidedBy: 'fin-2' } });
    expect((await call('GET', `/enrolments/${s.enrolmentId}`, registryJwt)).json<{ feeStatusCode: string }>().feeStatusCode).toBe('overseas');
    const own = await call('POST', `/enrolments/${s.enrolmentId}/fee-status-reassessments`, financeJwt, { feeStatusCode: 'home', reason: 'Appeal upheld' });
    expect((await call('POST', `/fee-status-reassessments/${own.json<{ caseId: string }>().caseId}/decision`, financeJwt, { outcome: 'approved' })).statusCode).toBe(409);
  });
});

describe('identity verification before initial registration (SME-27, BL-206)', () => {
  const rightToStudy = (personId: string, methodCode: string) =>
    call('POST', `/students/${personId}/right-to-study`, registryJwt, { basisCode: 'british-irish', methodCode, outcomeCode: 'eligible' });
  const confirm = (s: { jwt: string }, confirmationId: string) =>
    call('POST', `/registration-confirmations/${confirmationId}/confirmation`, s.jwt, { acceptedTermsVersion: '2040.1' });

  it('blocks every new entrant until a verified identity check, which a failed or fraud-flagged check does not give', async () => {
    const s = await preRegistered('Ida', '2045-46', false);
    await call('POST', '/registration-periods', registryJwt, { academicYear: '2045-46', opensAt: '2026-01-01T00:00:00Z', closesAt: '2099-01-01T00:00:00Z', periodTypeCode: 'initial' });
    expect((await rightToStudy(s.personId, 'view-and-prove')).statusCode).toBe(201);
    const [mine] = await registrations(s);
    expect(mine!.blockers.map((b) => b.code)).toEqual(['identity-verification']);
    expect((await confirm(s, mine!.confirmation.confirmationId)).statusCode).toBe(409);

    await verifyIdentity(s.personId, 'failed');
    expect((await registrations(s))[0]!.blockers.map((b) => b.code)).toEqual(['identity-verification']);
    const verified = await verifyIdentity(s.personId);
    expect((await registrations(s))[0]!.blockers).toEqual([]);

    await ctx.fixture(sql`UPDATE identity_verification_check SET fraud_flag = true WHERE id = ${verified}::uuid AND recorded_until IS NULL`);
    expect((await registrations(s))[0]!.blockers.map((b) => b.code)).toEqual(['identity-verification']);
    await ctx.fixture(sql`UPDATE identity_verification_check SET fraud_flag = false WHERE id = ${verified}::uuid AND recorded_until IS NULL`);
    expect((await confirm(s, mine!.confirmation.confirmationId)).statusCode).toBe(200);
  });

  it('accepts a right-to-study check made from the passport, and does not block annual re-registration', async () => {
    const s = await preRegistered('Pia', '2046-47', false);
    await call('POST', '/registration-periods', registryJwt, { academicYear: '2046-47', opensAt: '2026-01-01T00:00:00Z', closesAt: '2099-01-01T00:00:00Z', periodTypeCode: 'initial' });
    expect((await rightToStudy(s.personId, 'identity-passport')).statusCode).toBe(201);
    expect((await registrations(s))[0]!.blockers).toEqual([]);

    const annual = await preRegistered('Ann', '2047-48', false);
    await ctx.fixture(sql`UPDATE enrolment SET status_code = 'enrolled' WHERE id = ${annual.enrolmentId} AND recorded_until IS NULL`);
    await rightToStudy(annual.personId, 'view-and-prove');
    await call('POST', '/registration-periods', registryJwt, { academicYear: '2047-48', opensAt: '2026-01-01T00:00:00Z', closesAt: '2099-01-01T00:00:00Z', periodTypeCode: 'annual' });
    const [reg] = await registrations(annual);
    expect(reg?.blockers ?? []).not.toContainEqual(expect.objectContaining({ code: 'identity-verification' }));
  });

  it('limits the check to sponsored students only with a recorded reason, and refuses switching it off outside a demonstration site', async () => {
    const patch = (body: Record<string, unknown>) => call('PATCH', '/tenant/configuration', adminJwt, body);
    expect((await patch({ registration: { identityVerification: { scope: 'sponsored-only' } } })).statusCode).toBe(422);
    const demo = (await ctx.db.execute(sql`SELECT demo_mode FROM tenant WHERE id = ${ctx.tenantId}::uuid`) as unknown as Array<{ demo_mode: boolean }>)[0]!.demo_mode;
    await ctx.fixture(sql`UPDATE tenant SET demo_mode = false WHERE id = ${ctx.tenantId}::uuid`);
    try {
      expect((await patch({ registration: { identityVerification: { scope: 'none' } } })).statusCode).toBe(422);
      // A stored 'none' outside a demonstration site still checks.
      await ctx.fixture(sql`UPDATE tenant SET configuration = configuration || '{"registration":{"identityVerification":{"scope":"none"}}}'::jsonb WHERE id = ${ctx.tenantId}::uuid`);
      const s = await preRegistered('Nell', '2048-49', false);
      await call('POST', '/registration-periods', registryJwt, { academicYear: '2048-49', opensAt: '2026-01-01T00:00:00Z', closesAt: '2099-01-01T00:00:00Z', periodTypeCode: 'initial' });
      await rightToStudy(s.personId, 'view-and-prove');
      expect((await registrations(s))[0]!.blockers.map((b) => b.code)).toEqual(['identity-verification']);

      const ok = await patch({ registration: { identityVerification: { scope: 'sponsored-only', sponsoredOnlyReason: 'Home students are identified by the partner college at enrolment' } } });
      expect(ok.statusCode).toBe(200);
      expect((await registrations(s))[0]!.blockers).toEqual([]); // not sponsored
    } finally {
      await ctx.fixture(sql`UPDATE tenant SET demo_mode = ${demo}, configuration = configuration - 'registration' WHERE id = ${ctx.tenantId}::uuid`);
    }
  });
});
