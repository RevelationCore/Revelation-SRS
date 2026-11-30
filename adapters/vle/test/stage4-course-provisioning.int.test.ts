/**
 * Stage 4 — Course Provisioning Flow (F-SIS-VLE-01).
 *
 * Verifies:
 * - toVleAccessState: SRS status codes → VLE access states.
 * - handleModuleUpdated: upserts a VLE course and records the course map.
 * - F-SIS-VLE-01 registration snapshots from the SRS delivery ledger (ADR-040,
 *   BL-595): create, repeat, missing course (reported), no VLE client, access
 *   following the enrolment status, withdrawal and completion, ratified
 *   results, and items for other flows; each applied item is acknowledged.
 * - VleEventConsumer.dispatch() end-to-end for the full F-SIS-VLE-01 provisioning sequence.
 * - canWrite=false (no vleClient) does not prevent local DB state from being recorded.
 *
 * NATS is not started — dispatch() is called directly.
 * All VLE HTTP calls target the in-process stub VLE listening on a real TCP port.
 */

import { randomUUID } from 'node:crypto';

import { and, eq } from 'drizzle-orm';
import { pino } from 'pino';
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import type { DomainEventEnvelope } from '@revelation-srs/domain';

import { toVleAccessState } from '../src/consumers/f-sis-vle-01/access-state.js';
import { getCourseMapping } from '../src/consumers/f-sis-vle-01/course-map-repository.js';
import { getEnrolmentMapping } from '../src/consumers/f-sis-vle-01/enrolment-map-repository.js';
import { getPersonIdForEnrolment } from '../src/consumers/f-sis-vle-01/student-enrolment-repository.js';
import { VleEventConsumer } from '../src/consumers/vle-event-consumer.js';
import { courseMap } from '../src/db/schema/course-map.js';
import { enrolmentMap } from '../src/db/schema/enrolment-map.js';
import { eventLedger } from '../src/db/schema/event-ledger.js';
import { studentEnrolmentMap } from '../src/db/schema/student-enrolment-map.js';
import type { SrsAcknowledgementClient } from '../src/srs-client/acknowledgement-client.js';
import { HttpVleClient } from '../src/vle-client/client.js';

import { startTestApp, type TestVleApp } from './helpers/test-app.js';

const log = pino({ level: 'silent' });

// ── Helpers ───────────────────────────────────────────────────────────────────

const TENANT = '00000000-0000-0000-0000-000000000001';

function makeEnvelope<T>(
  type:    string,
  payload: T,
  overrides: Partial<DomainEventEnvelope<T>> = {},
): DomainEventEnvelope<T> {
  return {
    id:                 randomUUID(),
    type,
    version:            '1.0.0',
    schemaRef:          `https://srs.example.com/schemas/${type}.json`,
    tenantId:           TENANT,
    occurredAt:         new Date().toISOString(),
    publishedAt:        new Date().toISOString(),
    validAt:            new Date().toISOString(),
    correlationId:      randomUUID(),
    causationId:        randomUUID(),
    source:             'srs-core',
    dataClassification: 'personal',
    payload,
    ...overrides,
  };
}

function makeConsumer(ctx: TestVleApp, vleUrl?: string): VleEventConsumer {
  const vleClient = vleUrl ? new HttpVleClient(vleUrl) : undefined;
  return new VleEventConsumer(
    'nats://localhost:4222',
    ctx.db,
    ctx.tenantId,
    log,
    { vleClient },
  );
}

async function clearTables(ctx: TestVleApp): Promise<void> {
  await ctx.db.delete(eventLedger).where(eq(eventLedger.tenantId, TENANT));
  await ctx.db.delete(courseMap).where(eq(courseMap.tenantId, TENANT));
  await ctx.db.delete(enrolmentMap).where(eq(enrolmentMap.tenantId, TENANT));
  await ctx.db.delete(studentEnrolmentMap).where(eq(studentEnrolmentMap.tenantId, TENANT));
  ctx.stubVle.stubStore.reset();
}

// ── Suite 1: access-state mapping ────────────────────────────────────────────

describe('Stage 4 — toVleAccessState', () => {
  it('1.1 maps active → active', () => {
    expect(toVleAccessState('active')).toBe('active');
  });

  it('1.2 maps suspended → suspended', () => {
    expect(toVleAccessState('suspended')).toBe('suspended');
  });

  it('1.3 maps interrupted → suspended', () => {
    expect(toVleAccessState('interrupted')).toBe('suspended');
  });

  it('1.4 maps withdrawn → withdrawn', () => {
    expect(toVleAccessState('withdrawn')).toBe('withdrawn');
  });

  it('1.5 maps completed → completed', () => {
    expect(toVleAccessState('completed')).toBe('completed');
  });

  it('1.7 maps the SRS enrolment status codes (BL-595)', () => {
    expect(['enrolled', 'pre-registration', 'intermitting', 'suspended', 'withdrawn', 'graduated'].map(toVleAccessState))
      .toEqual(['active', 'suspended', 'suspended', 'suspended', 'withdrawn', 'completed']);
  });

  it('1.6 unknown status defaults to suspended (safe deny)', () => {
    expect(toVleAccessState('deferred')).toBe('suspended');
  });
});

// ── Suite 3: catalogue.module-updated — upsert course ────────────────────────

describe('Stage 4 — handleModuleUpdated', () => {
  let ctx: TestVleApp;

  beforeAll(async () => {
    ctx = await startTestApp();
  }, 120_000);

  afterAll(() => ctx.teardown());
  beforeEach(() => clearTables(ctx));

  it('3.1 creates a VLE course and records the course map', async () => {
    const consumer = makeConsumer(ctx, ctx.stubVleBaseUrl);
    const moduleId = randomUUID();

    await consumer.dispatch(makeEnvelope('srs.catalogue.module-updated', {
      moduleId, code: 'CS101', title: 'Intro to CS', creditValue: 15, effectiveDate: '2025-09-01',
    }));

    const mapping = await getCourseMapping(ctx.db, TENANT, moduleId);
    expect(mapping).not.toBeNull();
    expect(mapping?.vleCourseId).toMatch(/vle-course-/);

    const stubCourse = ctx.stubVle.stubStore.courses.get(moduleId);
    expect(stubCourse?.code).toBe('CS101');
    expect(stubCourse?.title).toBe('Intro to CS');
  });

  it('3.2 upserts — updating the same module does not create a duplicate', async () => {
    const consumer = makeConsumer(ctx, ctx.stubVleBaseUrl);
    const moduleId = randomUUID();

    await consumer.dispatch(makeEnvelope('srs.catalogue.module-updated', {
      moduleId, code: 'CS101', title: 'Old Title', creditValue: 15, effectiveDate: '2025-09-01',
    }));
    await consumer.dispatch(makeEnvelope('srs.catalogue.module-updated', {
      moduleId, code: 'CS101', title: 'New Title', creditValue: 20, effectiveDate: '2025-09-01',
    }));

    const rows = await ctx.db.select().from(courseMap).where(and(eq(courseMap.tenantId, TENANT), eq(courseMap.moduleId, moduleId)));
    expect(rows).toHaveLength(1);
    expect(rows[0]?.title).toBe('New Title');
  });

  it('3.3 without vleClient — no VLE write, no course map', async () => {
    const consumer = makeConsumer(ctx); // no vleClient
    const moduleId = randomUUID();

    await consumer.dispatch(makeEnvelope('srs.catalogue.module-updated', {
      moduleId, code: 'CS999', title: 'Ghost Module', creditValue: null, effectiveDate: '2025-09-01',
    }));

    const mapping = await getCourseMapping(ctx.db, TENANT, moduleId);
    expect(mapping).toBeNull();

    const stubCourse = ctx.stubVle.stubStore.courses.get(moduleId);
    expect(stubCourse).toBeUndefined();
  });
});

// ── Suite 4: F-SIS-VLE-01 registration snapshots (ADR-040, BL-595) ─────────

interface Snap {
  kind: 'registration'; moduleRegistrationId: string; moduleId: string; moduleOfferingId: string; enrolmentId: string; personId: string;
  registrationStatusCode: string; enrolmentStatusCode: string; result: { aggregateMark: number; resultCode: string; ratifiedAt: string } | null;
}

function snap(over: Partial<Snap> = {}): Snap {
  return {
    kind: 'registration', moduleRegistrationId: randomUUID(), moduleId: randomUUID(), moduleOfferingId: randomUUID(),
    enrolmentId: randomUUID(), personId: randomUUID(), registrationStatusCode: 'registered', enrolmentStatusCode: 'enrolled', result: null,
    ...over,
  };
}

/** A delivery-ledger item for this connector, as the SRS publishes it on srs.delivery.requested.f-sis-vle-01. */
function item(payload: Record<string, unknown>, over: { flowCode?: string; deliveryItemId?: string } = {}) {
  return makeEnvelope('srs.delivery.requested', {
    deliveryItemId: over.deliveryItemId ?? randomUUID(), flowCode: over.flowCode ?? 'F-SIS-VLE-01', targetSystem: 'vle',
    subjectType: 'module_registration', subjectId: (payload['moduleRegistrationId'] ?? randomUUID()) as string,
    personId: (payload['personId'] ?? '') as string, payload, requestedAt: new Date().toISOString(),
  });
}

/** Records the connector's replies to the SRS. */
function recordingAcks() {
  const replies: Array<{ itemId: string; outcome: 'applied' | 'failed'; reason?: string }> = [];
  const client: SrsAcknowledgementClient = {
    acknowledgeDistribution: () => Promise.resolve(),
    reportFailure: () => Promise.resolve(),
    acknowledgeWithdrawal: () => Promise.resolve(),
    acknowledgeDelivery: (itemId) => { replies.push({ itemId, outcome: 'applied' }); return Promise.resolve(); },
    reportDeliveryFailure: (itemId, reason) => { replies.push({ itemId, outcome: 'failed', reason }); return Promise.resolve(); },
  };
  return { client, replies };
}

function consumerWith(ctx: TestVleApp, vleUrl: string | undefined, acks: SrsAcknowledgementClient): VleEventConsumer {
  return new VleEventConsumer('nats://localhost:4222', ctx.db, ctx.tenantId, log, { ...(vleUrl ? { vleClient: new HttpVleClient(vleUrl) } : {}), srsAckClient: acks });
}

async function seedCourse(consumer: VleEventConsumer, moduleId: string, code = 'X100'): Promise<void> {
  await consumer.dispatch(makeEnvelope('srs.catalogue.module-updated', { moduleId, code, title: 'Test Module', creditValue: 10, effectiveDate: '2025-09-01' }));
}

describe('Stage 4 — F-SIS-VLE-01 registration snapshots from the delivery ledger', () => {
  let ctx: TestVleApp;

  beforeAll(async () => {
    ctx = await startTestApp();
  }, 120_000);

  afterAll(() => ctx.teardown());
  beforeEach(() => clearTables(ctx));

  it('4.1 a new registration creates the VLE enrolment, maps the person, and acknowledges the item', async () => {
    const acks = recordingAcks();
    const consumer = consumerWith(ctx, ctx.stubVleBaseUrl, acks.client);
    const s = snap();
    await seedCourse(consumer, s.moduleId);
    const env = item(s as unknown as Record<string, unknown>);
    await consumer.dispatch(env);

    const mapping = await getEnrolmentMapping(ctx.db, TENANT, s.moduleRegistrationId);
    expect(mapping).toMatchObject({ personId: s.personId, statusCode: 'active' });
    expect(mapping?.vleEnrolmentId).toMatch(/vle-enr-/);
    expect(ctx.stubVle.stubStore.enrolments.get(s.moduleRegistrationId)).toMatchObject({ personId: s.personId, statusCode: 'active' });
    expect(await getPersonIdForEnrolment(ctx.db, TENANT, s.enrolmentId)).toBe(s.personId);
    expect(acks.replies).toEqual([{ itemId: env.payload.deliveryItemId, outcome: 'applied' }]);
    const [ledger] = await ctx.db.select().from(eventLedger).where(eq(eventLedger.eventId, env.id));
    expect(ledger?.statusCode).toBe('processed');
  });

  it('4.2 a repeated item is a no-op; a later snapshot of the same state changes nothing', async () => {
    const acks = recordingAcks();
    const consumer = consumerWith(ctx, ctx.stubVleBaseUrl, acks.client);
    const s = snap();
    await seedCourse(consumer, s.moduleId);
    const env = item(s as unknown as Record<string, unknown>);
    await consumer.dispatch(env);
    await consumer.dispatch(env);
    await consumer.dispatch(item(s as unknown as Record<string, unknown>));
    expect(ctx.stubVle.stubStore.enrolments.size).toBe(1);
    expect(acks.replies.map((r) => r.outcome)).toEqual(['applied', 'applied']);
  });

  it('4.3 with no VLE course for the module yet, nothing is mapped and the item is reported as not applied', async () => {
    const acks = recordingAcks();
    const consumer = consumerWith(ctx, ctx.stubVleBaseUrl, acks.client);
    const s = snap();
    await consumer.dispatch(item(s as unknown as Record<string, unknown>));
    expect(await getEnrolmentMapping(ctx.db, TENANT, s.moduleRegistrationId)).toBeNull();
    expect(acks.replies).toEqual([expect.objectContaining({ outcome: 'failed', reason: expect.stringMatching(/no course/) as unknown as string })]);
  });

  it('4.4 without a VLE client, the local map is recorded and nothing is written to the VLE', async () => {
    const acks = recordingAcks();
    const s = snap();
    await seedCourse(consumerWith(ctx, ctx.stubVleBaseUrl, acks.client), s.moduleId);
    await consumerWith(ctx, undefined, acks.client).dispatch(item(s as unknown as Record<string, unknown>));
    const mapping = await getEnrolmentMapping(ctx.db, TENANT, s.moduleRegistrationId);
    expect(mapping).not.toBeNull();
    expect(mapping?.vleEnrolmentId).toBeNull();
    expect(ctx.stubVle.stubStore.enrolments.get(s.moduleRegistrationId)).toBeUndefined();
  });

  it('4.5 access follows the enrolment status: intermitting suspends, enrolled restores', async () => {
    const acks = recordingAcks();
    const consumer = consumerWith(ctx, ctx.stubVleBaseUrl, acks.client);
    const s = snap();
    await seedCourse(consumer, s.moduleId);
    await consumer.dispatch(item(s as unknown as Record<string, unknown>));
    await consumer.dispatch(item({ ...s, enrolmentStatusCode: 'intermitting' }));
    expect(ctx.stubVle.stubStore.enrolments.get(s.moduleRegistrationId)?.statusCode).toBe('suspended');
    expect((await getEnrolmentMapping(ctx.db, TENANT, s.moduleRegistrationId))?.statusCode).toBe('suspended');
    await consumer.dispatch(item({ ...s, enrolmentStatusCode: 'enrolled' }));
    expect(ctx.stubVle.stubStore.enrolments.get(s.moduleRegistrationId)?.statusCode).toBe('active');
  });

  it('4.6 a withdrawn or completed registration is withdrawn or completed in the VLE; unknown ones are a no-op', async () => {
    const acks = recordingAcks();
    const consumer = consumerWith(ctx, ctx.stubVleBaseUrl, acks.client);
    const a = snap();
    const b = snap({ moduleId: a.moduleId, enrolmentId: a.enrolmentId, personId: a.personId });
    await seedCourse(consumer, a.moduleId);
    await consumer.dispatch(item(a as unknown as Record<string, unknown>));
    await consumer.dispatch(item(b as unknown as Record<string, unknown>));
    await consumer.dispatch(item({ ...a, registrationStatusCode: 'withdrawn' }));
    await consumer.dispatch(item({ ...b, registrationStatusCode: 'completed' }));
    expect(ctx.stubVle.stubStore.enrolments.get(a.moduleRegistrationId)?.statusCode).toBe('withdrawn');
    expect(ctx.stubVle.stubStore.enrolments.get(b.moduleRegistrationId)?.statusCode).toBe('completed');
    const never = snap({ registrationStatusCode: 'withdrawn' });
    await consumer.dispatch(item(never as unknown as Record<string, unknown>));
    expect(await getEnrolmentMapping(ctx.db, TENANT, never.moduleRegistrationId)).toBeNull();
    expect(acks.replies.every((r) => r.outcome === 'applied')).toBe(true);
  });

  it('4.7 a ratified result in the snapshot is shown in the VLE', async () => {
    const acks = recordingAcks();
    const consumer = consumerWith(ctx, ctx.stubVleBaseUrl, acks.client);
    const s = snap();
    await seedCourse(consumer, s.moduleId);
    await consumer.dispatch(item(s as unknown as Record<string, unknown>));
    await consumer.dispatch(item({ ...s, result: { aggregateMark: 64, resultCode: 'pass', ratifiedAt: '2026-06-30T10:00:00.000Z' } }));
    expect(ctx.stubVle.stubStore.results.get(s.moduleRegistrationId)).toMatchObject({ aggregateMark: 64, resultCode: 'pass' });
  });

  it('4.8 an item for another flow is skipped and not replied to', async () => {
    const acks = recordingAcks();
    const consumer = consumerWith(ctx, ctx.stubVleBaseUrl, acks.client);
    const env = item(snap() as unknown as Record<string, unknown>, { flowCode: 'F-SIS-LIB-01' });
    await consumer.dispatch(env);
    const [ledger] = await ctx.db.select().from(eventLedger).where(eq(eventLedger.eventId, env.id));
    expect(ledger?.statusCode).toBe('skipped');
    expect(acks.replies).toEqual([]);
  });

  it('4.7 an Art. 19 restriction notice is acknowledged as received, and changes nothing in the VLE (ADR-040 3.2, BL-602)', async () => {
    const acks = recordingAcks();
    const consumer = consumerWith(ctx, ctx.stubVleBaseUrl, acks.client);
    const env = item({ notice: 'restriction-applied', personRef: 'S1000001', restrictionId: randomUUID(), effectiveAt: new Date().toISOString() });
    await consumer.dispatch(env);
    expect(acks.replies).toEqual([{ itemId: env.payload.deliveryItemId, outcome: 'applied' }]);
    expect(ctx.stubVle.stubStore.enrolments.size).toBe(0);
  });
});

// ── Suite 7: full provisioning sequence ──────────────────────────────────────

describe('Stage 4 — full F-SIS-VLE-01 provisioning sequence', () => {
  let ctx: TestVleApp;

  beforeAll(async () => {
    ctx = await startTestApp();
  }, 120_000);

  afterAll(() => ctx.teardown());
  beforeEach(() => clearTables(ctx));

  it('7.1 full lifecycle: course → registration → suspension → withdrawal, all from ledger items', async () => {
    const acks = recordingAcks();
    const consumer = consumerWith(ctx, ctx.stubVleBaseUrl, acks.client);
    const s = snap();
    await seedCourse(consumer, s.moduleId, 'FULL101');
    await consumer.dispatch(item(s as unknown as Record<string, unknown>));
    expect(ctx.stubVle.stubStore.courses.get(s.moduleId)?.code).toBe('FULL101');
    expect(ctx.stubVle.stubStore.enrolments.get(s.moduleRegistrationId)?.statusCode).toBe('active');
    await consumer.dispatch(item({ ...s, enrolmentStatusCode: 'suspended' }));
    expect(ctx.stubVle.stubStore.enrolments.get(s.moduleRegistrationId)?.statusCode).toBe('suspended');
    await consumer.dispatch(item({ ...s, enrolmentStatusCode: 'suspended', registrationStatusCode: 'withdrawn' }));
    expect(ctx.stubVle.stubStore.enrolments.get(s.moduleRegistrationId)?.statusCode).toBe('withdrawn');
    expect((await getEnrolmentMapping(ctx.db, TENANT, s.moduleRegistrationId))?.statusCode).toBe('withdrawn');
    const ledger = await ctx.db.select().from(eventLedger).where(eq(eventLedger.tenantId, TENANT));
    expect(ledger.every((r) => r.statusCode === 'processed')).toBe(true);
    expect(acks.replies).toHaveLength(3);
  });

  it('7.2 events for a different tenant are silently dropped', async () => {
    const consumer   = makeConsumer(ctx, ctx.stubVleBaseUrl);
    const otherTenant = '00000000-0000-0000-0000-000000000002';
    const moduleId   = randomUUID();

    await consumer.dispatch(makeEnvelope('srs.catalogue.module-updated',
      { moduleId, code: 'XT999', title: 'Other Tenant Module', creditValue: 5, effectiveDate: '2025-09-01' },
      { tenantId: otherTenant },
    ));

    // Nothing written to ledger (cross-tenant drop)
    const ledger = await ctx.db.select().from(eventLedger);
    expect(ledger).toHaveLength(0);

    // No VLE course created
    expect(ctx.stubVle.stubStore.courses.get(moduleId)).toBeUndefined();
  });
});
