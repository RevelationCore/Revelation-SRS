/**
 * ADR-040 4.7 (BL-626, SME-53): a processing-paused restriction holds the
 * retention closure of the person's wellbeing cases. Releases do not apply,
 * other restriction kinds do not hold it, and a held case closes at the first
 * run after the lift.
 */
import { randomUUID } from 'node:crypto';

import type { DomainEventEnvelope, PrivacyRestrictionChangedV1Payload } from '@revelation-srs/domain';
import { EVENT_TYPES } from '@revelation-srs/domain';
import { eq } from 'drizzle-orm';
import pino from 'pino';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { WellbeingEventConsumer } from '../src/consumers/consumer.js';
import { withWellbeingTenantContext } from '../src/db/client.js';
import { wellbeingCases } from '../src/db/schema/wellbeing-case.js';

import { startTestApp, type TestWellbeingApp } from './helpers/test-db.js';

let ctx: TestWellbeingApp;
let consumer: WellbeingEventConsumer;
let auditorJwt: string;

beforeAll(async () => {
  ctx = await startTestApp();
  consumer = new WellbeingEventConsumer('nats://unused', ctx.db, pino({ level: 'silent' }));
  auditorJwt = ctx.makeJwt({ roles: ['wellbeing-auditor'] });
}, 120_000);
afterAll(async () => { await ctx?.teardown(); });

let sequence = 0;
const changed = (payload: PrivacyRestrictionChangedV1Payload): DomainEventEnvelope<PrivacyRestrictionChangedV1Payload> => ({
  id: randomUUID(), type: EVENT_TYPES.PRIVACY_RESTRICTION_CHANGED, version: '1.0.0', schemaRef: 'https://schemas.revelation-srs.io/events/privacy/restriction-changed/v1.json',
  tenantId: ctx.tenantId, occurredAt: new Date().toISOString(), publishedAt: new Date().toISOString(), validAt: new Date().toISOString(),
  correlationId: payload.restrictionId, causationId: payload.restrictionId, source: 'srs-core', dataClassification: 'personal',
  partitionKey: payload.personId, sequence: ++sequence, payload,
});

const restrict = (personId: string, restrictionId: string, restrictionTypeCode: string, state: 'applied' | 'lifted' = 'applied', releasedFlowCodes: string[] = []) =>
  consumer.dispatch(changed({ personId, restrictionId, restrictionTypeCode, state, releasedFlowCodes }));

const caseFor = async (personId: string, due: Date): Promise<string> => {
  const id = randomUUID();
  await withWellbeingTenantContext(ctx.db, ctx.tenantId, (tx) => tx.insert(wellbeingCases).values({
    id, tenantId: ctx.tenantId, personId, caseRef: `WB-${id.slice(0, 8)}`, retentionDueDate: due,
  }));
  return id;
};

const status = async (caseId: string) => withWellbeingTenantContext(ctx.db, ctx.tenantId, async (tx) => {
  const [row] = await tx.select({ statusCode: wellbeingCases.statusCode, closedAt: wellbeingCases.closedAt }).from(wellbeingCases).where(eq(wellbeingCases.id, caseId));
  return row!;
});

const apply = async () => {
  const res = await ctx.app.inject({ method: 'POST', url: '/api/v1/admin/retention/apply', headers: { authorization: `Bearer ${auditorJwt}` } });
  expect(res.statusCode, res.body).toBe(200);
  return res.json<{ closedCases: number; heldCases: number }>();
};

const past = new Date(Date.now() - 86_400_000);
const future = new Date(Date.now() + 30 * 86_400_000);

describe('wellbeing retention closure under a processing restriction (BL-626)', () => {
  it('leaves a paused person\'s due cases open, releases or not, closes others, and closes them after the lift', async () => {
    const paused = randomUUID();
    const unrestricted = randomUUID();
    const noAuto = randomUUID();
    const noMarketing = randomUUID();
    const pausedRestriction = randomUUID();

    await restrict(paused, pausedRestriction, 'processing-paused', 'applied', ['rules:engagement', 'rules:adjustments', 'rules:progression', 'rules:award', 'rules:regulatory']);
    await restrict(noAuto, randomUUID(), 'no-automated-decision');
    await restrict(noMarketing, randomUUID(), 'no-marketing');

    const heldCase = await caseFor(paused, past);
    const notYetDue = await caseFor(paused, future);
    const closedCase = await caseFor(unrestricted, past);
    const noAutoCase = await caseFor(noAuto, past);
    const noMarketingCase = await caseFor(noMarketing, past);

    // Every rules:* family released, still held: closure is not a rule run.
    expect(await apply()).toEqual({ closedCases: 3, heldCases: 1 });
    expect(await status(heldCase)).toEqual({ statusCode: 'active', closedAt: null });
    expect((await status(notYetDue)).statusCode).toBe('active');
    for (const id of [closedCase, noAutoCase, noMarketingCase]) expect((await status(id)).statusCode).toBe('closed');

    // Held on every run while the restriction stands.
    expect(await apply()).toEqual({ closedCases: 0, heldCases: 1 });

    await restrict(paused, pausedRestriction, 'processing-paused', 'lifted');
    expect(await apply()).toEqual({ closedCases: 1, heldCases: 0 });
    expect((await status(heldCase)).statusCode).toBe('closed');
    expect((await status(notYetDue)).statusCode).toBe('active');
  });
});
