import { afterAll, beforeAll, expect, it } from 'vitest';

import { clockNow } from '../src/platform/clock.js';

import { startTestApp, type TestApp } from './helpers/test-app.js';

let ctx: TestApp;
beforeAll(async () => { ctx = await startTestApp(); }, 120_000);
afterAll(async () => { await ctx?.teardown(); });

it('refuses a future birth date with a field error and leaves identity unchanged', async () => {
  const headers = { authorization: `Bearer ${await ctx.makeJwt()}` };
  const created = await ctx.app.inject({ method: 'POST', url: '/api/v1/students', headers,
    payload: { legalFirstName: 'Date', legalFamilyName: 'Test', dateOfBirth: '1989-08-20' } });
  expect(created.statusCode).toBe(201);
  const url = `/api/v1/students/${created.json<{ personId: string }>().personId}`;
  const tomorrow = clockNow();
  tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);
  const rejected = await ctx.app.inject({ method: 'PATCH', url: `${url}/identity`, headers,
    payload: { dateOfBirth: tomorrow.toISOString().slice(0, 10), preferredName: 'Must not save' } });
  expect(rejected.statusCode).toBe(422);
  expect(rejected.json()).toMatchObject({ errors: [{ field: 'dateOfBirth', message: 'Date of birth cannot be in the future.' }] });
  const student = await ctx.app.inject({ method: 'GET', url, headers });
  expect(student.json()).toMatchObject({ identity: { dateOfBirth: '1989-08-20', preferredName: null } });
  const history = await ctx.app.inject({ method: 'GET', url: `${url}/identity-history`, headers });
  expect(history.json()).toHaveLength(1);
});

it.each(['1989-08-20', clockNow().toISOString().slice(0, 10)])('allows a past or current birth date (%s)', async (dateOfBirth) => {
  const headers = { authorization: `Bearer ${await ctx.makeJwt()}` };
  const created = await ctx.app.inject({ method: 'POST', url: '/api/v1/students', headers,
    payload: { legalFirstName: 'Valid', legalFamilyName: 'Date' } });
  expect(created.statusCode).toBe(201);
  const updated = await ctx.app.inject({ method: 'PATCH', url: `/api/v1/students/${created.json<{ personId: string }>().personId}/identity`, headers,
    payload: { dateOfBirth } });
  expect(updated.statusCode).toBe(204);
});

it('refuses a future birth date when a student is created, by any path', async () => {
  const headers = { authorization: `Bearer ${await ctx.makeJwt()}` };
  const tomorrow = clockNow();
  tomorrow.setUTCDate(tomorrow.getUTCDate() + 2);
  const dateOfBirth = tomorrow.toISOString().slice(0, 10);
  const rejected = await ctx.app.inject({ method: 'POST', url: '/api/v1/students', headers,
    payload: { legalFirstName: 'Future', legalFamilyName: 'Born', dateOfBirth } });
  expect(rejected.statusCode).toBe(422);
  expect(rejected.json()).toMatchObject({ errors: [{ field: 'dateOfBirth', message: 'Date of birth cannot be in the future.' }] });
  // The service refuses it too, so admissions conversion and UCAS intake cannot store one.
  await expect(ctx.app.studentService.createPerson(ctx.tenantId, { legalFirstName: 'Future', legalFamilyName: 'Born', dateOfBirth }))
    .rejects.toMatchObject({ name: 'ValidationError' });
});
