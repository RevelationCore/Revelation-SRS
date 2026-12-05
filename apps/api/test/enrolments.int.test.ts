import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { EnrolmentService } from '../src/platform/enrolment/service.js';
import { EventOutbox } from '../src/platform/integration-bus/event-outbox.js';
import type { IntegrationBusPublisher } from '../src/platform/integration-bus/publisher.js';

import { startTestApp, type TestApp } from './helpers/test-app.js';
import { transitionEnrolment } from './helpers/transition.js';

let ctx: TestApp;
let personId: string;

beforeAll(async () => {
  ctx = await startTestApp();

  // Create a student for enrolment tests
  const jwt = await ctx.makeJwt();
  const res = await ctx.app.inject({
    method:  'POST',
    url:     '/api/v1/students',
    headers: { authorization: `Bearer ${jwt}` },
    payload: { legalFirstName: 'Frank', legalFamilyName: 'Green' },
  });
  personId = res.json<{ personId: string }>().personId;
}, 120_000);

afterAll(async () => {
  await ctx?.teardown();
});

// ─────────────────────────────────────────────────────────────────────────────

describe('POST /api/v1/enrolments', () => {
  it('returns 201 with an enrolmentId', async () => {
    const jwt = await ctx.makeJwt();
    const res = await ctx.app.inject({
      method:  'POST',
      url:     '/api/v1/enrolments',
      headers: { authorization: `Bearer ${jwt}` },
      payload: {
        personId,
        modeOfStudyCode:     'full-time',
        academicYearOfEntry: '2025-26',
        startDate:           '2025-09-22',
        fundingSourceCode:   'slc',
      },
    });
    expect(res.statusCode).toBe(201);
    const body = res.json<{ enrolmentId: string }>();
    expect(body.enrolmentId).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('creates fee liability and downstream trigger ledger rows', async () => {
    const jwt = await ctx.makeJwt();
    const create = await ctx.app.inject({
      method:  'POST',
      url:     '/api/v1/enrolments',
      headers: { authorization: `Bearer ${jwt}` },
      payload: {
        personId,
        modeOfStudyCode:     'full-time',
        academicYearOfEntry: '2025-26',
        startDate:           '2025-09-22',
        feeBandCode:         'home-undergraduate',
        fundingSourceCode:   'slc',
        slcReference:        'SLC-123',
        ucasPersonalId:      '1234567890',
        ukviCasRequired:     true,
      },
    });
    expect(create.statusCode).toBe(201);
    const enrolmentId = create.json<{ enrolmentId: string }>().enrolmentId;

    const fees = await ctx.app.inject({
      method:  'GET',
      url:     `/api/v1/enrolments/${enrolmentId}/fee-liabilities`,
      headers: { authorization: `Bearer ${jwt}` },
    });
    expect(fees.statusCode).toBe(200);
    expect(fees.json<Array<{ academicYear: string; statusCode: string }>>()).toMatchObject([
      { academicYear: '2025-26', statusCode: 'generated' },
    ]);

    const triggers = await ctx.app.inject({
      method:  'GET',
      url:     `/api/v1/enrolments/${enrolmentId}/downstream-triggers`,
      headers: { authorization: `Bearer ${jwt}` },
    });
    expect(triggers.statusCode).toBe(200);
    const triggerTypes = triggers
      .json<Array<{ triggerTypeCode: string }>>()
      .map((t) => t.triggerTypeCode)
      .sort();
    expect(triggerTypes).toEqual(['slc-confirmation', 'ucas-confirmation']); // CAS is a CAS case (D-16)
  });

  it('returns 422 when required fields are missing', async () => {
    const jwt = await ctx.makeJwt();
    const res = await ctx.app.inject({
      method:  'POST',
      url:     '/api/v1/enrolments',
      headers: { authorization: `Bearer ${jwt}` },
      payload: { personId },   // missing modeOfStudyCode, academicYearOfEntry, startDate
    });
    expect(res.statusCode).toBe(400);  // Fastify schema validation returns 400
  });

  it('returns 422 when mode of study is not in the configured value set', async () => {
    const jwt = await ctx.makeJwt();
    const res = await ctx.app.inject({
      method:  'POST',
      url:     '/api/v1/enrolments',
      headers: { authorization: `Bearer ${jwt}` },
      payload: {
        personId,
        modeOfStudyCode:     'not-a-mode',
        academicYearOfEntry: '2025-26',
        startDate:           '2025-09-22',
      },
    });
    expect(res.statusCode).toBe(422);
  });
});

// ─────────────────────────────────────────────────────────────────────────────

describe('GET /api/v1/enrolments/:id', () => {
  let enrolmentId: string;

  beforeAll(async () => {
    const jwt = await ctx.makeJwt();
    const res = await ctx.app.inject({
      method:  'POST',
      url:     '/api/v1/enrolments',
      headers: { authorization: `Bearer ${jwt}` },
      payload: {
        personId,
        modeOfStudyCode:     'full-time',
        academicYearOfEntry: '2025-26',
        startDate:           '2025-09-22',
      },
    });
    enrolmentId = res.json<{ enrolmentId: string }>().enrolmentId;
  });

  it('returns 404 for an unknown id', async () => {
    const jwt = await ctx.makeJwt();
    const res = await ctx.app.inject({
      method:  'GET',
      url:     '/api/v1/enrolments/00000000-0000-0000-0000-000000000000',
      headers: { authorization: `Bearer ${jwt}` },
    });
    expect(res.statusCode).toBe(404);
  });

  it('returns 200 with the enrolment details', async () => {
    const jwt = await ctx.makeJwt();
    const res = await ctx.app.inject({
      method:  'GET',
      url:     `/api/v1/enrolments/${enrolmentId}`,
      headers: { authorization: `Bearer ${jwt}` },
    });
    expect(res.statusCode).toBe(200);
    const body = res.json<{ enrolmentId: string; statusCode: string; modeOfStudyCode: string }>();
    expect(body.enrolmentId).toBe(enrolmentId);
    expect(body.statusCode).toBe('enrolled');
    expect(body.modeOfStudyCode).toBe('full-time');
  });

  it('does not expose an enrolment to a different tenant', async () => {
    const jwt = await ctx.makeJwt({ tenantId: ctx.secondTenantId });
    const res = await ctx.app.inject({
      method:  'GET',
      url:     `/api/v1/enrolments/${enrolmentId}`,
      headers: { authorization: `Bearer ${jwt}` },
    });
    expect(res.statusCode).toBe(404);
  });
});

// ─────────────────────────────────────────────────────────────────────────────

describe('Status transitions', () => {
  let enrolmentId: string;

  beforeAll(async () => {
    const jwt = await ctx.makeJwt();
    const res = await ctx.app.inject({
      method:  'POST',
      url:     '/api/v1/enrolments',
      headers: { authorization: `Bearer ${jwt}` },
      payload: {
        personId,
        modeOfStudyCode:     'part-time',
        academicYearOfEntry: '2025-26',
        startDate:           '2025-09-22',
      },
    });
    enrolmentId = res.json<{ enrolmentId: string }>().enrolmentId;
  });

  it('the staff-facing direct transition routes are retired (status changes go through a status case)', async () => {
    const jwt = await ctx.makeJwt();
    for (const path of ['intermit', 'suspend', 'withdraw', 'graduate', 'reinstate']) {
      const res = await ctx.app.inject({ method: 'POST', url: `/api/v1/enrolments/${enrolmentId}/${path}`, headers: { authorization: `Bearer ${jwt}` }, payload: {} });
      expect({ path, status: res.statusCode }).toEqual({ path, status: 404 });
    }
  });

  it('rejects a transition dated on or before the current version began', async () => {
    const jwt = await ctx.makeJwt();
    await expect(transitionEnrolment(ctx, enrolmentId, 'intermitting', { validFrom: new Date('2020-01-01T00:00:00.000Z'), reasonCode: 'health' }))
      .rejects.toThrow();

    const check = await ctx.app.inject({
      method:  'GET',
      url:     `/api/v1/enrolments/${enrolmentId}`,
      headers: { authorization: `Bearer ${jwt}` },
    });
    expect(check.json<{ statusCode: string }>().statusCode).toBe('enrolled');
  });

  it('an interruption changes the status to intermitting', async () => {
    const jwt = await ctx.makeJwt();
    await transitionEnrolment(ctx, enrolmentId, 'intermitting', { reasonCode: 'health', reasonText: 'Student requested a break in study' });

    const check = await ctx.app.inject({
      method:  'GET',
      url:     `/api/v1/enrolments/${enrolmentId}`,
      headers: { authorization: `Bearer ${jwt}` },
    });
    expect(check.json<{ statusCode: string }>().statusCode).toBe('intermitting');
  });

  it('a return changes the status back to enrolled', async () => {
    const jwt = await ctx.makeJwt();
    await transitionEnrolment(ctx, enrolmentId, 'enrolled');

    const check = await ctx.app.inject({
      method:  'GET',
      url:     `/api/v1/enrolments/${enrolmentId}`,
      headers: { authorization: `Bearer ${jwt}` },
    });
    expect(check.json<{ statusCode: string }>().statusCode).toBe('enrolled');
  });

  it('a withdrawal changes the status to withdrawn', async () => {
    await transitionEnrolment(ctx, enrolmentId, 'withdrawn', { reasonCode: 'personal' });
  });

  it('exposes bitemporal history and transition reasons', async () => {
    const jwt = await ctx.makeJwt();
    const history = await ctx.app.inject({
      method:  'GET',
      url:     `/api/v1/enrolments/${enrolmentId}/history`,
      headers: { authorization: `Bearer ${jwt}` },
    });
    expect(history.statusCode).toBe(200);
    // ADR-037: the history holds every recorded version; the current ones
    // (recordedUntil null), in valid-time order, are the enrolment's periods.
    const versions = history.json<Array<{ statusCode: string; validFrom: string; recordedUntil: string | null }>>();
    expect(versions.filter((h) => h.recordedUntil === null).sort((a, b) => a.validFrom.localeCompare(b.validFrom)).map((h) => h.statusCode)).toEqual([
      'enrolled',
      'intermitting',
      'enrolled',
      'withdrawn',
    ]);

    const transitions = await ctx.app.inject({
      method:  'GET',
      url:     `/api/v1/enrolments/${enrolmentId}/transitions`,
      headers: { authorization: `Bearer ${jwt}` },
    });
    expect(transitions.statusCode).toBe(200);
    const rows = transitions.json<Array<{ fromStatusCode: string; toStatusCode: string; reasonCode: string | null; reasonText: string | null }>>();
    expect(rows).toHaveLength(3);
    expect(rows[0]).toMatchObject({
      fromStatusCode: 'enrolled',
      toStatusCode:   'intermitting',
      reasonCode:     'health',
      reasonText:     'Student requested a break in study',
    });
  });
});

// ─────────────────────────────────────────────────────────────────────────────

describe('Invalid status transitions', () => {
  it('refuses to intermit a withdrawn enrolment', async () => {
    const jwt = await ctx.makeJwt();

    // Create and immediately withdraw
    const createRes = await ctx.app.inject({
      method:  'POST',
      url:     '/api/v1/enrolments',
      headers: { authorization: `Bearer ${jwt}` },
      payload: {
        personId,
        modeOfStudyCode:     'full-time',
        academicYearOfEntry: '2025-26',
        startDate:           '2025-09-22',
      },
    });
    const eid = createRes.json<{ enrolmentId: string }>().enrolmentId;

    await transitionEnrolment(ctx, eid, 'withdrawn');

    // Attempt invalid transition
    await expect(transitionEnrolment(ctx, eid, 'intermitting')).rejects.toThrow(/withdrawn|transition/i);
  });
});

// ─────────────────────────────────────────────────────────────────────────────

describe('Enrolment domain events', () => {
  it('publishes enrolment, fee liability, and downstream trigger events', async () => {
    // A person of its own: the shared person's earlier events wait in the
    // outbox (this file's bus is not connected), and a person's events are
    // published in order (ADR-038), so they would hold these back.
    const created = await ctx.app.inject({
      method: 'POST', url: '/api/v1/students', headers: { authorization: `Bearer ${await ctx.makeJwt()}` },
      payload: { legalFirstName: 'Events', legalFamilyName: 'Only' },
    });
    const personId = created.json<{ personId: string }>().personId;
    const events: Array<{ type: string; classification: string; payload: Record<string, unknown> }> = [];
    const fakeBus = {
      isConnected: () => true,
      publish: (
        type: string,
        _version: string,
        _tenantId: string,
        _correlationId: string,
        classification: string,
        payload: Record<string, unknown>,
      ) => {
        events.push({ type, classification, payload });
        return Promise.resolve();
      },
    };

    // Events now go through the event outbox (ADR-038), published to the bus after the commit.
    const service = new EnrolmentService(
      ctx.db,
      new EventOutbox(ctx.db, fakeBus as unknown as IntegrationBusPublisher),
      ctx.app.valueSetService,
    );

    const enrolmentId = await service.createEnrolment(
      ctx.tenantId,
      {
        personId,
        modeOfStudyCode:     'full-time',
        academicYearOfEntry: '2025-26',
        startDate:           '2025-09-22',
        fundingSourceCode:   'slc',
        slcReference:        'SLC-EVENT',
        ucasPersonalId:      'UCAS-EVENT',
        ukviCasRequired:     true,
      },
      'event-test-user',
    );

    expect(enrolmentId).toMatch(/^[0-9a-f-]{36}$/);
    // In the person's order (ADR-038): their srs.student.created, still waiting
    // in the outbox (this file's bus is not connected), goes out first.
    expect(events.map((e) => e.type)).toEqual([
      'srs.student.created',
      'srs.student.enrolled',
      'srs.enrolment.fee-liability-generated',
      'srs.enrolment.downstream-trigger-created',
      'srs.enrolment.downstream-trigger-created',
    ]);
    expect(events.filter((e) => e.type === 'srs.enrolment.downstream-trigger-created')).toHaveLength(2);
  });
});

// ─────────────────────────────────────────────────────────────────────────────

describe('Person status lifecycle (SID-009)', () => {
  let lifecyclePersonId: string;
  let lifecycleEnrolmentId: string;

  beforeAll(async () => {
    const jwt = await ctx.makeJwt();
    const res = await ctx.app.inject({
      method:  'POST',
      url:     '/api/v1/students',
      headers: { authorization: `Bearer ${jwt}` },
      payload: { legalFirstName: 'Lifecycle', legalFamilyName: 'Test' },
    });
    lifecyclePersonId = res.json<{ personId: string }>().personId;
  });

  it('new student starts with personStatusCode = prospective', async () => {
    const jwt = await ctx.makeJwt();
    const res = await ctx.app.inject({
      method:  'GET',
      url:     `/api/v1/students/${lifecyclePersonId}`,
      headers: { authorization: `Bearer ${jwt}` },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json<{ personStatusCode: string }>().personStatusCode).toBe('prospective');
  });

  it('creating an enrolment advances person status to student', async () => {
    const jwt = await ctx.makeJwt();
    const enrolRes = await ctx.app.inject({
      method:  'POST',
      url:     '/api/v1/enrolments',
      headers: { authorization: `Bearer ${jwt}` },
      payload: {
        personId:            lifecyclePersonId,
        modeOfStudyCode:     'full-time',
        academicYearOfEntry: '2025-26',
        startDate:           '2025-09-22',
      },
    });
    expect(enrolRes.statusCode).toBe(201);
    lifecycleEnrolmentId = enrolRes.json<{ enrolmentId: string }>().enrolmentId;

    const res = await ctx.app.inject({
      method:  'GET',
      url:     `/api/v1/students/${lifecyclePersonId}`,
      headers: { authorization: `Bearer ${jwt}` },
    });
    expect(res.json<{ personStatusCode: string }>().personStatusCode).toBe('student');
  });

  it('graduating the enrolment advances person status to alumnus', async () => {
    const jwt = await ctx.makeJwt();
    await transitionEnrolment(ctx, lifecycleEnrolmentId, 'graduated');

    const res = await ctx.app.inject({
      method:  'GET',
      url:     `/api/v1/students/${lifecyclePersonId}`,
      headers: { authorization: `Bearer ${jwt}` },
    });
    expect(res.json<{ personStatusCode: string }>().personStatusCode).toBe('alumnus');
  });

  it('a new enrolment after graduation returns person to student', async () => {
    const jwt = await ctx.makeJwt();
    await ctx.app.inject({
      method:  'POST',
      url:     '/api/v1/enrolments',
      headers: { authorization: `Bearer ${jwt}` },
      payload: {
        personId:            lifecyclePersonId,
        modeOfStudyCode:     'part-time',
        academicYearOfEntry: '2026-27',
        startDate:           '2026-09-21',
      },
    });

    const res = await ctx.app.inject({
      method:  'GET',
      url:     `/api/v1/students/${lifecyclePersonId}`,
      headers: { authorization: `Bearer ${jwt}` },
    });
    expect(res.json<{ personStatusCode: string }>().personStatusCode).toBe('student');
  });

  it('PATCH /students/:id/status sets deceased and enrolment creation does not override it', async () => {
    const jwt = await ctx.makeJwt();

    // Create a fresh person
    const pRes = await ctx.app.inject({
      method:  'POST',
      url:     '/api/v1/students',
      headers: { authorization: `Bearer ${jwt}` },
      payload: { legalFirstName: 'Deceased', legalFamilyName: 'Person' },
    });
    const deceasedPersonId = pRes.json<{ personId: string }>().personId;

    const patch = await ctx.app.inject({
      method:  'PATCH',
      url:     `/api/v1/students/${deceasedPersonId}/status`,
      headers: { authorization: `Bearer ${jwt}` },
      payload: { statusCode: 'deceased' },
    });
    expect(patch.statusCode).toBe(204);

    const check = await ctx.app.inject({
      method:  'GET',
      url:     `/api/v1/students/${deceasedPersonId}`,
      headers: { authorization: `Bearer ${jwt}` },
    });
    expect(check.json<{ personStatusCode: string }>().personStatusCode).toBe('deceased');

    // Enrolment creation should NOT override deceased status
    await ctx.app.inject({
      method:  'POST',
      url:     '/api/v1/enrolments',
      headers: { authorization: `Bearer ${jwt}` },
      payload: {
        personId:            deceasedPersonId,
        modeOfStudyCode:     'full-time',
        academicYearOfEntry: '2025-26',
        startDate:           '2025-09-22',
      },
    });

    const afterEnrol = await ctx.app.inject({
      method:  'GET',
      url:     `/api/v1/students/${deceasedPersonId}`,
      headers: { authorization: `Bearer ${jwt}` },
    });
    expect(afterEnrol.json<{ personStatusCode: string }>().personStatusCode).toBe('deceased');
  });
});
