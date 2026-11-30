import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { startTestApp, type TestApp } from './helpers/test-app.js';

let ctx: TestApp;
let jwt: string;

beforeAll(async () => {
  ctx = await startTestApp();
  jwt = await ctx.makeJwt();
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
      headers: { authorization: `Bearer ${jwt}` },
      payload: { commentary: 'Reviewed and approved' },
    });
    expect(signoff.statusCode).toBe(201);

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

    const signoff = await ctx.app.inject({
      method: 'POST',
      url: `/api/v1/regulatory/collections/${regulatoryCollectionId}/signoff`,
      headers: { authorization: `Bearer ${jwt}` },
      payload: {},
    });
    expect(signoff.statusCode).toBe(422);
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
    const refused = await post(`/regulatory/collections/${regulatoryCollectionId}/signoff`, { commentary: 'Reviewed' });
    expect(refused.statusCode).toBe(409);
    expect(refused.json<{ type: string }>().type).toBe('https://srs.example.com/errors/restriction-held');
    expect((await post(`/regulatory/collections/${regulatoryCollectionId}/submit`, { collectionSnapshotId })).statusCode).toBe(409);

    await new Promise((r) => setTimeout(r, 5));
    const lifted = await ctx.app.inject({ method: 'PATCH', url: `/api/v1/rights-restrictions/${restriction.restrictionId}/lift`, headers: { authorization: `Bearer ${dpoJwt}` }, payload: { liftReasonCode: 'person-withdrew', subjectInformedAt: new Date().toISOString() } });
    expect(lifted.statusCode).toBe(204);
    expect((await ctx.app.inject({ method: 'GET', url: `/api/v1/regulatory/collections/${regulatoryCollectionId}/restriction-held`, headers: { authorization: `Bearer ${jwt}` } })).json()).toEqual([]);
    expect((await post(`/regulatory/collections/${regulatoryCollectionId}/signoff`, { commentary: 'Reviewed' })).statusCode).toBe(201);
  });
});
