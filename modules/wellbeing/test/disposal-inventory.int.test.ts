/**
 * BL-291: srs.privacy.person-anonymised disposes of what the wellbeing module
 * holds about a person, by WELLBEING_DISPOSAL_INVENTORY; and the guard: every
 * person table and every content column on a listed table is classified.
 */
import { randomUUID } from 'node:crypto';

import { EVENT_TYPES, moduleDisposalProblems, type DomainEventEnvelope } from '@revelation-srs/domain';
import { sql } from 'drizzle-orm';
import pino from 'pino';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { WellbeingEventConsumer } from '../src/consumers/consumer.js';
import { WELLBEING_DISPOSAL_INVENTORY } from '../src/disposal-inventory.js';
import { WELLBEING_PERSON_REFERENCES } from '../src/person-references.js';

import { startTestApp, type TestWellbeingApp } from './helpers/test-db.js';

let ctx: TestWellbeingApp;
let consumer: WellbeingEventConsumer;

beforeAll(async () => {
  ctx = await startTestApp();
  consumer = new WellbeingEventConsumer('nats://unused', ctx.db, pino({ level: 'silent' }));
}, 120_000);
afterAll(async () => { await ctx?.teardown(); });

const envelope = <T>(type: string, payload: T): DomainEventEnvelope<T> => ({
  id: randomUUID(), type, version: '1.0.0', schemaRef: `https://schemas.srs.ac.uk/events/${type}/v1.0.0`, tenantId: ctx.tenantId,
  occurredAt: new Date().toISOString(), publishedAt: new Date().toISOString(), validAt: new Date().toISOString(),
  correlationId: randomUUID(), causationId: randomUUID(), source: 'srs-core', dataClassification: 'personal', payload,
});
const rows = async <T>(q: ReturnType<typeof sql>) => (await ctx.db.execute(q)) as unknown as T[];

describe('WELLBEING_DISPOSAL_INVENTORY (BL-291)', () => {
  it('classifies every person table, and every content column on the tables it lists', async () => {
    const columns = await rows<{ table: string; column: string; type: string; nullable: boolean }>(sql`
      SELECT table_name AS "table", column_name AS "column", data_type AS type, is_nullable = 'YES' AS nullable
      FROM information_schema.columns WHERE table_schema = 'wellbeing'`);
    const personTables = [...new Set(WELLBEING_PERSON_REFERENCES.map((r) => r.table))];
    expect(moduleDisposalProblems(personTables, columns, WELLBEING_DISPOSAL_INVENTORY)).toEqual([]);
  });

  it('srs.privacy.person-anonymised scrubs the person\'s notes and context, leaves others alone, and is recorded', async () => {
    const personId = randomUUID(); const other = randomUUID();
    const ids: Record<string, string> = {};
    for (const p of [personId, other]) {
      const dc = await ctx.app.inject({
        method: 'POST', url: '/api/v1/disability-cases', headers: { authorization: `Bearer ${ctx.makeJwt()}` },
        payload: { personId: p, supportTypeCode: 'dsa', dsaAwardRef: `DSA-${p.slice(0, 4)}` },
      });
      expect(dc.statusCode, dc.body).toBe(201);
      ids[p] = dc.json<{ wellbeingCaseId: string }>().wellbeingCaseId;
      await ctx.db.execute(sql`UPDATE wellbeing.wellbeing_case SET notes = 'Spoke about panic attacks' WHERE id = ${ids[p]}::uuid`);
      await consumer.dispatch(envelope(EVENT_TYPES.STUDENT_ENROLLED, { personId: p, enrolmentId: randomUUID(), academicYear: '2027/28', modeOfStudy: 'full-time' }));
    }
    const planId = randomUUID();
    await consumer.dispatch(envelope(EVENT_TYPES.PRIVACY_PERSON_ANONYMISED, { personId, certificateRef: 'RDC-TEST-0001', planId, anonymisedAt: new Date().toISOString() }));

    const notes = await rows<{ id: string; notes: string | null }>(sql`SELECT id::text, notes FROM wellbeing.wellbeing_case WHERE id IN (${ids[personId]}::uuid, ${ids[other]}::uuid)`);
    expect(notes.find((n) => n.id === ids[personId])?.notes).toBeNull();
    expect(notes.find((n) => n.id === ids[other])?.notes).toBe('Spoke about panic attacks');
    const [context] = await rows<{ person_data: unknown }>(sql`SELECT person_data FROM wellbeing.srs_context_projection WHERE person_id = ${personId}::uuid`);
    expect(context?.person_data).toEqual({});
    const [dsa] = await rows<{ dsa_award_ref: string }>(sql`SELECT dsa_award_ref FROM wellbeing.disability_support_case WHERE person_id = ${personId}::uuid AND recorded_until IS NULL`);
    expect(dsa?.dsa_award_ref).toBe(`DSA-${personId.slice(0, 4)}`);
    const audit = await rows<{ actor_id: string; context: { certificateRef: string; targets: Array<{ store: string }> } }>(sql`
      SELECT actor_id, context FROM wellbeing.audit_log WHERE resource_type = 'person-disposal' AND resource_id = ${planId}::uuid`);
    expect(audit).toHaveLength(1);
    expect(audit[0]!.context.certificateRef).toBe('RDC-TEST-0001');
    expect(audit[0]!.context.targets.map((t) => t.store)).toContain('wellbeing.wellbeing_case');
    expect(JSON.stringify(audit[0]!.context)).not.toContain('panic');
  });
});
