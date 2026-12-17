/**
 * ADR-040 Guard 4 (BL-602), Art. 19 recipient notices. When a restriction is
 * applied, each recipient the person's data was sent to is told, by a
 * delivery item on the flow it went by, in the same transaction; a recipient
 * never sent anything is not. A notice is never held. The DPO may close one
 * as an accepted exception, with a coded reason and a source record. When
 * the restriction is lifted, each recipient told of it is told again,
 * unless the tenant turns that off.
 */
import { randomUUID } from 'node:crypto';

import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { IntegrationBusPublisher } from '../src/platform/integration-bus/publisher.js';

import { startTestApp, type TestApp } from './helpers/test-app.js';

let ctx: TestApp;
let jwt: string;
let dpoJwt: string;
let adminJwt: string;
const bus = { isConnected: () => true, publish: () => Promise.resolve() } as unknown as IntegrationBusPublisher;

beforeAll(async () => {
  ctx = await startTestApp({ eventBus: bus });
  jwt = await ctx.makeJwt();
  dpoJwt = await ctx.makeJwt({ sub: 'notice-dpo', roles: ['dpo'] });
  adminJwt = await ctx.makeJwt({ sub: 'notice-admin', roles: ['tenant-administrator'] });
}, 120_000);
afterAll(async () => { await ctx?.teardown(); });

async function call<T>(method: 'GET' | 'POST' | 'PATCH', url: string, payload?: unknown, token = jwt): Promise<{ status: number; body: T }> {
  const res = await ctx.app.inject({ method, url: `/api/v1${url}`, headers: { authorization: `Bearer ${token}` }, ...(payload ? { payload: payload as Record<string, unknown> } : {}) });
  return { status: res.statusCode, body: (res.body ? res.json<T>() : undefined) as T };
}

/** A student whose library access was delivered and whose SLC confirmation was sent; the other manual items are still waiting. */
async function studentWithRecipients(): Promise<string> {
  const personId = (await call<{ personId: string }>('POST', '/students', { legalFirstName: 'Notice', legalFamilyName: randomUUID().slice(0, 6) })).body.personId;
  const e = await call<{ enrolmentId: string }>('POST', '/enrolments', {
    personId, modeOfStudyCode: 'full-time', academicYearOfEntry: '2027-28', startDate: '2027-09-20', feeBandCode: 'home-undergraduate',
    slcReference: `SLC-N-${randomUUID().slice(0, 6)}`, fundingSourceCode: 'slc',
  });
  expect(e.status).toBe(201);
  const [lib] = (await ctx.db.execute(sql`SELECT id::text FROM delivery_item WHERE person_id = ${personId}::uuid AND flow_code = 'F-SIS-LIB-01'`)) as unknown as Array<{ id: string }>;
  expect((await call('POST', `/delivery-items/${lib!.id}/acknowledge`, {}, adminJwt)).status).toBe(204);
  expect((await call('POST', '/regulatory/slc/confirmations/generate')).status).toBe(200);
  return personId;
}

const restrict = async (personId: string) =>
  (await call<{ restrictionId: string }>('POST', '/rights-restrictions', { personId, restrictionTypeCode: 'processing-paused' }, dpoJwt)).body.restrictionId;
const notices = async (restrictionId: string) =>
  (await call<Array<{ deliveryItemId: string; flowCode: string; statusCode: string; notice: string }>>('GET', `/rights-restrictions/${restrictionId}/notices`, undefined, dpoJwt)).body;
async function lift(restrictionId: string) {
  await new Promise((r) => setTimeout(r, 5));
  return call('PATCH', `/rights-restrictions/${restrictionId}/lift`, { liftReasonCode: 'person-withdrew', subjectInformedAt: new Date().toISOString() }, dpoJwt);
}

describe('Art. 19 notices to recipients (ADR-040 3, BL-602)', () => {
  it('tells each recipient the data went to, and no one else; the notices are not held; lifting tells them again', async () => {
    const personId = await studentWithRecipients();
    const recipients = await call<Array<{ flowCode: string }>>('GET', `/rights-restrictions/recipients?personId=${personId}`, undefined, dpoJwt);
    expect(recipients.body.map((r) => r.flowCode)).toEqual(['F-SIS-LIB-01', 'F-SIS-SLC-01']);

    const restrictionId = await restrict(personId);
    const applied = await notices(restrictionId);
    expect(applied.map((n) => [n.flowCode, n.notice, n.statusCode])).toEqual([
      ['F-SIS-LIB-01', 'restriction-applied', 'pending'],
      ['F-SIS-SLC-01', 'restriction-applied', 'pending'],
    ]);
    // The payload names the recipient's reference for the person, and no reason.
    const [item] = (await ctx.db.execute(sql`SELECT payload, fulfilment_mode_code FROM delivery_item WHERE id = ${applied[1]!.deliveryItemId}::uuid`)) as unknown as Array<{ payload: Record<string, unknown>; fulfilment_mode_code: string }>;
    expect(Object.keys(item!.payload).sort()).toEqual(['effectiveAt', 'notice', 'personRef', 'restrictionId']);
    expect(item!.fulfilment_mode_code).toBe('manual');
    // The other waiting items are held; the notices are not.
    const [heldCount] = (await ctx.db.execute(sql`SELECT count(*)::int AS n FROM delivery_item WHERE person_id = ${personId}::uuid AND status_code = 'held'`)) as unknown as Array<{ n: number }>;
    expect(heldCount!.n).toBeGreaterThan(0);

    // The library is told; the SLC notice is closed as an accepted exception, with a code and its source record.
    expect((await call('POST', `/delivery-items/${applied[0]!.deliveryItemId}/acknowledge`, {}, adminJwt)).status).toBe(204);
    expect((await call('POST', `/restriction-notices/${applied[1]!.deliveryItemId}/accepted-exception`, { reasonCode: 'because', sourceEntityType: 'rights_decision', sourceEntityId: randomUUID() }, dpoJwt)).status).toBe(422);
    const decisionId = randomUUID();
    expect((await call('POST', `/restriction-notices/${applied[1]!.deliveryItemId}/accepted-exception`, { reasonCode: 'recipient-is-regulator-statutory', sourceEntityType: 'rights_decision', sourceEntityId: decisionId }, dpoJwt)).status).toBe(204);
    const [closed] = (await ctx.db.execute(sql`SELECT status_code, exception_reason_code, exception_source_id::text FROM delivery_item WHERE id = ${applied[1]!.deliveryItemId}::uuid`)) as unknown as Array<{ status_code: string; exception_reason_code: string; exception_source_id: string }>;
    expect(closed).toEqual({ status_code: 'accepted-exception', exception_reason_code: 'recipient-is-regulator-statutory', exception_source_id: decisionId });
    // Only the DPO's role may.
    expect((await call('POST', `/restriction-notices/${applied[0]!.deliveryItemId}/accepted-exception`, { reasonCode: 'disproportionate-effort', sourceEntityType: 'rights_decision', sourceEntityId: decisionId }, adminJwt)).status).toBe(403);

    expect((await lift(restrictionId)).status).toBe(204);
    const after = await notices(restrictionId);
    expect(after.filter((n) => n.notice === 'restriction-lifted').map((n) => n.flowCode)).toEqual(['F-SIS-LIB-01', 'F-SIS-SLC-01']);
  });

  it('a person whose data went nowhere gets no notices; with notifyRecipientsOnLift off, lifting tells no one', async () => {
    const nobody = (await call<{ personId: string }>('POST', '/students', { legalFirstName: 'Quiet', legalFamilyName: 'Person' })).body.personId;
    expect(await notices(await restrict(nobody))).toEqual([]);

    const personId = await studentWithRecipients();
    expect((await call('PATCH', '/tenant/configuration', { privacy: { restriction: { notifyRecipientsOnLift: false } } }, adminJwt)).status).toBe(200);
    try {
      const restrictionId = await restrict(personId);
      expect(await notices(restrictionId)).toHaveLength(2);
      expect((await lift(restrictionId)).status).toBe(204);
      expect((await notices(restrictionId)).filter((n) => n.notice === 'restriction-lifted')).toEqual([]);
    } finally {
      await call('PATCH', '/tenant/configuration', { privacy: { restriction: { notifyRecipientsOnLift: true } } }, adminJwt);
    }
  });
});
