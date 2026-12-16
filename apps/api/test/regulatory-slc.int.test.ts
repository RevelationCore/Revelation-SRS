/* eslint-disable @typescript-eslint/no-unsafe-assignment */
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import type { IntegrationBusPublisher } from '../src/platform/integration-bus/publisher.js';

import { startTestApp, type TestApp } from './helpers/test-app.js';
import { transitionEnrolment } from './helpers/transition.js';

interface CapturedEvent {
  type: string;
  classification: string;
  payload: unknown;
}

function createSpyBus(events: CapturedEvent[]): IntegrationBusPublisher {
  return {
    isConnected: () => true,
    publish: (
      type: string,
      _version: string,
      _tenantId: string,
      _correlationId: string,
      classification: string,
      payload: unknown,
    ): Promise<void> => {
      events.push({ type, classification, payload });
      return Promise.resolve();
    },
    connect: () => Promise.resolve(),
    close: () => Promise.resolve(),
  } as unknown as IntegrationBusPublisher;
}

let ctx: TestApp;
let jwt: string;
const events: CapturedEvent[] = [];

beforeAll(async () => {
  ctx = await startTestApp({ eventBus: createSpyBus(events) });
  jwt = await ctx.makeJwt();
}, 120_000);

beforeEach(() => { events.length = 0; });

afterAll(async () => {
  await ctx?.teardown();
});

describe('SLC exchange', () => {
  it('generates SLC confirmations from pending triggers and is idempotent', async () => {
    const fixture = await createSlcEnrolment('SLC-CONF-001');

    const first = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/regulatory/slc/confirmations/generate',
      headers: { authorization: `Bearer ${jwt}` },
    });
    expect(first.statusCode).toBe(200);
    const body = first.json<{ processedCount: number; payload: { confirmations: Array<{ enrolmentId: string; slcReference: string }> } }>();
    expect(body.processedCount).toBeGreaterThanOrEqual(1);
    expect(body.payload.confirmations).toContainEqual(
      expect.objectContaining({ enrolmentId: fixture.enrolmentId, slcReference: 'SLC-CONF-001' }),
    );

    const triggerRows = await ctx.db.execute(sql`
      SELECT status_code, sent_at
      FROM enrolment_downstream_trigger
      WHERE tenant_id = ${ctx.tenantId}
        AND enrolment_id = ${fixture.enrolmentId}
        AND trigger_type_code = 'slc-confirmation'
    `) as Array<{ status_code: string; sent_at: string | Date | null }>;
    expect(triggerRows).toEqual([
      expect.objectContaining({ status_code: 'processed', sent_at: expect.anything() }),
    ]);
    expect(events.find((e) => e.type === 'srs.regulatory.slc-confirmation-sent')).toMatchObject({
      classification: 'sensitive',
    });

    const second = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/regulatory/slc/confirmations/generate',
      headers: { authorization: `Bearer ${jwt}` },
    });
    expect(second.statusCode).toBe(200);
    expect(second.json<{ processedCount: number }>().processedCount).toBe(0);
  });

  it('generates status-change notifications and rejects missing SLC references', async () => {
    const fixture = await createSlcEnrolment('SLC-STAT-001');
    await transitionEnrolment(ctx, fixture.enrolmentId, 'withdrawn', { reasonCode: 'student-request' });

    const notification = await ctx.app.inject({
      method: 'POST',
      url: `/api/v1/enrolments/${fixture.enrolmentId}/slc-status-notification`,
      headers: { authorization: `Bearer ${jwt}` },
    });
    expect(notification.statusCode).toBe(200);
    expect(notification.json<{ confirmationType: string; slcReference: string }>())
      .toMatchObject({ confirmationType: 'withdrawal', slcReference: 'SLC-STAT-001' });

    const noRef = await createEnrolment(await createPerson('No', 'Reference'), {});
    const missing = await ctx.app.inject({
      method: 'POST',
      url: `/api/v1/enrolments/${noRef}/slc-status-notification`,
      headers: { authorization: `Bearer ${jwt}` },
    });
    expect(missing.statusCode).toBe(422);
  });

  it('reports the change\'s effective date, that year\'s fee and scheme, and keys each transition separately (BL-296)', async () => {
    const fixture = await createSlcEnrolment('SLC-BL296-01');
    // Recorded from the start of the year, so the changes below fall inside the record.
    const from = new Date('2026-09-01T00:00:00Z');
    await ctx.fixture(sql`UPDATE enrolment SET valid_from = ${from}, recorded_at = ${from} WHERE id = ${fixture.enrolmentId}::uuid`);
    // Two years of fee liability with different fees and schemes: the report must take the year of the change.
    await ctx.fixture(sql`UPDATE fee_liability SET amount_minor_units = 925000, student_finance_scheme_code = 'sfe'
      WHERE enrolment_id = ${fixture.enrolmentId}::uuid AND academic_year = '2027-28'`);
    await ctx.fixture(sql`INSERT INTO fee_liability (tenant_id, enrolment_id, person_id, academic_year, amount_minor_units, student_finance_scheme_code, status_code)
      VALUES (${ctx.tenantId}::uuid, ${fixture.enrolmentId}::uuid, ${fixture.personId}::uuid, '2026-27', 953500, 'saas', 'generated')`);

    const notify = async () => {
      const res = await ctx.app.inject({ method: 'POST', url: `/api/v1/enrolments/${fixture.enrolmentId}/slc-status-notification`, headers: { authorization: `Bearer ${jwt}` } });
      expect(res.statusCode, res.body).toBe(200);
      return res.json<Record<string, unknown>>();
    };

    await transitionEnrolment(ctx, fixture.enrolmentId, 'suspended', { validFrom: new Date('2026-11-03T12:00:00Z') });
    expect(await notify()).toMatchObject({
      confirmationType: 'intermission', eventEffectiveDate: '2026-11-03', academicYear: '2026-27', feeAmount: '9535.00', schemeCode: 'saas', channelCode: 'saas',
    });
    await transitionEnrolment(ctx, fixture.enrolmentId, 'enrolled', { validFrom: new Date('2026-11-20T12:00:00Z') });
    expect(await notify()).toMatchObject({ confirmationType: 'resumption', eventEffectiveDate: '2026-11-20' });
    // A second, legitimate suspension is a second notification, not a duplicate of the first.
    await transitionEnrolment(ctx, fixture.enrolmentId, 'suspended', { validFrom: new Date('2026-12-02T12:00:00Z') });
    expect(await notify()).toMatchObject({ confirmationType: 'intermission', eventEffectiveDate: '2026-12-02' });

    const lines = await ctx.db.execute(sql`SELECT idempotency_key FROM integration_exchange
      WHERE tenant_id = ${ctx.tenantId}::uuid AND exchange_type_code = 'slc-status-change' AND idempotency_key LIKE ${`slc-status:${fixture.enrolmentId}:%`}`) as unknown as Array<{ idempotency_key: string }>;
    expect(new Set(lines.map((l) => l.idempotency_key)).size).toBe(3);
  });

  it('confirms enrolment with the entry year\'s fee and scheme, and the scheme can be set for a year (BL-296)', async () => {
    const fixture = await createSlcEnrolment('SLC-BL296-02');
    await ctx.fixture(sql`UPDATE fee_liability SET amount_minor_units = 925000 WHERE enrolment_id = ${fixture.enrolmentId}::uuid`);
    await ctx.fixture(sql`INSERT INTO fee_liability (tenant_id, enrolment_id, person_id, academic_year, amount_minor_units, status_code)
      VALUES (${ctx.tenantId}::uuid, ${fixture.enrolmentId}::uuid, ${fixture.personId}::uuid, '2026-27', 100, 'generated')`);
    const [entry] = await ctx.db.execute(sql`SELECT id FROM fee_liability WHERE enrolment_id = ${fixture.enrolmentId}::uuid AND academic_year = '2027-28'`) as unknown as Array<{ id: string }>;

    const finance = await ctx.makeJwt({ roles: ['finance-administrator'] });
    const put = (code: string | null, token = finance) => ctx.app.inject({ method: 'PUT', url: `/api/v1/fee-liabilities/${entry!.id}/student-finance-scheme`, headers: { authorization: `Bearer ${token}` }, payload: { studentFinanceSchemeCode: code } });
    expect((await put('sfw', jwt)).statusCode).toBe(403);
    expect((await put('student-finance-mars')).statusCode).toBe(422);
    const set = await put('sfw');
    expect(set.statusCode, set.body).toBe(200);
    expect(set.json<{ studentFinanceSchemeCode: string }>().studentFinanceSchemeCode).toBe('sfw');

    const res = await ctx.app.inject({ method: 'POST', url: '/api/v1/regulatory/slc/confirmations/generate', headers: { authorization: `Bearer ${jwt}` } });
    const mine = res.json<{ payload: { confirmations: Array<Record<string, unknown>> } }>().payload.confirmations.find((c) => c['enrolmentId'] === fixture.enrolmentId);
    expect(mine).toMatchObject({
      confirmationType: 'enrolment', academicYear: '2027-28', eventEffectiveDate: '2027-09-20', feeAmount: '9250.00', schemeCode: 'sfw', channelCode: 'slc-student-information-service',
    });
  });

  it('records inbound notifications, including negative overpayment amounts', async () => {
    const fixture = await createSlcEnrolment('SLC-IN-001');

    const inbound = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/regulatory/slc/notifications',
      headers: { authorization: `Bearer ${jwt}` },
      payload: {
        enrolmentId: fixture.enrolmentId,
        notificationTypeCode: 'overpayment-notified',
        effectiveDate: '2027-11-01',
        amount: '-150.25',
        notificationId: 'SLC-NOT-001',
      },
    });
    expect(inbound.statusCode).toBe(201);
    const notificationId = inbound.json<{ notificationId: string }>().notificationId;
    expect(notificationId).toMatch(/^[0-9a-f-]{36}$/);
    expect(events.find((e) => e.type === 'srs.regulatory.slc-notification-received')).toMatchObject({
      classification: 'sensitive',
    });

    const list = await ctx.app.inject({
      method: 'GET',
      url: `/api/v1/enrolments/${fixture.enrolmentId}/slc-notifications`,
      headers: { authorization: `Bearer ${jwt}` },
    });
    expect(list.statusCode).toBe(200);
    expect(list.json<Array<{ notificationTypeCode: string; amount: string | null }>>()).toContainEqual(
      expect.objectContaining({ notificationTypeCode: 'overpayment-notified', amount: '-150.25' }),
    );
  });

  it('does not expose SLC notifications across tenants', async () => {
    const fixture = await createSlcEnrolment('SLC-TENANT-001');
    await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/regulatory/slc/notifications',
      headers: { authorization: `Bearer ${jwt}` },
      payload: {
        enrolmentId: fixture.enrolmentId,
        notificationTypeCode: 'payment-received',
        effectiveDate: '2027-11-01',
        amount: '100.00',
      },
    });

    const secondTenantJwt = await ctx.makeJwt({ tenantId: ctx.secondTenantId });
    const res = await ctx.app.inject({
      method: 'GET',
      url: `/api/v1/enrolments/${fixture.enrolmentId}/slc-notifications`,
      headers: { authorization: `Bearer ${secondTenantJwt}` },
    });
    expect(res.statusCode).toBe(404);
  });
});

describe('SLC confirmation submission approval workflow', () => {
  it('approving a submission request submits exactly the previewed batch', async () => {
    const fixture = await createSlcEnrolment('SLC-WF-001');

    const request = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/regulatory/slc/confirmations/requests',
      headers: { authorization: `Bearer ${jwt}` },
      payload: {},
    });
    expect(request.statusCode).toBe(202);
    const { workflowInstanceId, recordCount } = request.json<{ workflowInstanceId: string; recordCount: number }>();
    expect(recordCount).toBeGreaterThanOrEqual(1);

    const pending = await ctx.app.inject({
      method: 'GET',
      url: '/api/v1/regulatory/slc/confirmations/requests',
      headers: { authorization: `Bearer ${jwt}` },
    });
    expect(pending.statusCode).toBe(200);
    expect(pending.json<Array<{ workflowInstanceId: string }>>().some(r => r.workflowInstanceId === workflowInstanceId)).toBe(true);

    // Another trigger arrives after the request snapshot was taken — it must
    // not be swept up in this approval.
    const later = await createSlcEnrolment('SLC-WF-002');

    const decide = await ctx.app.inject({
      method: 'POST',
      url: `/api/v1/regulatory/slc/confirmations/requests/${workflowInstanceId}/decision`,
      headers: { authorization: `Bearer ${ctx.asDecider(jwt)}` },
      payload: { decisionCode: 'approved' },
    });
    expect(decide.statusCode).toBe(200);
    expect(decide.json<{ processedCount: number }>().processedCount).toBe(recordCount);

    const triggerRows = await ctx.db.execute(sql`
      SELECT status_code FROM enrolment_downstream_trigger
      WHERE tenant_id = ${ctx.tenantId} AND enrolment_id = ${fixture.enrolmentId} AND trigger_type_code = 'slc-confirmation'
    `) as Array<{ status_code: string }>;
    expect(triggerRows[0]?.status_code).toBe('processed');

    // The later-arriving trigger was not part of the approved batch, so it's
    // still pending.
    const laterTriggerRows = await ctx.db.execute(sql`
      SELECT status_code FROM enrolment_downstream_trigger
      WHERE tenant_id = ${ctx.tenantId} AND enrolment_id = ${later.enrolmentId} AND trigger_type_code = 'slc-confirmation'
    `) as Array<{ status_code: string }>;
    expect(laterTriggerRows[0]?.status_code).toBe('pending');
  });

  it('a rejected request does not submit anything, and cannot be decided twice', async () => {
    await createSlcEnrolment('SLC-WF-003');

    const request = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/regulatory/slc/confirmations/requests',
      headers: { authorization: `Bearer ${jwt}` },
      payload: {},
    });
    const { workflowInstanceId } = request.json<{ workflowInstanceId: string }>();

    const decide = await ctx.app.inject({
      method: 'POST',
      url: `/api/v1/regulatory/slc/confirmations/requests/${workflowInstanceId}/decision`,
      headers: { authorization: `Bearer ${ctx.asDecider(jwt)}` },
      payload: { decisionCode: 'rejected', reason: 'Awaiting revised data' },
    });
    expect(decide.statusCode).toBe(200);
    expect(decide.json<{ processedCount: number }>().processedCount).toBe(0);

    const secondDecide = await ctx.app.inject({
      method: 'POST',
      url: `/api/v1/regulatory/slc/confirmations/requests/${workflowInstanceId}/decision`,
      headers: { authorization: `Bearer ${ctx.asDecider(jwt)}` },
      payload: { decisionCode: 'approved' },
    });
    expect(secondDecide.statusCode).toBe(422);
  });

  it('rejects a submission request when a role lacking regulatory:decide tries to decide it', async () => {
    await createSlcEnrolment('SLC-WF-004');
    const request = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/regulatory/slc/confirmations/requests',
      headers: { authorization: `Bearer ${jwt}` },
      payload: {},
    });
    const { workflowInstanceId } = request.json<{ workflowInstanceId: string }>();

    const moduleTutorJwt = await ctx.makeJwt({ roles: ['module-tutor'] });
    const decide = await ctx.app.inject({
      method: 'POST',
      url: `/api/v1/regulatory/slc/confirmations/requests/${workflowInstanceId}/decision`,
      headers: { authorization: `Bearer ${ctx.asDecider(moduleTutorJwt)}` },
      payload: { decisionCode: 'approved' },
    });
    expect(decide.statusCode).toBe(403);
  });
});

async function createPerson(legalFirstName: string, legalFamilyName: string): Promise<string> {
  const res = await ctx.app.inject({
    method: 'POST',
    url: '/api/v1/students',
    headers: { authorization: `Bearer ${jwt}` },
    payload: { legalFirstName, legalFamilyName },
  });
  expect(res.statusCode).toBe(201);
  return res.json<{ personId: string }>().personId;
}

async function createSlcEnrolment(slcReference: string): Promise<{ personId: string; enrolmentId: string }> {
  const personId = await createPerson('Slc', slcReference.slice(-3));
  const enrolmentId = await createEnrolment(personId, { slcReference, fundingSourceCode: 'slc' });
  return { personId, enrolmentId };
}

async function createEnrolment(
  personId: string,
  overrides: { slcReference?: string; fundingSourceCode?: string },
): Promise<string> {
  const res = await ctx.app.inject({
    method: 'POST',
    url: '/api/v1/enrolments',
    headers: { authorization: `Bearer ${jwt}` },
    payload: {
      personId,
      modeOfStudyCode: 'full-time',
      academicYearOfEntry: '2027-28',
      startDate: '2027-09-20',
      feeBandCode: 'home-undergraduate',
      ...overrides,
    },
  });
  expect(res.statusCode).toBe(201);
  return res.json<{ enrolmentId: string }>().enrolmentId;
}
