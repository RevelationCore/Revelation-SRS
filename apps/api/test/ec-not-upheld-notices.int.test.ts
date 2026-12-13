/**
 * SME-73 (BL-707): a claim the wellbeing service did not uphold is told to the
 * student through core: the outcome, the reason written for them and the EC
 * review route. Core keeps only the notice: no EC claim, no determination,
 * no event, so the claim never reaches board data.
 */
import { randomUUID } from 'node:crypto';

import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { wellbeingServiceJwt } from './helpers/adjustments.js';
import { startTestApp, type TestApp } from './helpers/test-app.js';

let ctx: TestApp;
let registryJwt: string;

beforeAll(async () => {
  ctx = await startTestApp();
  registryJwt = await ctx.makeJwt({ sub: 'registry-nu', roles: ['registry-administrator'] });
}, 120_000);
afterAll(async () => { await ctx?.teardown(); });

async function student(name: string): Promise<string> {
  const res = await ctx.app.inject({ method: 'POST', url: '/api/v1/students', headers: { authorization: `Bearer ${registryJwt}` }, payload: { legalFirstName: name, legalFamilyName: 'NotUpheld' } });
  return res.json<{ personId: string }>().personId;
}

const send = (token: string, personId: string, body: Record<string, unknown>, key?: string) => ctx.app.inject({
  method: 'POST', url: `/api/v1/students/${personId}/ec-not-upheld-notices`,
  headers: { authorization: `Bearer ${token}`, 'x-idempotency-key': key ?? `ec-not-upheld-notice:${String(body['sourceClaimId'])}` },
  payload: body,
});

const count = async (table: string, personId: string) =>
  ((await ctx.db.execute(sql.raw(`SELECT count(*)::int AS n FROM ${table} WHERE person_id = '${personId}'`))) as unknown as Array<{ n: number }>)[0]?.n;

describe('not-upheld EC notices from the wellbeing service (SME-73, BL-707)', () => {
  it('sends one notice with the outcome, the student reason and the review route, and records nothing else', async () => {
    const personId = await student('Nell');
    await ctx.app.inject({ method: 'POST', url: '/api/v1/modules', headers: { authorization: `Bearer ${registryJwt}` }, payload: { code: 'NU101', title: 'Thermodynamics', creditValue: 20 } });
    const sourceClaimId = randomUUID();
    const service = await wellbeingServiceJwt(ctx);
    const body = { sourceClaimId, studentReason: 'Your evidence did not show the circumstances affected the assessment.', moduleCodes: ['NU101', 'NOPE999'] };

    const events = async () => ((await ctx.db.execute(sql`SELECT count(*)::int AS n FROM event_outbox WHERE payload::text LIKE ${`%${personId}%`}`)) as unknown as Array<{ n: number }>)[0]?.n;
    const eventsBefore = await events();
    const first = await send(service, personId, body);
    expect(first.statusCode, first.body).toBe(201);
    const { noticeId } = first.json<{ noticeId: string }>();

    const rows = await ctx.db.execute(sql`SELECT id, notice_kind, subject_entity_type, portal_title, portal_body FROM student_decision_notice WHERE person_id = ${personId}::uuid`) as unknown as
      Array<{ id: string; notice_kind: string; subject_entity_type: string; portal_title: string; portal_body: string }>;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: noticeId, notice_kind: 'ec-outcome', subject_entity_type: 'wellbeing_ec_claim', portal_title: 'Your exceptional circumstances claim has not been upheld' });
    const text = rows[0]!.portal_body;
    expect(text).toContain('Outcome: Not upheld.');
    expect(text).toContain('This applies to NU101 Thermodynamics.');
    expect(text).toContain('Reason: Your evidence did not show the circumstances affected the assessment.');
    expect(text).toContain('Your marks and deadlines are unchanged.');
    expect(text).toMatch(/Office of the Independent Adjudicator|ombudsman/i);

    // No claim, determination or event in core.
    expect(await count('exceptional_circumstances', personId)).toBe(0);
    expect(await events()).toBe(eventsBefore);
    const dets = await ctx.db.execute(sql`SELECT count(*)::int AS n FROM ec_determination d JOIN exceptional_circumstances e ON e.id = d.exceptional_circumstances_id WHERE e.person_id = ${personId}::uuid`) as unknown as Array<{ n: number }>;
    expect(dets[0]?.n).toBe(0);

    // A replay answers with the same notice and sends nothing more.
    const again = await send(service, personId, body);
    expect(again.statusCode).toBe(200);
    expect(again.json()).toEqual({ noticeId });
    const notifications = await ctx.db.execute(sql`SELECT count(*)::int AS n FROM notification WHERE person_id = ${personId}::uuid AND category = 'decision'`) as unknown as Array<{ n: number }>;
    expect(notifications[0]?.n).toBe(1);
  });

  it('takes nothing but the claim, the student reason and module codes, under a key naming the claim', async () => {
    const personId = await student('Ned');
    const service = await wellbeingServiceJwt(ctx);
    const sourceClaimId = randomUUID();
    expect((await send(service, personId, { sourceClaimId, studentReason: 'Not upheld.', notes: 'Internal: GP letter' })).statusCode).toBe(400);
    expect((await send(service, personId, { sourceClaimId, studentReason: 'Not upheld.', determinationRationale: 'Internal' })).statusCode).toBe(400);
    expect((await send(service, personId, { sourceClaimId })).statusCode).toBe(400);
    expect((await send(service, personId, { sourceClaimId, studentReason: 'Not upheld.' }, 'something-else')).statusCode).toBe(422);
    expect((await send(service, randomUUID(), { sourceClaimId, studentReason: 'Not upheld.' })).statusCode).toBe(404);
  });

  it('is the wellbeing service\'s alone', async () => {
    const personId = await student('Nia');
    for (const roles of [['registry-administrator'], ['ec-decision-maker'], ['student']]) {
      const token = await ctx.makeJwt({ roles, srsPersonId: personId });
      expect((await send(token, personId, { sourceClaimId: randomUUID(), studentReason: 'Not upheld.' })).statusCode).toBe(403);
    }
  });
});
