/**
 * ADR-040 decision 1.3 (BL-595): the VLE's person data goes through the
 * delivery-ledger flow F-SIS-VLE-01, not general domain events. A module
 * registration, and an enrolment status change for each of its
 * registrations, sends a snapshot of the registration's current state; the
 * ledger holds it while the person's processing is restricted (BL-285) and
 * sends current state when the hold ends. The VLE connector replies to its
 * own items only.
 */
import { randomUUID } from 'node:crypto';

import { vleConnectorClientId } from '@revelation-srs/auth';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { transitionEnrolment } from './helpers/transition.js';
import { startTestApp, type TestApp } from './helpers/test-app.js';

let ctx: TestApp;
let jwt: string;
let dpoJwt: string;
let vleJwt: string;

beforeAll(async () => {
  ctx = await startTestApp();
  jwt = await ctx.makeJwt();
  dpoJwt = await ctx.makeJwt({ sub: 'dpo-vle', roles: ['dpo'] });
  // A service role binds only to its own client for the tenant (ADR-029).
  vleJwt = await ctx.makeJwt({ sub: 'service-account-srs-vle-svc', name: null, roles: ['vle-connector-service'], azp: vleConnectorClientId(ctx.tenantId) });
}, 120_000);
afterAll(async () => { await ctx?.teardown(); });

const VLE = 'F-SIS-VLE-01';
const auth = (token: string) => ({ authorization: `Bearer ${token}` });

async function post<T>(url: string, payload: unknown, token = jwt): Promise<T> {
  const res = await ctx.app.inject({ method: 'POST', url: `/api/v1${url}`, headers: auth(token), payload: payload as object });
  expect(res.statusCode, res.body).toBe(201);
  return res.json<T>();
}

/** A student registered on a new module offering. */
async function registered(code: string): Promise<{ personId: string; enrolmentId: string; moduleId: string; moduleRegistrationId: string }> {
  const { personId } = await post<{ personId: string }>('/students', { legalFirstName: code, legalFamilyName: 'Vle' });
  const { enrolmentId } = await post<{ enrolmentId: string }>('/enrolments', { personId, modeOfStudyCode: 'full-time', academicYearOfEntry: '2027-28', startDate: '2027-09-20' });
  const { moduleId } = await post<{ moduleId: string }>('/modules', { code, title: `${code} Module`, creditValue: 20 });
  const { academicPeriodId } = await post<{ academicPeriodId: string }>('/academic-periods', { academicYear: '2027-28', periodCode: `${code}-S1`, periodTypeCode: 'semester', startDate: '2027-09-20', endDate: '2028-01-14' });
  const { moduleOfferingId } = await post<{ moduleOfferingId: string }>('/module-offerings', { moduleId, academicPeriodId, deliveryModeCode: 'in-person', capacity: 100 });
  const { moduleRegistrationId } = await post<{ moduleRegistrationId: string }>('/module-registrations', { enrolmentId, moduleOfferingId, registrationDate: '2027-10-01' });
  return { personId, enrolmentId, moduleId, moduleRegistrationId };
}

const vleItems = (moduleRegistrationId: string) => ctx.app.deliveryService.listItems(ctx.tenantId, { flowCode: VLE, subjectId: moduleRegistrationId });

describe('the VLE gets person data only through F-SIS-VLE-01 (ADR-040, BL-595)', () => {
  it('a registration sends a connected snapshot of its current state', async () => {
    const r = await registered('VLE101');
    const [item] = await vleItems(r.moduleRegistrationId);
    expect(item).toMatchObject({
      targetSystem: 'vle', subjectType: 'module_registration', personId: r.personId, fulfilmentModeCode: 'connected', statusCode: 'pending',
      payload: {
        kind: 'registration', moduleRegistrationId: r.moduleRegistrationId, moduleId: r.moduleId, enrolmentId: r.enrolmentId, personId: r.personId,
        registrationStatusCode: 'registered', enrolmentStatusCode: 'enrolled', result: null,
      },
    });
  });

  it('an enrolment status change sends a fresh snapshot, superseding one not yet delivered', async () => {
    const r = await registered('VLE102');
    await transitionEnrolment(ctx, r.enrolmentId, 'intermitting');
    const items = await vleItems(r.moduleRegistrationId);
    expect(items.at(-1)).toMatchObject({ statusCode: 'pending', payload: { enrolmentStatusCode: 'intermitting' } });
    expect(items.slice(0, -1).every((i) => i.statusCode === 'superseded')).toBe(true);
  });

  it('holds a restricted person\'s snapshots, and sends current state when released or lifted', async () => {
    const r = await registered('VLE103');
    const restriction = await post<{ restrictionId: string }>('/rights-restrictions', { personId: r.personId, restrictionTypeCode: 'processing-paused' }, dpoJwt);
    expect((await vleItems(r.moduleRegistrationId)).at(-1)?.statusCode).toBe('held');
    await transitionEnrolment(ctx, r.enrolmentId, 'intermitting');
    const held = await vleItems(r.moduleRegistrationId);
    expect(held.at(-1)).toMatchObject({ statusCode: 'held', payload: { enrolmentStatusCode: 'intermitting' } });
    expect(held.filter((i) => i.statusCode === 'held')).toHaveLength(1);

    await post(`/rights-restrictions/${restriction.restrictionId}/releases`, { flowCode: VLE, groundCode: 'consent' }, dpoJwt);
    const sent = await vleItems(r.moduleRegistrationId);
    // Only the current state goes: the earlier snapshot was superseded while held.
    expect(sent.filter((i) => i.statusCode === 'pending').map((i) => i.payload['enrolmentStatusCode'])).toEqual(['intermitting']);
  });

  it('the VLE connector replies to its own items only, and never to a held one', async () => {
    const r = await registered('VLE104');
    const [item] = await vleItems(r.moduleRegistrationId);
    const ack = (id: string, token = vleJwt) => ctx.app.inject({ method: 'POST', url: `/api/v1/delivery-items/${id}/acknowledge`, headers: auth(token), payload: {} });
    expect((await ack(item!.deliveryItemId)).statusCode).toBe(204);
    expect((await vleItems(r.moduleRegistrationId))[0]?.statusCode).toBe('delivered');

    const library = await ctx.app.deliveryService.request(ctx.tenantId, {
      flowCode: 'F-SIS-LIB-01', subjectType: 'person', subjectId: r.personId, personId: r.personId, idempotencyKey: randomUUID(), payload: {}, summary: 'Library',
    });
    expect((await ack(library!.deliveryItemId)).statusCode).toBe(403);

    const other = await registered('VLE105');
    await post('/rights-restrictions', { personId: other.personId, restrictionTypeCode: 'processing-paused' }, dpoJwt);
    const [heldItem] = await vleItems(other.moduleRegistrationId);
    expect((await ack(heldItem!.deliveryItemId)).statusCode).toBe(409);
  });
});
