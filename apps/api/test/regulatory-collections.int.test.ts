import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { startTestApp, type TestApp } from './helpers/test-app.js';

let ctx: TestApp;
let jwt: string;
/** BL-294: an accountable officer, who did not prepare the snapshots, signs them off. */
let signer: string;

beforeAll(async () => {
  ctx = await startTestApp();
  jwt = await ctx.makeJwt();
  signer = await ctx.makeJwt({ sub: 'accountable-1', roles: ['accountable-officer'] });
}, 120_000);

afterAll(async () => { await ctx?.teardown(); });

describe('Regulatory collection & lineage (BPR-D16)', () => {
  it('creates an SFC collection, snapshots it, adds a record with lineage, signs off and submits', async () => {
    const collection = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/regulatory/collections',
      headers: { authorization: `Bearer ${jwt}` },
      payload: { regulatorCode: 'SFC', collectionTypeCode: 'annual-return', academicYear: '2027-28' },
    });
    expect(collection.statusCode).toBe(201);
    const { regulatoryCollectionId } = collection.json<{ regulatoryCollectionId: string }>();

    const snapshot = await ctx.app.inject({
      method: 'POST',
      url: `/api/v1/regulatory/collections/${regulatoryCollectionId}/snapshots`,
      headers: { authorization: `Bearer ${jwt}` },
      payload: { sourceTransactionTime: new Date().toISOString() },
    });
    expect(snapshot.statusCode).toBe(201);
    const { collectionSnapshotId } = snapshot.json<{ collectionSnapshotId: string }>();

    const record = await ctx.app.inject({
      method: 'POST',
      url: `/api/v1/regulatory/snapshots/${collectionSnapshotId}/records`,
      headers: { authorization: `Bearer ${jwt}` },
      payload: { recordPayload: { studentCount: 42 } },
    });
    expect(record.statusCode).toBe(201);

    const signoff = await ctx.app.inject({
      method: 'POST',
      url: `/api/v1/regulatory/collections/${regulatoryCollectionId}/signoff`,
      headers: { authorization: `Bearer ${signer}` },
      payload: { collectionSnapshotId, commentary: 'Reviewed and approved' },
    });
    expect(signoff.statusCode, signoff.body).toBe(201);

    const submit = await ctx.app.inject({
      method: 'POST',
      url: `/api/v1/regulatory/collections/${regulatoryCollectionId}/submit`,
      headers: { authorization: `Bearer ${jwt}` },
      payload: { collectionSnapshotId },
    });
    expect(submit.statusCode).toBe(201);
  });

  it('blocks sign-off when a blocking validation issue is open', async () => {
    const collection = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/regulatory/collections',
      headers: { authorization: `Bearer ${jwt}` },
      payload: { regulatorCode: 'MEDR', collectionTypeCode: 'annual-return', academicYear: '2027-28' },
    });
    expect(collection.statusCode).toBe(201);
    const { regulatoryCollectionId } = collection.json<{ regulatoryCollectionId: string }>();

    const issue = await ctx.app.inject({
      method: 'POST',
      url: `/api/v1/regulatory/collections/${regulatoryCollectionId}/validation-issues`,
      headers: { authorization: `Bearer ${jwt}` },
      payload: { severityCode: 'blocking', message: 'Missing domicile code for 3 records' },
    });
    expect(issue.statusCode).toBe(201);
    const snapshot = await ctx.app.inject({ method: 'POST', url: `/api/v1/regulatory/collections/${regulatoryCollectionId}/snapshots`, headers: { authorization: `Bearer ${jwt}` }, payload: { sourceTransactionTime: new Date().toISOString() } });
    const { collectionSnapshotId } = snapshot.json<{ collectionSnapshotId: string }>();

    const signoff = await ctx.app.inject({
      method: 'POST',
      url: `/api/v1/regulatory/collections/${regulatoryCollectionId}/signoff`,
      headers: { authorization: `Bearer ${signer}` },
      payload: { collectionSnapshotId },
    });
    expect(signoff.statusCode).toBe(422);

    // BP-07-008 (BL-294): a valid exception, with its reason, clears it; a source error does not.
    const { issueId } = issue.json<{ issueId: string }>();
    const dispose = (body: Record<string, unknown>) => ctx.app.inject({ method: 'POST', url: `/api/v1/regulatory/validation-issues/${issueId}/disposition`, headers: { authorization: `Bearer ${jwt}` }, payload: body });
    expect((await dispose({ dispositionCode: 'source-error', ownerRoleCode: 'registry-administrator' })).statusCode).toBe(204);
    expect((await ctx.app.inject({ method: 'POST', url: `/api/v1/regulatory/collections/${regulatoryCollectionId}/signoff`, headers: { authorization: `Bearer ${signer}` }, payload: { collectionSnapshotId } })).statusCode).toBe(422);
    expect((await dispose({ dispositionCode: 'valid-exception' })).statusCode).toBe(422);
    expect((await dispose({ dispositionCode: 'valid-exception', note: 'The three students are domiciled abroad; the code is right' })).statusCode).toBe(204);
    expect((await ctx.app.inject({ method: 'POST', url: `/api/v1/regulatory/collections/${regulatoryCollectionId}/signoff`, headers: { authorization: `Bearer ${signer}` }, payload: { collectionSnapshotId } })).statusCode).toBe(201);
  });

  it('lists collections and can filter by regulator', async () => {
    const collection = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/regulatory/collections',
      headers: { authorization: `Bearer ${jwt}` },
      payload: { regulatorCode: 'DFE-NI', collectionTypeCode: 'annual-return', academicYear: '2027-28' },
    });
    expect(collection.statusCode).toBe(201);
    const { regulatoryCollectionId } = collection.json<{ regulatoryCollectionId: string }>();

    const list = await ctx.app.inject({
      method: 'GET',
      url: '/api/v1/regulatory/collections?regulatorCode=DFE-NI',
      headers: { authorization: `Bearer ${jwt}` },
    });
    expect(list.statusCode).toBe(200);
    expect(list.json<Array<{ regulatoryCollectionId: string; regulatorCode: string; statusCode: string }>>())
      .toContainEqual(expect.objectContaining({ regulatoryCollectionId, regulatorCode: 'DFE-NI', statusCode: 'draft' }));
  });
});

describe('a restricted student in a regulatory collection (ADR-040 2.2, BL-600)', () => {
  it('is flagged, never left out; sign-off and submission are refused with the count until the restriction is lifted', async () => {
    const dpoJwt = await ctx.makeJwt({ sub: 'regcol-dpo', roles: ['dpo'] });
    const post = (url: string, payload: Record<string, unknown>, token = jwt) => ctx.app.inject({ method: 'POST', url: `/api/v1${url}`, headers: { authorization: `Bearer ${token}` }, payload });
    const personId = (await post('/students', { legalFirstName: 'Coll', legalFamilyName: 'Restricted' })).json<{ personId: string }>().personId;
    const enrolmentId = (await post('/enrolments', { personId, modeOfStudyCode: 'full-time', academicYearOfEntry: '2027-28', startDate: '2027-09-20' })).json<{ enrolmentId: string }>().enrolmentId;
    const restriction = (await post('/rights-restrictions', { personId, restrictionTypeCode: 'processing-paused' }, dpoJwt)).json<{ restrictionId: string }>();

    const { regulatoryCollectionId } = (await post('/regulatory/collections', { regulatorCode: 'SFC', collectionTypeCode: 'annual-return', academicYear: '2027-28' })).json<{ regulatoryCollectionId: string }>();
    const { collectionSnapshotId } = (await post(`/regulatory/collections/${regulatoryCollectionId}/snapshots`, { sourceTransactionTime: new Date().toISOString() })).json<{ collectionSnapshotId: string }>();
    expect((await post(`/regulatory/snapshots/${collectionSnapshotId}/records`, { enrolmentId, recordPayload: { enrolmentId } })).statusCode).toBe(201);

    const held = await ctx.app.inject({ method: 'GET', url: `/api/v1/regulatory/collections/${regulatoryCollectionId}/restriction-held`, headers: { authorization: `Bearer ${jwt}` } });
    expect(held.json()).toEqual([expect.objectContaining({ enrolmentId })]);
    const refused = await post(`/regulatory/collections/${regulatoryCollectionId}/signoff`, { collectionSnapshotId, commentary: 'Reviewed' }, signer);
    expect(refused.statusCode).toBe(409);
    expect(refused.json<{ type: string }>().type).toBe('https://srs.example.com/errors/restriction-held');
    expect((await post(`/regulatory/collections/${regulatoryCollectionId}/submit`, { collectionSnapshotId })).statusCode).toBe(409);

    await new Promise((r) => setTimeout(r, 5));
    const lifted = await ctx.app.inject({ method: 'PATCH', url: `/api/v1/rights-restrictions/${restriction.restrictionId}/lift`, headers: { authorization: `Bearer ${dpoJwt}` }, payload: { liftReasonCode: 'person-withdrew', subjectInformedAt: new Date().toISOString() } });
    expect(lifted.statusCode).toBe(204);
    expect((await ctx.app.inject({ method: 'GET', url: `/api/v1/regulatory/collections/${regulatoryCollectionId}/restriction-held`, headers: { authorization: `Bearer ${jwt}` } })).json()).toEqual([]);
    expect((await post(`/regulatory/collections/${regulatoryCollectionId}/signoff`, { collectionSnapshotId, commentary: 'Reviewed' }, signer)).statusCode).toBe(201);
  });
});

describe('sign-off bound to a snapshot and its hash (BL-294, ADR-018)', () => {
  const post = (url: string, payload: Record<string, unknown>, token = jwt) => ctx.app.inject({ method: 'POST', url: `/api/v1${url}`, headers: { authorization: `Bearer ${token}` }, payload });
  async function prepared(regulatorCode = 'SFC') {
    const { regulatoryCollectionId } = (await post('/regulatory/collections', {
      regulatorCode, collectionTypeCode: 'annual-return', academicYear: '2027-28',
      specificationVersion: 'SFC 2027-28 v1.0', referencePeriodStart: '2027-08-01', referencePeriodEnd: '2028-07-31', submissionDeadline: '2028-10-15',
    })).json<{ regulatoryCollectionId: string }>();
    const { collectionSnapshotId } = (await post(`/regulatory/collections/${regulatoryCollectionId}/snapshots`, { sourceTransactionTime: new Date().toISOString() })).json<{ collectionSnapshotId: string }>();
    expect((await post(`/regulatory/snapshots/${collectionSnapshotId}/records`, { recordPayload: { headcount: 120 } })).statusCode).toBe(201);
    return { regulatoryCollectionId, collectionSnapshotId };
  }

  it('records the ADR-018 attributes and the UKPRN on the collection', async () => {
    await ctx.app.inject({ method: 'PATCH', url: '/api/v1/tenant/configuration', headers: { authorization: `Bearer ${await ctx.makeJwt({ roles: ['tenant-administrator'] })}` }, payload: { ukprn: '10007145' } });
    const { regulatoryCollectionId } = await prepared();
    const list = (await ctx.app.inject({ method: 'GET', url: '/api/v1/regulatory/collections?regulatorCode=SFC', headers: { authorization: `Bearer ${jwt}` } })).json<Array<Record<string, unknown>>>();
    expect(list.find((c) => c['regulatoryCollectionId'] === regulatoryCollectionId)).toMatchObject({
      specificationVersion: 'SFC 2027-28 v1.0', referencePeriodStart: '2027-08-01', referencePeriodEnd: '2028-07-31', submissionDeadline: '2028-10-15', providerUkprn: '10007145',
    });
    expect((await post('/regulatory/collections', { regulatorCode: 'SFC', collectionTypeCode: 'x', academicYear: '2027-28', referencePeriodStart: '2028-08-01', referencePeriodEnd: '2028-07-31' })).statusCode).toBe(422);
  });

  it('needs regulatory:sign-off, and the preparer may not sign their own snapshot', async () => {
    const { regulatoryCollectionId, collectionSnapshotId } = await prepared();
    expect((await post(`/regulatory/collections/${regulatoryCollectionId}/signoff`, { collectionSnapshotId })).statusCode).toBe(403);
    // The preparer also holds the accountable officer role: still refused.
    const preparerAsSigner = await ctx.makeJwt({ roles: ['accountable-officer', 'registry-administrator'] });
    expect((await post(`/regulatory/collections/${regulatoryCollectionId}/signoff`, { collectionSnapshotId }, preparerAsSigner)).statusCode).toBe(403);
    expect((await post(`/regulatory/collections/${regulatoryCollectionId}/signoff`, { collectionSnapshotId }, signer)).statusCode).toBe(201);
  });

  it('cannot submit an unsigned snapshot; signing freezes the records; the submission records the hash, channel, receipt and what it amends', async () => {
    const { regulatoryCollectionId, collectionSnapshotId } = await prepared();
    expect((await post(`/regulatory/collections/${regulatoryCollectionId}/submit`, { collectionSnapshotId })).statusCode).toBe(409);
    expect((await post(`/regulatory/collections/${regulatoryCollectionId}/signoff`, { collectionSnapshotId }, signer)).statusCode).toBe(201);
    expect((await post(`/regulatory/collections/${regulatoryCollectionId}/signoff`, { collectionSnapshotId }, signer)).statusCode).toBe(409);
    expect((await post(`/regulatory/snapshots/${collectionSnapshotId}/records`, { recordPayload: { headcount: 1 } })).statusCode).toBe(409);
    expect((await post(`/regulatory/collections/${regulatoryCollectionId}/submit`, { collectionSnapshotId, channelCode: 'carrier-pigeon' })).statusCode).toBe(422);
    const first = await post(`/regulatory/collections/${regulatoryCollectionId}/submit`, { collectionSnapshotId, channelCode: 'regulator-portal', submissionReference: 'UP-1' });
    expect(first.statusCode, first.body).toBe(201);
    const { submissionId } = first.json<{ submissionId: string }>();
    expect((await post(`/regulatory/submissions/${submissionId}/receipt`, { receiptReference: 'SFC-ACK-77' })).statusCode).toBe(204);
    expect((await post(`/regulatory/submissions/${submissionId}/receipt`, { receiptReference: 'again' })).statusCode).toBe(409);

    const [row] = (await ctx.db.execute(sql`SELECT s.payload_hash, s.channel_code, s.receipt_reference, g.content_hash AS signed, n.content_hash AS snap, n.frozen_at
      FROM regulatory_submission s JOIN regulatory_signoff g ON g.collection_snapshot_id = s.collection_snapshot_id JOIN collection_snapshot n ON n.id = s.collection_snapshot_id
      WHERE s.id = ${submissionId}::uuid`)) as unknown as Array<{ payload_hash: string; channel_code: string; receipt_reference: string; signed: string; snap: string; frozen_at: Date | null }>;
    expect(row).toMatchObject({ channel_code: 'regulator-portal', receipt_reference: 'SFC-ACK-77' });
    expect(row!.payload_hash).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(row!.payload_hash).toBe(row!.signed);
    expect(row!.snap).toBe(row!.signed);
    expect(row!.frozen_at).not.toBeNull();

    // An amendment names the submission it amends, which must be of the same collection.
    const other = await prepared();
    expect((await post(`/regulatory/collections/${regulatoryCollectionId}/submit`, { collectionSnapshotId, amendsSubmissionId: other.collectionSnapshotId })).statusCode).toBe(422);
    expect((await post(`/regulatory/collections/${regulatoryCollectionId}/submit`, { collectionSnapshotId, amendsSubmissionId: submissionId })).statusCode).toBe(201);
  });

  it('refuses to submit a signed snapshot whose records changed behind the service', async () => {
    const { regulatoryCollectionId, collectionSnapshotId } = await prepared();
    expect((await post(`/regulatory/collections/${regulatoryCollectionId}/signoff`, { collectionSnapshotId }, signer)).statusCode).toBe(201);
    await ctx.fixture(sql`UPDATE regulatory_record SET record_payload = '{"headcount": 121}'::jsonb WHERE collection_snapshot_id = ${collectionSnapshotId}::uuid`);
    const res = await post(`/regulatory/collections/${regulatoryCollectionId}/submit`, { collectionSnapshotId });
    expect(res.statusCode).toBe(409);
    expect(res.json<{ detail: string }>().detail).toContain('changed since they were signed off');
  });

  it('raises a case deadline for the submission deadline, met when the collection is submitted (BL-740)', async () => {
    const { regulatoryCollectionId, collectionSnapshotId } = await prepared('MEDR');
    const deadline = async () => ((await ctx.db.execute(sql`SELECT process_id, owner_role_code, status_code FROM case_deadline
      WHERE subject_type = 'regulatory_collection' AND subject_id = ${regulatoryCollectionId}::uuid`)) as unknown as Array<Record<string, unknown>>)[0];
    expect(await deadline()).toMatchObject({ process_id: 'BP-07-006', owner_role_code: 'regulatory-officer', status_code: 'open' });
    expect((await post(`/regulatory/collections/${regulatoryCollectionId}/signoff`, { collectionSnapshotId }, signer)).statusCode).toBe(201);
    expect((await post(`/regulatory/collections/${regulatoryCollectionId}/submit`, { collectionSnapshotId })).statusCode).toBe(201);
    expect(await deadline()).toMatchObject({ status_code: 'met' });
  });

  it('refuses a snapshot of another collection', async () => {
    const a = await prepared();
    const b = await prepared();
    expect((await post(`/regulatory/collections/${a.regulatoryCollectionId}/signoff`, { collectionSnapshotId: b.collectionSnapshotId }, signer)).statusCode).toBe(422);
  });
});
