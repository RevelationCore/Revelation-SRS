/**
 * BL-208 (Phase 3 D-19, SME-74): before registering, a student may use only
 * the routes on the allow list; everything else, including any route added
 * later, is refused with `registration-required` until it is classified.
 */
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';

import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { PRE_REGISTRATION_ROUTES, preRegistrationEntry } from '../src/platform/access/pre-registration-guard.js';

import { startTestApp, type TestApp } from './helpers/test-app.js';

let ctx: TestApp;
let registryJwt: string;
let adminJwt: string;

type Method = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
const call = (method: Method, url: string, jwt: string, payload?: Record<string, unknown>) =>
  ctx.app.inject({ method, url: `/api/v1${url}`, headers: { authorization: `Bearer ${jwt}` }, ...(payload ? { payload } : {}) });
const isRegistrationRequired = (res: { statusCode: number; body: string }) =>
  res.statusCode === 403 && res.body.includes('registration-required');

beforeAll(async () => {
  ctx = await startTestApp();
  registryJwt = await ctx.makeJwt({ sub: 'prereg-registry', roles: ['registry-administrator'] });
  adminJwt = await ctx.makeJwt({ sub: 'prereg-admin', roles: ['tenant-administrator'] });
}, 120_000);

afterAll(async () => { await ctx?.teardown(); });

async function enrol(personId: string, status: 'pre-registration' | 'enrolled'): Promise<string> {
  const res = await call('POST', '/enrolments', registryJwt, { personId, modeOfStudyCode: 'full-time', academicYearOfEntry: '2040-41', startDate: '2040-09-20', feeStatusCode: 'home' });
  expect(res.statusCode, res.body).toBe(201);
  const enrolmentId = res.json<{ enrolmentId: string }>().enrolmentId;
  await ctx.fixture(sql`UPDATE enrolment SET status_code = ${status} WHERE id = ${enrolmentId} AND recorded_until IS NULL`);
  return enrolmentId;
}

async function student(name: string, statuses: Array<'pre-registration' | 'enrolled'>) {
  const personId = (await call('POST', '/students', registryJwt, { legalFirstName: name, legalFamilyName: 'Prereg' })).json<{ personId: string }>().personId;
  const enrolmentIds: string[] = [];
  for (const s of statuses) enrolmentIds.push(await enrol(personId, s));
  return { personId, enrolmentIds, jwt: await ctx.makeJwt({ sub: `prereg-${name}`, roles: ['student'], srsPersonId: personId }) };
}

describe('a student who has not yet registered (D-19, SME-74)', () => {
  it('may check their details, register, ask for support and read notices, and is refused the rest', async () => {
    const s = await student('Pia', ['pre-registration']);
    const [enrolmentId] = s.enrolmentIds;
    for (const url of [
      `/students/${s.personId}`, `/students/${s.personId}/enrolments`, `/students/${s.personId}/enrolments/${enrolmentId}`,
      `/students/${s.personId}/registrations`, `/students/${s.personId}/disability-declarations`, `/students/${s.personId}/addresses`,
      '/notifications', `/enrolments/${enrolmentId}/status-case-options`,
    ]) {
      const res = await call('GET', url, s.jwt);
      expect(res.statusCode, `${url}: ${res.body}`).toBe(200);
    }
    for (const url of [
      `/students/${s.personId}/exceptional-circumstances`, `/students/${s.personId}/documents`,
      `/students/${s.personId}/graduation-invitations`, `/students/${s.personId}/enrolments/${enrolmentId}/pgr/supervision`,
    ]) {
      const res = await call('GET', url, s.jwt);
      expect(isRegistrationRequired(res), `${url}: ${res.statusCode} ${res.body}`).toBe(true);
      expect(res.json<{ detail: string }>().detail).toContain('available once you have registered');
    }
    const ec = await call('POST', '/exceptional-circumstances/submissions', s.jwt, { personId: s.personId, description: 'Before arrival' });
    expect(isRegistrationRequired(ec) || ec.statusCode === 400, ec.body).toBe(true);

    // Staff are not affected.
    expect((await call('GET', `/students/${s.personId}/exceptional-circumstances`, registryJwt)).statusCode).toBe(200);
  });

  it('may tell us they are not coming', async () => {
    const s = await student('Nat', ['pre-registration']);
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London' }).format(new Date());
    const opened = await call('POST', `/enrolments/${s.enrolmentIds[0]}/status-cases`, s.jwt, { caseTypeCode: 'withdrawal', reasonCategoryCode: 'employment', requestedEffectiveDate: today });
    expect(opened.statusCode, opened.body).toBe(201);
    const id = opened.json<{ statusCaseId: string }>().statusCaseId;
    const taken = await call('POST', `/status-cases/${id}/withdrawal`, s.jwt, {});
    expect(isRegistrationRequired(taken), taken.body).toBe(false);
  });

  it('is not limited once registered, and a second programme waiting for registration limits only that enrolment', async () => {
    const enrolled = await student('Eno', ['enrolled']);
    expect((await call('GET', `/students/${enrolled.personId}/exceptional-circumstances`, enrolled.jwt)).statusCode).toBe(200);

    const both = await student('Bo', ['enrolled', 'pre-registration']);
    const [current, next] = both.enrolmentIds;
    expect((await call('GET', `/students/${both.personId}/exceptional-circumstances`, both.jwt)).statusCode).toBe(200);
    expect(isRegistrationRequired(await call('GET', `/students/${both.personId}/enrolments/${current}/pgr/supervision`, both.jwt))).toBe(false);
    expect(isRegistrationRequired(await call('GET', `/students/${both.personId}/enrolments/${next}/pgr/supervision`, both.jwt))).toBe(true);
  });

  it('may choose modules unless the institution keeps that until registration (access.preRegistration.moduleSelection)', async () => {
    const s = await student('Mo', ['pre-registration']);
    const set = (value: string | null) => call('PATCH', '/tenant/configuration', adminJwt, { access: { preRegistration: { moduleSelection: value } } });
    expect(isRegistrationRequired(await call('GET', '/module-selection-proposals', s.jwt))).toBe(false);
    const changed = await set('refused');
    expect(changed.statusCode, changed.body).toBe(200);
    try {
      expect(isRegistrationRequired(await call('GET', '/module-selection-proposals', s.jwt))).toBe(true);
      expect(isRegistrationRequired(await call('GET', '/module-registrations', s.jwt))).toBe(true);
      // The rest of the allow list is unchanged.
      expect((await call('GET', `/students/${s.personId}/registrations`, s.jwt)).statusCode).toBe(200);
    } finally {
      expect((await set(null)).statusCode).toBe(200);
    }
  });

  it('is refused every route not on the allow list, so a new route is closed until it is classified', async () => {
    const s = await student('Fay', ['pre-registration']);
    const spec = JSON.parse(readFileSync(new URL('../openapi/v1.json', import.meta.url), 'utf8')) as { paths: Record<string, Record<string, unknown>> };
    const specRoutes = new Set<string>();
    const open: string[] = [];
    let refused = 0;
    for (const [path, ops] of Object.entries(spec.paths)) {
      const routeUrl = path.replace(/\{(\w+)\}/g, ':$1');
      for (const method of Object.keys(ops).filter((m) => m !== 'parameters').map((m) => m.toUpperCase() as Method)) {
        specRoutes.add(`${method} ${routeUrl}`);
        if (preRegistrationEntry(method, routeUrl)) continue;
        const url = path
          .replace('{personId}', s.personId).replace('{enrolmentId}', s.enrolmentIds[0]!)
          .replace(/\{\w+\}/g, () => randomUUID())
          .replace(/^\/api\/v1/, '');
        const res = await call(method, url, s.jwt, method === 'GET' || method === 'DELETE' ? undefined : {});
        // A body that fails validation is refused before any hook runs; every other request meets the guard.
        if (isRegistrationRequired(res)) refused += 1;
        else if (res.statusCode !== 400) open.push(`${method} ${path} -> ${res.statusCode}`);
      }
    }
    expect(open).toEqual([]);
    expect(refused).toBeGreaterThan(300); // most of the API, not just a few validation failures
    // Every allow-list entry names a real route, so a rename cannot silently close it.
    const missing = PRE_REGISTRATION_ROUTES.flatMap((e) => e.methods.map((m) => `${m} ${e.url}`)).filter((k) => !specRoutes.has(k));
    expect(missing).toEqual([]);
  }, 300_000);
});
