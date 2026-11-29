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
});
