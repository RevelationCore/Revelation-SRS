/**
 * BL-285 (SME-33): a processing-paused restriction (UK GDPR Art. 18) stops
 * outbound flows about the person. The delivery ledger still records a
 * hand-off (storage is allowed) but holds it: no event, no staff task, no
 * acknowledgement. Lifting the restriction, or the DPO releasing that one
 * flow on an Art. 18(2) ground, sends it on; withdrawing a release holds it
 * again. Other restriction types do not hold deliveries.
 */
import { randomUUID } from 'node:crypto';

import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { recordApprovedAdjustment } from './helpers/adjustments.js';
import { startTestApp, type TestApp } from './helpers/test-app.js';

let ctx: TestApp;
let jwt: string;
let dpoJwt: string;

beforeAll(async () => {
  ctx    = await startTestApp();
  jwt    = await ctx.makeJwt();
  dpoJwt = await ctx.makeJwt({ sub: 'dpo-restrict', roles: ['dpo'] });
}, 120_000);
afterAll(async () => { await ctx?.teardown(); });

const IAM = 'F-SIS-IAM-01';
const LIB = 'F-SIS-LIB-01';

async function person(name: string): Promise<string> {
  const res = await ctx.app.inject({ method: 'POST', url: '/api/v1/students', headers: { authorization: `Bearer ${jwt}` }, payload: { legalFirstName: name, legalFamilyName: 'Restricted' } });
  expect(res.statusCode).toBe(201);
  return res.json<{ personId: string }>().personId;
}

const hand = (personId: string, flowCode: string) => ctx.app.deliveryService.request(ctx.tenantId, {
  flowCode, subjectType: 'person', subjectId: personId, personId, idempotencyKey: randomUUID(), payload: { accessLevel: 'full' }, summary: 'Account',
});

const status = async (id: string) => ((await ctx.db.execute(sql`SELECT status_code, held_by_restriction_id::text AS held_by FROM delivery_item WHERE id = ${id}::uuid`)) as unknown as Array<{ status_code: string; held_by: string | null }>)[0]!;

const call = (method: 'GET' | 'POST' | 'PATCH', url: string, payload?: unknown, token = dpoJwt) =>
  ctx.app.inject({ method, url: `/api/v1${url}`, headers: { authorization: `Bearer ${token}` }, ...(payload ? { payload } : {}) });

async function restrict(personId: string, restrictionTypeCode = 'processing-paused'): Promise<string> {
  const res = await call('POST', '/rights-restrictions', { personId, restrictionTypeCode });
  expect(res.statusCode, res.body).toBe(201);
  return res.json<{ restrictionId: string }>().restrictionId;
}

// The person is told after the restriction was applied and before the lift (Art. 18(3)).
async function lift(restrictionId: string) {
  await new Promise((r) => setTimeout(r, 5));
  const subjectInformedAt = new Date().toISOString();
  await new Promise((r) => setTimeout(r, 5));
  return call('PATCH', `/rights-restrictions/${restrictionId}/lift`, { liftReasonCode: 'person-withdrew', subjectInformedAt });
}

describe('processing restrictions stop outbound flows (BL-285)', () => {
  it('holds a hand-off made while restricted: kept, not queued, not acknowledgeable; lifting sends it on', async () => {
    const p = await person('Held');
    const restrictionId = await restrict(p);
    const item = (await hand(p, IAM))!;
    expect(item.statusCode).toBe('held');
    expect(await status(item.deliveryItemId)).toEqual({ status_code: 'held', held_by: restrictionId });

    const tasks = await ctx.app.deliveryService.listTasks(ctx.tenantId, { flowCode: IAM });
    expect(tasks.some((t) => t.deliveryItemId === item.deliveryItemId)).toBe(false);
    await expect(ctx.app.deliveryService.acknowledge(ctx.tenantId, item.deliveryItemId, 'person')).rejects.toThrow(/held/);

    expect((await lift(restrictionId)).statusCode).toBe(204);
    expect(await status(item.deliveryItemId)).toEqual({ status_code: 'pending', held_by: null });
    expect((await ctx.app.deliveryService.listTasks(ctx.tenantId, { flowCode: IAM })).some((t) => t.deliveryItemId === item.deliveryItemId)).toBe(true);
  });

  it('holds what was already waiting when the restriction is applied', async () => {
    const p = await person('Waiting');
    const item = (await hand(p, LIB))!;
    expect(item.statusCode).toBe('pending');
    const restrictionId = await restrict(p);
    expect(await status(item.deliveryItemId)).toEqual({ status_code: 'held', held_by: restrictionId });
  });

  it('a DPO release lets one flow through on an Art. 18(2) ground; withdrawing it holds the flow again', async () => {
    const p = await person('Released');
    const restrictionId = await restrict(p);
    const iam = (await hand(p, IAM))!;
    const lib = (await hand(p, LIB))!;

    const released = await call('POST', `/rights-restrictions/${restrictionId}/releases`, { flowCode: IAM, groundCode: 'legal-claims' });
    expect(released.statusCode, released.body).toBe(201);
    const { releaseId } = released.json<{ releaseId: string }>();
    expect((await status(iam.deliveryItemId)).status_code).toBe('pending');
    expect((await status(lib.deliveryItemId)).status_code).toBe('held');
    expect((await hand(p, IAM))!.statusCode).toBe('pending');

    const listed = await call('GET', `/rights-restrictions?personId=${p}`);
    expect(listed.json()).toMatchObject({
      restrictions: [{ restrictionId, restrictionTypeCode: 'processing-paused', releases: [{ releaseId, flowCode: IAM, groundCode: 'legal-claims', releasedBy: 'dpo-restrict' }] }],
      // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment -- asymmetric matcher
      outboundFlows: expect.arrayContaining([IAM, LIB]),
    });
    const [audit] = await ctx.db.execute(sql`SELECT reason_code, source_entity_id::text AS source FROM audit_record WHERE entity_id = ${restrictionId}::uuid AND field_name = 'release'`) as unknown as Array<{ reason_code: string; source: string }>;
    expect(audit).toEqual({ reason_code: 'legal-claims', source: releaseId });

    expect((await call('POST', `/rights-restriction-releases/${releaseId}/withdraw`)).statusCode).toBe(204);
    // The newest IAM item supersedes the first (state sync); it is held again.
    const [latest] = await ctx.db.execute(sql`SELECT status_code FROM delivery_item WHERE person_id = ${p}::uuid AND flow_code = ${IAM} ORDER BY created_at DESC LIMIT 1`) as unknown as Array<{ status_code: string }>;
    expect(latest!.status_code).toBe('held');
    expect((await call('POST', `/rights-restriction-releases/${releaseId}/withdraw`)).statusCode).toBe(409);
  });

  it('refuses a release that is not the DPO\'s to make, or makes no sense', async () => {
    const p = await person('Refused');
    const restrictionId = await restrict(p);
    expect((await call('POST', `/rights-restrictions/${restrictionId}/releases`, { flowCode: 'not-a-flow', groundCode: 'consent' })).statusCode).toBe(422);
    expect((await call('POST', `/rights-restrictions/${restrictionId}/releases`, { flowCode: IAM, groundCode: 'because' })).statusCode).toBe(422);
    const registry = await ctx.makeJwt({ roles: ['registry-administrator'] });
    expect((await call('POST', `/rights-restrictions/${restrictionId}/releases`, { flowCode: IAM, groundCode: 'consent' }, registry)).statusCode).toBe(403);
    expect((await call('POST', `/rights-restrictions/${restrictionId}/releases`, { flowCode: IAM, groundCode: 'consent' })).statusCode).toBe(201);
    expect((await call('POST', `/rights-restrictions/${restrictionId}/releases`, { flowCode: IAM, groundCode: 'consent' })).statusCode).toBe(409);

    const noMarketing = await restrict(p, 'no-marketing');
    expect((await call('POST', `/rights-restrictions/${noMarketing}/releases`, { flowCode: IAM, groundCode: 'consent' })).statusCode).toBe(409);
    expect((await lift(restrictionId)).statusCode).toBe(204);
    expect((await call('POST', `/rights-restrictions/${restrictionId}/releases`, { flowCode: LIB, groundCode: 'consent' })).statusCode).toBe(409);
  });

  it('a no-marketing restriction does not hold deliveries', async () => {
    const p = await person('Marketing');
    await restrict(p, 'no-marketing');
    expect((await hand(p, IAM))!.statusCode).toBe('pending');
  });

  it('stops email and template communications about the person, except about their rights request (stage 2)', async () => {
    const tenantAdmin = await ctx.makeJwt({ roles: ['tenant-administrator'] });
    const address = `restricted.${randomUUID().slice(0, 8)}@student.example.ac.uk`;
    const created = await ctx.app.inject({ method: 'POST', url: '/api/v1/students', headers: { authorization: `Bearer ${jwt}` }, payload: { legalFirstName: 'Mail', legalFamilyName: 'Restricted', emailInstitutional: address } });
    const p = created.json<{ personId: string }>().personId;
    const restrictionId = await restrict(p);
    const mail = (token: string, extra: Record<string, unknown> = {}) => call('POST', '/email/messages', { to: address, subject: 'Hello', bodyText: 'Hello.', ...extra }, token);

    // Found by address, so it is about the person even without personId.
    expect((await mail(jwt)).statusCode).toBe(409);
    expect((await mail(jwt, { purpose: 'rights-request' })).statusCode).toBe(403);
    expect((await mail(dpoJwt)).statusCode).toBe(403);
    expect((await mail(dpoJwt, { purpose: 'rights-request', subject: 'Your request' })).statusCode).toBe(201);

    // Template dispatches are suppressed, on the record.
    const flags = (await call('GET', '/feature-flags', undefined, tenantAdmin)).json<Array<{ flagKey: string; featureFlagId: string }>>();
    const flag = flags.find((f) => f.flagKey === 'communications.channel.email.enabled')!;
    expect((await call('POST', `/feature-flags/${flag.featureFlagId}/assignments`, { variantKey: 'on', activeFrom: new Date(Date.now() - 1000).toISOString() }, tenantAdmin)).statusCode).toBe(201);
    const dispatch = () => call('POST', '/communications/dispatch', {
      templateKey: 'enrolment.welcome', channelCode: 'email', subjectEntityType: 'person', subjectEntityId: p,
      payload: { studentName: 'Mail', institutionName: 'Test University', academicYear: '2026-27' },
    }, jwt);
    expect((await dispatch()).json()).toMatchObject({ statusCode: 'suppressed', suppressionReason: "The person's processing is restricted (UK GDPR Art. 18)" });

    // The DPO releases communications: both go again.
    expect((await call('POST', `/rights-restrictions/${restrictionId}/releases`, { flowCode: 'communications', groundCode: 'consent' })).statusCode).toBe(201);
    expect((await mail(jwt)).statusCode).toBe(201);
    expect((await dispatch()).json()).toMatchObject({ statusCode: 'dispatched' });
  });

  it('holds adjustment instructions to the VLE, not those the SRS applies itself (stage 3)', async () => {
    const enrolFor = async (name: string) => {
      const p = await person(name);
      const e = await ctx.app.inject({ method: 'POST', url: '/api/v1/enrolments', headers: { authorization: `Bearer ${jwt}` }, payload: { personId: p, modeOfStudyCode: 'full-time', academicYearOfEntry: '2027-28', startDate: '2027-09-20' } });
      expect(e.statusCode, e.body).toBe(201);
      return { p, enrolmentId: e.json<{ enrolmentId: string }>().enrolmentId };
    };
    const adjustment = (enrolmentId: string, p: string, sourceCaseId = randomUUID()) => recordApprovedAdjustment(ctx, p, {
      enrolmentId, adjustmentTypeCode: 'extra-time', scopeCode: 'all', validFrom: '2027-09-01T00:00:00.000Z', amount: { value: 25, unitCode: 'percent-of-duration' },
    }, { sourceCaseId });
    const targets = async (adjustmentId: string) => Object.fromEntries(((await ctx.db.execute(sql`
      SELECT target_system, status_code FROM adjustment_distribution WHERE adjustment_id = ${adjustmentId}::uuid`)) as unknown as Array<{ target_system: string; status_code: string }>)
      .map((r) => [r.target_system, r.status_code]));

    // Made while restricted: the VLE instruction is held; attendance and exams are the SRS's own.
    const a = await enrolFor('AdjHeld');
    const restrictionId = await restrict(a.p);
    const made = await adjustment(a.enrolmentId, a.p);
    expect(await targets(made.adjustmentId)).toMatchObject({ vle: 'held', attendance: 'pending', exams: 'pending' });
    expect((await lift(restrictionId)).statusCode).toBe(204);
    expect((await targets(made.adjustmentId))['vle']).toBe('pending');

    // Waiting when the restriction is applied: held; withdrawn while held: superseded, nothing to withdraw.
    const b = await enrolFor('AdjWaiting');
    const sourceCaseId = randomUUID();
    const waiting = await adjustment(b.enrolmentId, b.p, sourceCaseId);
    expect((await targets(waiting.adjustmentId))['vle']).toBe('pending');
    await restrict(b.p);
    expect((await targets(waiting.adjustmentId))['vle']).toBe('held');
    const [vleRow] = await ctx.db.execute(sql`SELECT id::text FROM adjustment_distribution WHERE adjustment_id = ${waiting.adjustmentId}::uuid AND target_system = 'vle'`) as unknown as Array<{ id: string }>;
    await expect(ctx.app.adjustmentService.acknowledgeDistribution(waiting.adjustmentId, vleRow!.id, ctx.tenantId, 'vle')).rejects.toThrow(/held/);
    await ctx.app.adjustmentService.withdrawAuthorisedAdjustment(ctx.tenantId, waiting.adjustmentId,
      { kind: 'wellbeing-case', sourceCaseId, reasonCode: 'no-longer-needed' }, { actorId: 'test', actorType: 'system' });
    expect((await targets(waiting.adjustmentId))['vle']).toBe('superseded');
  });

  it('tells the SRS modules each change, in the change\'s transaction (srs.privacy.restriction-changed, BL-597)', async () => {
    const p = await person('Told');
    const events = async () => (await ctx.db.execute(sql`
      SELECT payload, partition_key FROM event_outbox WHERE event_type = 'srs.privacy.restriction-changed' AND payload->>'personId' = ${p} ORDER BY seq`)) as unknown as Array<{ payload: Record<string, unknown>; partition_key: string }>;
    const restrictionId = await restrict(p);
    const released = await call('POST', `/rights-restrictions/${restrictionId}/releases`, { flowCode: 'rules:engagement', groundCode: 'consent' });
    const { releaseId } = released.json<{ releaseId: string }>();
    expect((await call('POST', `/rights-restriction-releases/${releaseId}/withdraw`)).statusCode).toBe(204);
    expect((await lift(restrictionId)).statusCode).toBe(204);

    const seen = await events();
    expect(seen.map((e) => e.payload)).toEqual([
      { personId: p, restrictionId, restrictionTypeCode: 'processing-paused', state: 'applied', releasedFlowCodes: [] },
      { personId: p, restrictionId, restrictionTypeCode: 'processing-paused', state: 'applied', releasedFlowCodes: ['rules:engagement'] },
      { personId: p, restrictionId, restrictionTypeCode: 'processing-paused', state: 'applied', releasedFlowCodes: [] },
      { personId: p, restrictionId, restrictionTypeCode: 'processing-paused', state: 'lifted', releasedFlowCodes: [] },
    ]);
    // Ordered with the person's other events.
    expect(new Set(seen.map((e) => e.partition_key))).toEqual(new Set([p]));
  });

  it('a refused release tells nobody: the event rolls back with it', async () => {
    const p = await person('Untold');
    const restrictionId = await restrict(p);
    expect((await call('POST', `/rights-restrictions/${restrictionId}/releases`, { flowCode: 'not-a-flow', groundCode: 'consent' })).statusCode).toBe(422);
    const [n] = await ctx.db.execute(sql`SELECT count(*)::int AS n FROM event_outbox WHERE event_type = 'srs.privacy.restriction-changed' AND payload->>'personId' = ${p}`) as unknown as Array<{ n: number }>;
    expect(n!.n).toBe(1);
  });
});
