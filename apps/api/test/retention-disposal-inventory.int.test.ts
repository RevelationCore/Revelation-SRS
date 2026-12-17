import { randomUUID } from 'node:crypto';

import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { startTestApp, type TestApp } from './helpers/test-app.js';

/**
 * BL-291 (BP-08 pre-review R08-2 and R08-4, delegate review C3): anonymising
 * a person reaches every core store by DISPOSAL_INVENTORY, not only the
 * identity and address; the certificate records each store's class, action
 * and row count; every delivery flow that received the person's data gets a
 * person-anonymised notice (a ledger item, acknowledged on the usual route);
 * and the modules get srs.privacy.person-anonymised.
 */

let ctx: TestApp;
let dpo: string;
let approver: string;
let registry: string;

beforeAll(async () => {
  ctx = await startTestApp();
  dpo = await ctx.makeJwt({ sub: 'dpo-291', roles: ['dpo'] });
  approver = await ctx.makeJwt({ sub: 'records-manager-291', roles: ['records-manager'] });
  registry = await ctx.makeJwt({ roles: ['registry-administrator'] });
  await ctx.db.execute(sql`
    INSERT INTO retention_schedule (tenant_id, entity_type, retention_period_months, trigger_event_code)
    VALUES (${ctx.tenantId}::uuid, 'student-record', '72', 'end-of-study'), (${ctx.tenantId}::uuid, 'finance-record', '72', 'end-of-study')`);
}, 120_000);
afterAll(async () => { await ctx?.teardown(); });

const one = async <T>(q: ReturnType<typeof sql>): Promise<T> => ((await ctx.db.execute(q)) as unknown as T[])[0]!;
const post = (url: string, jwt: string) => ctx.app.inject({ method: 'POST', url, headers: { authorization: `Bearer ${jwt}` } });

describe('disposal inventory (BL-291)', () => {
  it('scrubs and deletes across core stores, records the targets, and tells the delivery targets and the modules', async () => {
    const student = await ctx.app.inject({
      method: 'POST', url: '/api/v1/students', headers: { authorization: `Bearer ${registry}` },
      payload: { legalFirstName: 'Inventory', legalFamilyName: 'Person', emailPersonal: 'inv@example.com' },
    });
    expect(student.statusCode, student.body).toBe(201);
    const personId = student.json<{ personId: string }>().personId;
    const enrolment = await ctx.app.inject({
      method: 'POST', url: '/api/v1/enrolments', headers: { authorization: `Bearer ${registry}` },
      payload: { personId, modeOfStudyCode: 'full-time', academicYearOfEntry: '2012-13', startDate: '2012-09-20' },
    });
    const enrolmentId = enrolment.json<{ enrolmentId: string }>().enrolmentId;
    const t = ctx.tenantId;
    const ended = new Date(); ended.setFullYear(ended.getFullYear() - 8);
    await ctx.fixture(sql`UPDATE enrolment SET status_code = 'withdrawn', actual_end_date = ${ended.toISOString().slice(0, 10)}, slc_reference = 'SLC-123' WHERE id = ${enrolmentId}::uuid`);

    // Data about the person across stores the old anonymisation never reached.
    await ctx.db.execute(sql`INSERT INTO student_contact_method (id, tenant_id, person_id, contact_type_code, contact_value, valid_from)
      VALUES (gen_random_uuid(), ${t}::uuid, ${personId}::uuid, 'mobile', '07700 900123', now())`);
    await ctx.db.execute(sql`INSERT INTO email_message (tenant_id, direction_code, from_address, to_address, subject, body_text, thread_id, status_code, transport_code, person_id)
      VALUES (${t}::uuid, 'outbound', 'registry@uni.example', 'inv@example.com', 'Your record', 'Dear Inventory', gen_random_uuid(), 'sent', 'simulated', ${personId}::uuid)`);
    await ctx.db.execute(sql`INSERT INTO notification (tenant_id, person_id, category, title, body) VALUES (${t}::uuid, ${personId}::uuid, 'general', 'Hello', 'Dear Inventory')`);
    await ctx.db.execute(sql`INSERT INTO disability_declaration (id, tenant_id, person_id, disability_category_code, valid_from, notes)
      VALUES (gen_random_uuid(), ${t}::uuid, ${personId}::uuid, 'mental-health', now(), 'Anxiety, see letter')`);
    await ctx.db.execute(sql`INSERT INTO exceptional_circumstances (id, tenant_id, enrolment_id, person_id, outcome_code, determination_date, actor_id, valid_from, notes)
      VALUES (gen_random_uuid(), ${t}::uuid, ${enrolmentId}::uuid, ${personId}::uuid, 'accepted', '2013-05-01', 'ec', now(), 'Bereavement in the family')`);
    await ctx.db.execute(sql`INSERT INTO enrolment_status_transition (tenant_id, enrolment_id, from_status_code, to_status_code, effective_at, actor_id, reason_text)
      VALUES (${t}::uuid, ${enrolmentId}::uuid, 'enrolled', 'withdrawn', now(), 'registry', 'Left after a family illness')`);
    const payloadId = randomUUID();
    await ctx.db.execute(sql`INSERT INTO application_received_payload (id, tenant_id, channel_code, source_reference, cycle, payload, payload_hash, received_by)
      VALUES (${payloadId}::uuid, ${t}::uuid, 'ucas', 'UCAS-291', '2012', '{"forename":"Inventory","personalStatement":"I love maths"}', 'h291', 'ucas')`);
    await ctx.db.execute(sql`INSERT INTO student_application (tenant_id, channel_code, source_reference, cycle, identity_match_code, latest_payload_id, person_id, recommendation_reason, status_code)
      VALUES (${t}::uuid, 'ucas', 'UCAS-291', '2012', 'matched', ${payloadId}::uuid, ${personId}::uuid, 'Strong personal statement', 'incomplete')`);
    // What was sent to the library and IAM has been delivered.
    await ctx.db.execute(sql`UPDATE delivery_item SET status_code = 'delivered', delivered_at = now() WHERE person_id = ${personId}::uuid`);
    const flowsBefore = (await ctx.db.execute(sql`SELECT DISTINCT flow_code FROM delivery_item WHERE person_id = ${personId}::uuid ORDER BY 1`) as unknown as Array<{ flow_code: string }>).map((r) => r.flow_code);
    expect(flowsBefore.length).toBeGreaterThan(0);

    const prepared = await post('/api/v1/admin/retention/plans', dpo);
    expect(prepared.statusCode, prepared.body).toBe(201);
    const { planId, personIds } = prepared.json<{ planId: string; personIds: string[] }>();
    expect(personIds).toContain(personId);
    expect((await post(`/api/v1/admin/retention/plans/${planId}/approve`, approver)).statusCode).toBe(200);
    const executed = await post(`/api/v1/admin/retention/plans/${planId}/execute`, dpo);
    expect(executed.statusCode, executed.body).toBe(200);

    const s = await one<Record<string, unknown>>(sql`SELECT
      (SELECT legal_first_name FROM person_identity WHERE person_id = ${personId}::uuid ORDER BY recorded_at DESC LIMIT 1) AS first_name,
      (SELECT email_personal FROM person_identity WHERE person_id = ${personId}::uuid ORDER BY recorded_at DESC LIMIT 1) AS email,
      (SELECT contact_value FROM student_contact_method WHERE person_id = ${personId}::uuid LIMIT 1) AS contact,
      (SELECT count(*)::int FROM email_message WHERE person_id = ${personId}::uuid) AS emails,
      (SELECT count(*)::int FROM notification WHERE person_id = ${personId}::uuid) AS notifications,
      (SELECT count(*)::int FROM disability_declaration WHERE person_id = ${personId}::uuid) AS declarations,
      (SELECT notes FROM exceptional_circumstances WHERE person_id = ${personId}::uuid LIMIT 1) AS ec_notes,
      (SELECT outcome_code FROM exceptional_circumstances WHERE person_id = ${personId}::uuid LIMIT 1) AS ec_outcome,
      (SELECT reason_text FROM enrolment_status_transition WHERE enrolment_id = ${enrolmentId}::uuid AND reason_text IS NOT NULL LIMIT 1) AS transition_reason,
      (SELECT slc_reference FROM enrolment WHERE id = ${enrolmentId}::uuid AND recorded_until IS NULL) AS slc,
      (SELECT payload FROM application_received_payload WHERE id = ${payloadId}::uuid) AS app_payload,
      (SELECT payload_hash FROM application_received_payload WHERE id = ${payloadId}::uuid) AS app_hash,
      (SELECT recommendation_reason FROM student_application WHERE person_id = ${personId}::uuid) AS recommendation`);
    expect(s).toEqual({
      first_name: expect.stringMatching(/^ANON-/) as string, email: null, contact: expect.stringMatching(/^ANON-/) as string, emails: 0, notifications: 0, declarations: 0,
      ec_notes: null, ec_outcome: 'accepted', transition_reason: null, slc: null, app_payload: {}, app_hash: 'h291', recommendation: null,
    });
    // What was sent before is scrubbed in the ledger.
    const oldPayloads = await ctx.db.execute(sql`SELECT payload FROM delivery_item WHERE person_id = ${personId}::uuid AND subject_type <> 'person-disposal'`) as unknown as Array<{ payload: unknown }>;
    expect(oldPayloads.every((r) => JSON.stringify(r.payload) === '{}')).toBe(true);

    // The certificate: what was done to each store, and who was told.
    const cert = await one<{ targets: Array<{ store: string; action: string; rows: number; recordClass: string }>; notified: { deliveryFlows: string[]; moduleEvent: { type: string; eventId: string } } }>(sql`
      SELECT targets, notified FROM record_disposition WHERE disposal_plan_id = ${planId}::uuid AND entity_id = ${personId}::uuid`);
    const stores = Object.fromEntries(cert.targets.map((x) => [x.store, x.action]));
    expect(stores).toMatchObject({
      'public.person_identity': 'scrubbed', 'public.student_contact_method': 'scrubbed', 'public.email_message': 'deleted', 'public.notification': 'deleted',
      'public.disability_declaration': 'deleted', 'public.exceptional_circumstances': 'scrubbed', 'public.application_received_payload': 'scrubbed',
      'public.delivery_item': 'scrubbed', 'public.enrolment': 'scrubbed',
    });
    expect(JSON.stringify(cert.targets)).not.toContain('Inventory');
    expect(cert.notified.deliveryFlows).toEqual(flowsBefore);

    // A person-anonymised notice per flow, with its own ledger status.
    const notices = await ctx.db.execute(sql`SELECT flow_code, payload FROM delivery_item WHERE person_id = ${personId}::uuid AND subject_type = 'person-disposal' ORDER BY flow_code`) as unknown as Array<{ flow_code: string; payload: Record<string, unknown> }>;
    expect(notices.map((n) => n.flow_code)).toEqual(flowsBefore);
    expect(notices[0]!.payload).toMatchObject({ messageType: 'person-anonymised', personId, certificateRef: expect.stringMatching(/^RDC-/) as string });

    // The modules' event, in the outbox with the disposal.
    const event = await one<{ type: string; payload: Record<string, unknown> }>(sql`SELECT event_type AS type, payload FROM event_outbox WHERE id = ${cert.notified.moduleEvent.eventId}::uuid`);
    expect(event.type).toBe('srs.privacy.person-anonymised');
    expect(event.payload).toMatchObject({ personId, planId });
  });
});
