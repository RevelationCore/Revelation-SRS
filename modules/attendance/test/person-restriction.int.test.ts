/**
 * ADR-040 1.6 (BL-597): the attendance module keeps a projection of a person's
 * processing restrictions from srs.privacy.restriction-changed, in each
 * person's order, and its automated outcomes ask it whether to apply, refer
 * to a person, or hold.
 */
import { randomUUID } from 'node:crypto';

import type { DomainEventEnvelope, PrivacyRestrictionChangedV1Payload } from '@revelation-srs/domain';
import { EVENT_TYPES } from '@revelation-srs/domain';
import pino from 'pino';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { AttendanceEventConsumer } from '../src/consumers/consumer.js';
import { withAttendanceTenantContext } from '../src/db/client.js';
import { outcomeRestriction } from '../src/projections/restriction.js';

import { startTestApp, type TestAttendanceApp } from './helpers/test-db.js';

let ctx: TestAttendanceApp;
let consumer: AttendanceEventConsumer;

beforeAll(async () => {
  ctx = await startTestApp();
  consumer = new AttendanceEventConsumer('nats://unused', ctx.db, pino({ level: 'silent' }));
}, 120_000);
afterAll(async () => { await ctx?.teardown(); });

let sequence = 0;
const changed = (payload: PrivacyRestrictionChangedV1Payload, seq = ++sequence): DomainEventEnvelope<PrivacyRestrictionChangedV1Payload> => ({
  id: randomUUID(), type: EVENT_TYPES.PRIVACY_RESTRICTION_CHANGED, version: '1.0.0', schemaRef: 'https://schemas.revelation-srs.io/events/privacy/restriction-changed/v1.json',
  tenantId: ctx.tenantId, occurredAt: new Date().toISOString(), publishedAt: new Date().toISOString(), validAt: new Date().toISOString(),
  correlationId: payload.restrictionId, causationId: payload.restrictionId, source: 'srs-core', dataClassification: 'personal',
  partitionKey: payload.personId, sequence: seq, payload,
});

const effect = (personId: string, family: 'engagement' | 'adjustments' = 'engagement') =>
  withAttendanceTenantContext(ctx.db, ctx.tenantId, (tx) => outcomeRestriction(tx, ctx.tenantId, personId, family));

describe('person restrictions in the attendance module (BL-597)', () => {
  it('holds while processing is paused, releases a family, refers under no-automated-decision, and applies after a lift', async () => {
    const personId = randomUUID();
    const paused = randomUUID();
    expect(await effect(personId)).toBe('apply');

    await consumer.dispatch(changed({ personId, restrictionId: paused, restrictionTypeCode: 'processing-paused', state: 'applied', releasedFlowCodes: [] }));
    expect(await effect(personId)).toBe('hold');

    await consumer.dispatch(changed({ personId, restrictionId: paused, restrictionTypeCode: 'processing-paused', state: 'applied', releasedFlowCodes: ['rules:engagement'] }));
    expect(await effect(personId, 'engagement')).toBe('apply');
    expect(await effect(personId, 'adjustments')).toBe('hold');

    const noAuto = randomUUID();
    await consumer.dispatch(changed({ personId, restrictionId: noAuto, restrictionTypeCode: 'no-automated-decision', state: 'applied', releasedFlowCodes: [] }));
    expect(await effect(personId, 'engagement')).toBe('refer');

    await consumer.dispatch(changed({ personId, restrictionId: paused, restrictionTypeCode: 'processing-paused', state: 'lifted', releasedFlowCodes: [] }));
    await consumer.dispatch(changed({ personId, restrictionId: noAuto, restrictionTypeCode: 'no-automated-decision', state: 'lifted', releasedFlowCodes: [] }));
    expect(await effect(personId, 'adjustments')).toBe('apply');
  });

  it('ignores an older event redelivered after a newer one, so a redelivery cannot undo a lift', async () => {
    const personId = randomUUID();
    const restrictionId = randomUUID();
    const applied = changed({ personId, restrictionId, restrictionTypeCode: 'processing-paused', state: 'applied', releasedFlowCodes: [] });
    const lifted = changed({ personId, restrictionId, restrictionTypeCode: 'processing-paused', state: 'lifted', releasedFlowCodes: [] });
    await consumer.dispatch(lifted);
    await consumer.dispatch(applied);
    expect(await effect(personId)).toBe('apply');
  });
});
