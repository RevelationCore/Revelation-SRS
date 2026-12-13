/**
 * Stage 5 — Exceptional Circumstances Workflow integration tests.
 *
 * Covers the full EC claim lifecycle: create → evidence review → determination,
 * with the key data-governance requirement that only upheld/partially_upheld
 * claims reach SRS board preparation (F-WELL-SIS-02 handoff), while not_upheld
 * determinations and withdrawn claims stay entirely local.
 */

import { sql } from 'drizzle-orm';
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import type { FastifyInstance } from 'fastify';

import { SrsEcStubClient } from '../src/srs/srs-ec-client.js';

import { startTestApp, type TestWellbeingApp } from './helpers/test-db.js';

// ── Fixtures ──────────────────────────────────────────────────────────────────

const PERSON_ID    = '10000000-0000-0000-0000-000000000001';
const ENROLMENT_ID = '22000000-0000-0000-0000-000000000001';

// ── Test helpers ──────────────────────────────────────────────────────────────

async function createEcClaim(
  app: FastifyInstance,
  jwt: string,
  opts: Partial<{
    enrolmentId:         string;
    assessmentPeriodRef: string;
    affectedModuleCodes: string[];
  }> = {},
): Promise<string> {
  const res = await app.inject({
    method:  'POST',
    url:     '/api/v1/ec-claims',
    headers: { authorization: `Bearer ${jwt}` },
    payload: {
      personId:               PERSON_ID,
      enrolmentId:            opts.enrolmentId        ?? ENROLMENT_ID,
      assessmentPeriodRef:    opts.assessmentPeriodRef ?? '2024-25/Semester1',
      affectedModuleCodes:    opts.affectedModuleCodes ?? ['MOD101', 'MOD102'],
      circumstancesNarrative: 'Student suffered bereavement during exam period.',
    },
  });
  expect(res.statusCode, `POST /api/v1/ec-claims failed: ${res.body}`).toBe(201);
  return res.json<{ id: string }>().id;
}

// ── Test suite ────────────────────────────────────────────────────────────────

describe('Stage 5 — Exceptional Circumstances Workflow', () => {
  let ctx:    TestWellbeingApp;
  let ecStub: SrsEcStubClient;
  let jwt:    string;
  // ADR-028: a different person, holding ec-decision-maker, decides the claim.
  let deciderJwt: string;

  beforeAll(async () => {
    ecStub = new SrsEcStubClient();
    ctx    = await startTestApp({ srsEcClient: ecStub });
    // BL-469: EC claims are run by an EC case officer, not a wellbeing adviser.
    jwt    = ctx.makeJwt({ roles: ['ec-case-officer'] });
    deciderJwt = ctx.makeJwt({ sub: 'ec-decider-001', roles: ['ec-decision-maker'] });
  });

  afterAll(() => ctx.teardown());

  beforeEach(() => {
    ecStub.submissions.length = 0;
  });

  // ── Create ────────────────────────────────────────────────────────────────

  describe('POST /api/v1/ec-claims', () => {
    it('creates an EC claim in submitted status', async () => {
      const claimId = await createEcClaim(ctx.app, jwt);

      const res = await ctx.app.inject({
        method:  'GET',
        url:     `/api/v1/ec-claims/${claimId}`,
        headers: { authorization: `Bearer ${jwt}` },
      });

      expect(res.statusCode).toBe(200);
      const body = res.json<{
        id:                  string;
        statusCode:          string;
        affectedModuleCodes: string[];
        boardVisible:        boolean;
      }>();
      expect(body.id).toBe(claimId);
      expect(body.statusCode).toBe('submitted');
      expect(body.affectedModuleCodes).toEqual(['MOD101', 'MOD102']);
      expect(body.boardVisible).toBe(false);
    });

    it('returns 201 with id and wellbeingCaseId', async () => {
      const res = await ctx.app.inject({
        method:  'POST',
        url:     '/api/v1/ec-claims',
        headers: { authorization: `Bearer ${jwt}` },
        payload: {
          personId:            PERSON_ID,
          enrolmentId:         ENROLMENT_ID,
          assessmentPeriodRef: '2024-25/Semester2',
          affectedModuleCodes: ['MOD201'],
          evidenceDeadline:    '2025-02-28',
        },
      });
      expect(res.statusCode).toBe(201);
      const body = res.json<{ id: string; wellbeingCaseId: string }>();
      expect(body.id).toMatch(/^[0-9a-f-]{36}$/);
      expect(body.wellbeingCaseId).toMatch(/^[0-9a-f-]{36}$/);
    });
  });

  // ── List ──────────────────────────────────────────────────────────────────

  describe('GET /api/v1/ec-claims?personId=', () => {
    it('lists claims for a person', async () => {
      await createEcClaim(ctx.app, jwt, {
        assessmentPeriodRef: '2024-25/list-test',
        affectedModuleCodes: ['MOD301'],
      });

      const res = await ctx.app.inject({
        method:  'GET',
        url:     `/api/v1/ec-claims?personId=${PERSON_ID}`,
        headers: { authorization: `Bearer ${jwt}` },
      });

      expect(res.statusCode).toBe(200);
      const body = res.json<{ items: unknown[]; total: number }>();
      expect(body.items.length).toBeGreaterThanOrEqual(1);
    });

    it('returns 400 when personId is omitted', async () => {
      const res = await ctx.app.inject({
        method:  'GET',
        url:     '/api/v1/ec-claims',
        headers: { authorization: `Bearer ${jwt}` },
      });
      expect(res.statusCode).toBe(400);
    });

    it('returns 404 for an unknown claim', async () => {
      const res = await ctx.app.inject({
        method:  'GET',
        url:     '/api/v1/ec-claims/00000000-0000-0000-0000-999999999999',
        headers: { authorization: `Bearer ${jwt}` },
      });
      expect(res.statusCode).toBe(404);
    });
  });

  // ── Status transition ─────────────────────────────────────────────────────

  describe('PATCH /api/v1/ec-claims/:claimId/status', () => {
    it('transitions status and the change is reflected in GET', async () => {
      const claimId = await createEcClaim(ctx.app, jwt, {
        assessmentPeriodRef: '2024-25/status-patch',
        affectedModuleCodes: ['MOD111'],
      });

      const patch = await ctx.app.inject({
        method:  'PATCH',
        url:     `/api/v1/ec-claims/${claimId}/status`,
        headers: { authorization: `Bearer ${jwt}` },
        payload: { statusCode: 'under_review' },
      });
      expect(patch.statusCode).toBe(204);

      const detail = await ctx.app.inject({
        method:  'GET',
        url:     `/api/v1/ec-claims/${claimId}`,
        headers: { authorization: `Bearer ${jwt}` },
      });
      expect(detail.json<{ statusCode: string }>().statusCode).toBe('under_review');
    });
  });

  // ── Evidence review ───────────────────────────────────────────────────────

  describe('POST /api/v1/ec-claims/:claimId/evidence-reviews', () => {
    it('records an evidence review', async () => {
      const claimId = await createEcClaim(ctx.app, jwt, {
        assessmentPeriodRef: '2024-25/ev-review',
        affectedModuleCodes: ['MOD401'],
      });

      const res = await ctx.app.inject({
        method:  'POST',
        url:     `/api/v1/ec-claims/${claimId}/evidence-reviews`,
        headers: { authorization: `Bearer ${jwt}` },
        payload: {
          reviewedAt:         '2025-10-15T14:00:00Z',
          evidenceStatusCode: 'pending',
          reviewNotes:        'Awaiting GP letter.',
        },
      });

      expect(res.statusCode).toBe(201);
      expect(res.json<{ id: string }>().id).toMatch(/^[0-9a-f-]{36}$/);
    });

    it('auto-advances status to under_review when evidence is marked sufficient', async () => {
      const claimId = await createEcClaim(ctx.app, jwt, {
        assessmentPeriodRef: '2024-25/auto-advance',
        affectedModuleCodes: ['MOD501'],
      });

      await ctx.app.inject({
        method:  'PATCH',
        url:     `/api/v1/ec-claims/${claimId}/status`,
        headers: { authorization: `Bearer ${jwt}` },
        payload: { statusCode: 'evidence_pending' },
      });

      await ctx.app.inject({
        method:  'POST',
        url:     `/api/v1/ec-claims/${claimId}/evidence-reviews`,
        headers: { authorization: `Bearer ${jwt}` },
        payload: {
          reviewedAt:         '2025-10-20T09:00:00Z',
          evidenceStatusCode: 'sufficient',
        },
      });

      const res = await ctx.app.inject({
        method:  'GET',
        url:     `/api/v1/ec-claims/${claimId}`,
        headers: { authorization: `Bearer ${jwt}` },
      });
      expect(res.json<{ statusCode: string }>().statusCode).toBe('under_review');
    });
  });

  // ── Determination — upheld → SRS handoff ─────────────────────────────────

  describe('POST /api/v1/ec-claims/:claimId/determine — upheld', () => {
    it('an upheld EC claim is visible to SRS exam board preparation', async () => {
      const claimId = await createEcClaim(ctx.app, jwt, {
        assessmentPeriodRef: '2024-25/upheld',
        affectedModuleCodes: ['MOD601'],
      });

      // SME-72: an outcome that goes to SRS needs a reason for the student, and the rationale is not one.
      const noReason = await ctx.app.inject({
        method:  'POST',
        url:     `/api/v1/ec-claims/${claimId}/determine`,
        headers: { authorization: `Bearer ${deciderJwt}` },
        payload: { determinationCode: 'upheld', determinationRationale: 'Internal: GP letter seen', determinedAt: '2025-11-01T10:00:00Z', moduleOutcomes: [{ moduleCode: 'MOD601', outcome: 'defer_assessment' }] },
      });
      expect(noReason.statusCode).toBe(422);
      expect(ecStub.submissions).toHaveLength(0);

      const res = await ctx.app.inject({
        method:  'POST',
        url:     `/api/v1/ec-claims/${claimId}/determine`,
        headers: { authorization: `Bearer ${deciderJwt}` },
        payload: {
          determinationCode: 'upheld',
          determinationRationale: 'Internal: GP letter seen',
          studentReason: 'Your circumstances were accepted.',
          determinedAt:      '2025-11-01T10:00:00Z',
          moduleOutcomes: [{ moduleCode: 'MOD601', outcome: 'defer_assessment' }],
        },
      });

      expect(res.statusCode, `Determine failed: ${res.body}`).toBe(202);
      const body = res.json<{ status: string; exceptionalCircumstancesId: string }>();
      expect(body.status).toBe('submitted');
      expect(body.exceptionalCircumstancesId).toMatch(/^stub-ec-/);

      // SRS stub called once with correct personId and outcomeCode
      expect(ecStub.submissions).toHaveLength(1);
      expect(ecStub.submissions[0]?.personId).toBe(PERSON_ID);
      expect(ecStub.submissions[0]?.outcomeCode).toBe('defer');
      expect(ecStub.submissions[0]?.studentReason).toBe('Your circumstances were accepted.');
      // The rationale stays in the module: not in the hand-off, not in its outbox (BL-711).
      expect(JSON.stringify(ecStub.submissions[0])).not.toContain('GP letter');
      const outbox = await ctx.db.execute(sql`SELECT payload FROM wellbeing.srs_ec_handoff_outbox WHERE ec_claim_id = ${claimId}::uuid`) as unknown as Array<{ payload: unknown }>;
      expect(outbox).toHaveLength(1);
      expect(JSON.stringify(outbox[0]?.payload)).not.toContain('GP letter');

      // GET reflects final state
      const detail = await ctx.app.inject({
        method:  'GET',
        url:     `/api/v1/ec-claims/${claimId}`,
        headers: { authorization: `Bearer ${jwt}` },
      });
      const d = detail.json<{
        statusCode:       string;
        boardVisible:     boolean;
        srsHandoffStatus: string;
      }>();
      expect(d.statusCode).toBe('upheld');
      expect(d.boardVisible).toBe(true);
      expect(d.srsHandoffStatus).toBe('sent');
    });

    it('hands off a core EC outcome mapped from the module outcomes, and refuses outcomes core cannot record as one (BL-708)', async () => {
      const determine = async (ref: string, moduleOutcomes: Array<{ moduleCode: string; outcome: string }>) => {
        const claimId = await createEcClaim(ctx.app, jwt, { assessmentPeriodRef: ref, affectedModuleCodes: moduleOutcomes.map((m) => m.moduleCode) });
        return ctx.app.inject({
          method: 'POST', url: `/api/v1/ec-claims/${claimId}/determine`, headers: { authorization: `Bearer ${deciderJwt}` },
          payload: { determinationCode: 'partially_upheld', studentReason: 'Some of your circumstances were accepted.', determinedAt: '2025-11-03T10:00:00Z', moduleOutcomes },
        });
      };
      ecStub.submissions.length = 0;

      // Partially upheld: the module that is not no-action decides the outcome.
      const partial = await determine('2024-25/partial', [{ moduleCode: 'MOD611', outcome: 'first_sit' }, { moduleCode: 'MOD612', outcome: 'no_action' }]);
      expect(partial.statusCode, partial.body).toBe(202);
      expect(ecStub.submissions.at(-1)?.outcomeCode).toBe('first-sit');

      const mixed = await determine('2024-25/mixed', [{ moduleCode: 'MOD621', outcome: 'defer_assessment' }, { moduleCode: 'MOD622', outcome: 'extension' }]);
      expect(mixed.statusCode).toBe(422);
      expect(mixed.body).toContain('one outcome per claim');

      const unknown = await determine('2024-25/unknown', [{ moduleCode: 'MOD631', outcome: 'resit_uncapped' }]);
      expect(unknown.statusCode).toBe(422);
      expect(unknown.body).toContain("Unknown outcome 'resit_uncapped'");
      expect(ecStub.submissions).toHaveLength(1);
    });

    it('re-determine is idempotent — SRS is not called again', async () => {
      const claimId = await createEcClaim(ctx.app, jwt, {
        assessmentPeriodRef: '2024-25/idempotent',
        affectedModuleCodes: ['MOD701'],
      });

      const payload = {
        determinationCode: 'upheld',
        studentReason: 'Your circumstances were accepted.',
        determinedAt:      '2025-11-05T10:00:00Z',
        moduleOutcomes: [{ moduleCode: 'MOD701', outcome: 'defer_assessment' }],
      };

      const first = await ctx.app.inject({
        method:  'POST',
        url:     `/api/v1/ec-claims/${claimId}/determine`,
        headers: { authorization: `Bearer ${deciderJwt}` },
        payload,
      });
      expect(first.statusCode).toBe(202);

      ecStub.submissions.length = 0;

      const second = await ctx.app.inject({
        method:  'POST',
        url:     `/api/v1/ec-claims/${claimId}/determine`,
        headers: { authorization: `Bearer ${deciderJwt}` },
        payload,
      });
      expect(second.statusCode).toBe(200);
      expect(second.json<{ status: string }>().status).toBe('already_sent');
      expect(ecStub.submissions).toHaveLength(0);
    });
  });

  // ── Determination — not_upheld → no SRS handoff ───────────────────────────

  describe('POST /api/v1/ec-claims/:claimId/determine — not_upheld', () => {
    it('withdrawn/rejected claims do not leak into SRS board data', async () => {
      const claimId = await createEcClaim(ctx.app, jwt, {
        assessmentPeriodRef: '2024-25/not-upheld',
        affectedModuleCodes: ['MOD801'],
      });

      const res = await ctx.app.inject({
        method:  'POST',
        url:     `/api/v1/ec-claims/${claimId}/determine`,
        headers: { authorization: `Bearer ${deciderJwt}` },
        payload: {
          determinationCode: 'not_upheld',
          determinationRationale: 'Internal: no evidence of impact',
          studentReason: 'Your evidence did not show the circumstances affected the assessment.',
          determinedAt:      '2025-11-10T10:00:00Z',
          moduleOutcomes: [{ moduleCode: 'MOD801', outcome: 'no_action' }],
        },
      });

      // SME-73: no hand-off, only the student's notice, sent through core.
      expect(res.statusCode, res.body).toBe(202);
      expect(res.json()).toMatchObject({ status: 'notice-sent' });
      expect(ecStub.submissions).toHaveLength(0);
      const notice = ecStub.notices.at(-1);
      expect(Object.keys(notice ?? {}).sort()).toEqual(['idempotencyKey', 'moduleCodes', 'personId', 'sourceClaimId', 'studentReason', 'tenantId']);
      expect(notice).toMatchObject({ sourceClaimId: claimId, idempotencyKey: `ec-not-upheld-notice:${claimId}`, moduleCodes: ['MOD801'] });
      expect(JSON.stringify(notice)).not.toContain('no evidence of impact');

      const detail = await ctx.app.inject({
        method:  'GET',
        url:     `/api/v1/ec-claims/${claimId}`,
        headers: { authorization: `Bearer ${jwt}` },
      });
      const d = detail.json<{
        statusCode:       string;
        boardVisible:     boolean;
        srsHandoffStatus: string | null;
      }>();
      expect(d.statusCode).toBe('not_upheld');
      expect(d.boardVisible).toBe(false);
      expect(d.srsHandoffStatus).toBeNull();
    });

    it('needs a reason for the student, and retries a failed notice without determining again (SME-73)', async () => {
      const claimId = await createEcClaim(ctx.app, jwt, { assessmentPeriodRef: '2024-25/not-upheld-retry', affectedModuleCodes: ['MOD802'] });
      const payload = { determinationCode: 'not_upheld', determinedAt: '2025-11-11T10:00:00Z', moduleOutcomes: [{ moduleCode: 'MOD802', outcome: 'no_action' }] };
      const determine = (body: Record<string, unknown>) => ctx.app.inject({ method: 'POST', url: `/api/v1/ec-claims/${claimId}/determine`, headers: { authorization: `Bearer ${deciderJwt}` }, payload: body });

      expect((await determine(payload)).statusCode).toBe(422);

      const sent = ecStub.notices.length;
      ecStub.failNextNotice = true;
      const failed = await determine({ ...payload, studentReason: 'Your claim was not upheld.' });
      expect(failed.statusCode).toBe(502);
      expect(ecStub.notices).toHaveLength(sent);

      const retried = await determine({ ...payload, studentReason: 'Your claim was not upheld.' });
      expect(retried.statusCode, retried.body).toBe(202);
      expect(ecStub.notices).toHaveLength(sent + 1);
      expect(ecStub.notices.at(-1)?.idempotencyKey).toBe(`ec-not-upheld-notice:${claimId}`);
      const determinations = await ctx.db.execute(sql`SELECT count(*)::int AS n FROM wellbeing.ec_determination WHERE ec_claim_id = ${claimId}::uuid`) as unknown as Array<{ n: number }>;
      expect(determinations[0]?.n).toBe(1);

      // Sent once: a repeat is answered from the outbox; and it is never swapped for an upheld hand-off.
      expect((await determine({ ...payload, studentReason: 'Your claim was not upheld.' })).json()).toMatchObject({ status: 'already_sent' });
      const swapped = await determine({ ...payload, determinationCode: 'upheld', studentReason: 'x', moduleOutcomes: [{ moduleCode: 'MOD802', outcome: 'defer' }] });
      expect(swapped.statusCode).toBe(409);
      expect(ecStub.submissions.filter((x) => x.idempotencyKey.includes(claimId))).toHaveLength(0);
    });
  });

  // ── Withdraw ──────────────────────────────────────────────────────────────

  describe('POST /api/v1/ec-claims/:claimId/withdraw', () => {
    it('withdraws a claim and does not trigger SRS', async () => {
      const claimId = await createEcClaim(ctx.app, jwt, {
        assessmentPeriodRef: '2024-25/withdraw',
        affectedModuleCodes: ['MOD901'],
      });

      const res = await ctx.app.inject({
        method:  'POST',
        url:     `/api/v1/ec-claims/${claimId}/withdraw`,
        headers: { authorization: `Bearer ${jwt}` },
        payload: { reason: 'Student requested withdrawal.' },
      });

      expect(res.statusCode).toBe(204);
      expect(ecStub.submissions).toHaveLength(0);

      const detail = await ctx.app.inject({
        method:  'GET',
        url:     `/api/v1/ec-claims/${claimId}`,
        headers: { authorization: `Bearer ${jwt}` },
      });
      expect(detail.json<{ statusCode: string }>().statusCode).toBe('closed');
    });
  });

  // ── Tenant isolation ──────────────────────────────────────────────────────

  describe('Tenant isolation', () => {
    it("one tenant cannot see another tenant's EC claims", async () => {
      const claimId = await createEcClaim(ctx.app, jwt, {
        assessmentPeriodRef: '2024-25/isolation',
        affectedModuleCodes: ['MOD999'],
      });

      const otherJwt = ctx.makeJwt({ roles: ['ec-case-officer'], tenantId: ctx.secondTenantId });
      const res = await ctx.app.inject({
        method:  'GET',
        url:     `/api/v1/ec-claims/${claimId}`,
        headers: { authorization: `Bearer ${otherJwt}` },
      });
      expect(res.statusCode).toBe(404);
    });
  });

  // ── Audit log ─────────────────────────────────────────────────────────────

  describe('Audit log', () => {
    it('write and read operations are both recorded in the audit log', async () => {
      const claimId = await createEcClaim(ctx.app, jwt, {
        assessmentPeriodRef: '2024-25/audit',
        affectedModuleCodes: ['MOD888'],
      });

      // GET triggers audit read entry
      await ctx.app.inject({
        method:  'GET',
        url:     `/api/v1/ec-claims/${claimId}`,
        headers: { authorization: `Bearer ${jwt}` },
      });

      const rows = await ctx.db.execute(sql`
        SELECT action_code FROM wellbeing.audit_log
        WHERE  person_id  = ${PERSON_ID}::uuid
        AND    tenant_id  = ${ctx.tenantId}::uuid
        ORDER  BY recorded_at
      `);

      const codes = (rows as Array<{ action_code: string }>).map((r) => r.action_code);
      expect(codes).toContain('write');
      expect(codes).toContain('read');
    });
  });
});
