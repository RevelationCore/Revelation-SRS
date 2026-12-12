/**
 * BL-291: srs.privacy.person-anonymised disposes of what the attendance
 * module holds about a person, by ATTENDANCE_DISPOSAL_INVENTORY; and the
 * guard: every person table and every content column on a listed table is
 * classified.
 */
import { randomUUID } from 'node:crypto';

import { EVENT_TYPES, moduleDisposalProblems, type DomainEventEnvelope } from '@revelation-srs/domain';
import { sql } from 'drizzle-orm';
import pino from 'pino';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { AttendanceEventConsumer } from '../src/consumers/consumer.js';
import { ATTENDANCE_DISPOSAL_INVENTORY } from '../src/disposal-inventory.js';
import { ATTENDANCE_PERSON_REFERENCES } from '../src/person-references.js';

import { startTestApp, type TestAttendanceApp } from './helpers/test-db.js';

let ctx: TestAttendanceApp;
let consumer: AttendanceEventConsumer;

beforeAll(async () => {
  ctx = await startTestApp();
  consumer = new AttendanceEventConsumer('nats://unused', ctx.db, pino({ level: 'silent' }));
}, 120_000);
afterAll(async () => { await ctx?.teardown(); });

const envelope = <T>(type: string, payload: T): DomainEventEnvelope<T> => ({
  id: randomUUID(), type, version: '1.0.0', schemaRef: `https://schemas.srs.ac.uk/events/${type}/v1.0.0`, tenantId: ctx.tenantId,
  occurredAt: new Date().toISOString(), publishedAt: new Date().toISOString(), validAt: new Date().toISOString(),
  correlationId: randomUUID(), causationId: randomUUID(), source: 'srs-core', dataClassification: 'personal', payload,
});
const rows = async <T>(q: ReturnType<typeof sql>) => (await ctx.db.execute(q)) as unknown as T[];

describe('ATTENDANCE_DISPOSAL_INVENTORY (BL-291)', () => {
  it('classifies every person table, and every content column on the tables it lists', async () => {
    const columns = await rows<{ table: string; column: string; type: string; nullable: boolean }>(sql`
      SELECT table_name AS "table", column_name AS "column", data_type AS type, is_nullable = 'YES' AS nullable
      FROM information_schema.columns WHERE table_schema = 'attendance'`);
    const personTables = [...new Set(ATTENDANCE_PERSON_REFERENCES.map((r) => r.table))];
    expect(moduleDisposalProblems(personTables, columns, ATTENDANCE_DISPOSAL_INVENTORY)).toEqual([]);
  });

  it('srs.privacy.person-anonymised clears contact notes and alert evidence; outcomes and severity stay', async () => {
    const personId = randomUUID(); const t = ctx.tenantId;
    const alertId = randomUUID(); const caseId = randomUUID();
    // Fixtures without their parents (policy versions): foreign keys off for the inserts only.
    await ctx.db.transaction(async (tx) => {
      await tx.execute(sql`SET LOCAL session_replication_role = replica`);
      await tx.execute(sql`INSERT INTO attendance.engagement_alert (id, tenant_id, person_id, enrolment_id, policy_version_id, evidence_window_from, evidence_window_to, evidence_hash, severity_code, valid_from, evidence_snapshot, explanation)
        VALUES (${alertId}::uuid, ${t}::uuid, ${personId}::uuid, gen_random_uuid(), gen_random_uuid(), now() - interval '28 days', now(), 'h', 'high', now(), '{"missed":["Maths 101"]}', '{"text":"Missed 8 of 10"}')`);
      await tx.execute(sql`INSERT INTO attendance.engagement_intervention_case (id, tenant_id, alert_id, person_id, enrolment_id, correlation_id, actor_id, valid_from)
        VALUES (${caseId}::uuid, ${t}::uuid, ${alertId}::uuid, ${personId}::uuid, gen_random_uuid(), gen_random_uuid(), 'officer', now())`);
      await tx.execute(sql`INSERT INTO attendance.engagement_contact_attempt (tenant_id, intervention_case_id, channel_code, attempted_at, outcome_code, actor_id, idempotency_key, operational_note)
        VALUES (${t}::uuid, ${caseId}::uuid, 'email', now(), 'contacted', 'officer', ${randomUUID()}, 'Said they were caring for a parent')`);
    });
    await consumer.dispatch(envelope(EVENT_TYPES.PRIVACY_PERSON_ANONYMISED, { personId, certificateRef: 'RDC-ATT-0001', planId: randomUUID(), anonymisedAt: new Date().toISOString() }));

    const [contact] = await rows<{ operational_note: string | null; outcome_code: string }>(sql`SELECT operational_note, outcome_code FROM attendance.engagement_contact_attempt WHERE intervention_case_id = ${caseId}::uuid`);
    expect(contact).toEqual({ operational_note: null, outcome_code: 'contacted' });
    const [alert] = await rows<{ evidence_snapshot: unknown; explanation: unknown; severity_code: string }>(sql`SELECT evidence_snapshot, explanation, severity_code FROM attendance.engagement_alert WHERE id = ${alertId}::uuid`);
    expect(alert).toEqual({ evidence_snapshot: {}, explanation: {}, severity_code: 'high' });
  });

  it('the revision history lets an update through only in a disposal transaction, and never a delete', async () => {
    const t = ctx.tenantId;
    const revisionId = randomUUID();
    await ctx.db.transaction(async (tx) => {
      await tx.execute(sql`SET LOCAL session_replication_role = replica`);
      const cols = await tx.execute(sql`SELECT column_name FROM information_schema.columns WHERE table_schema = 'attendance' AND table_name = 'engagement_observation_revision' AND is_nullable = 'NO' AND column_default IS NULL`) as unknown as Array<{ column_name: string }>;
      const values: Record<string, ReturnType<typeof sql>> = {
        id: sql`${revisionId}::uuid`, tenant_id: sql`${t}::uuid`, correction_reason_code: sql`'staff-entry-error'`, correction_reason: sql`'Hospital appointment'`,
      };
      const names = cols.map((c) => c.column_name);
      for (const n of ['id', 'tenant_id', 'correction_reason']) if (!names.includes(n)) names.push(n);
      await tx.execute(sql`INSERT INTO attendance.engagement_observation_revision (${sql.join(names.map((n) => sql.identifier(n)), sql`, `)})
        VALUES (${sql.join(names.map((n) => values[n] ?? (n.endsWith('_id') ? sql`gen_random_uuid()` : n.endsWith('_at') ? sql`now()` : sql`'x'`)), sql`, `)})`);
    });
    await expect(ctx.db.execute(sql`UPDATE attendance.engagement_observation_revision SET correction_reason = NULL WHERE id = ${revisionId}::uuid`)).rejects.toThrow();
    await ctx.db.transaction(async (tx) => {
      await tx.execute(sql`SELECT set_config('srs.retention_disposal', 'on', true)`);
      await tx.execute(sql`UPDATE attendance.engagement_observation_revision SET correction_reason = NULL WHERE id = ${revisionId}::uuid`);
      await expect(tx.transaction((sp) => sp.execute(sql`DELETE FROM attendance.engagement_observation_revision WHERE id = ${revisionId}::uuid`))).rejects.toThrow();
    });
    const [row] = await rows<{ correction_reason: string | null }>(sql`SELECT correction_reason FROM attendance.engagement_observation_revision WHERE id = ${revisionId}::uuid`);
    expect(row?.correction_reason).toBeNull();
  });
});
