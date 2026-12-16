/**
 * BL-736 (ADR-044 Decision 6): the provider allocates each student's HESA SID
 * under Data Futures, from its UKPRN and a sequence per year of entry.
 */
import { isValidSid } from '@revelation-srs/domain';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { startTestApp, type TestApp } from './helpers/test-app.js';

let ctx: TestApp;
let registry: string;
let regulatory: string;
let admin: string;

beforeAll(async () => {
  ctx = await startTestApp();
  registry = await ctx.makeJwt({ sub: 'registry-1', roles: ['registry-administrator'] });
  regulatory = await ctx.makeJwt({ sub: 'regulatory-1', roles: ['regulatory-officer'] });
  admin = await ctx.makeJwt({ sub: 'admin-1', roles: ['tenant-administrator'] });
}, 120_000);

afterAll(async () => { await ctx?.teardown(); });

const call = (method: 'GET' | 'POST' | 'PATCH' | 'PUT', url: string, jwt: string, payload?: Record<string, unknown>) =>
  ctx.app.inject({ method, url: `/api/v1${url}`, headers: { authorization: `Bearer ${jwt}` }, ...(payload ? { payload } : {}) });

async function student(name: string, academicYearOfEntry = '2026-27'): Promise<string> {
  const person = await call('POST', '/students', registry, { legalFirstName: name, legalFamilyName: 'Sid' });
  const personId = person.json<{ personId: string }>().personId;
  const enrolment = await call('POST', '/enrolments', registry, { personId, modeOfStudyCode: 'full-time', academicYearOfEntry, startDate: `${academicYearOfEntry.slice(0, 4)}-09-21` });
  expect(enrolment.statusCode, enrolment.body).toBe(201);
  return personId;
}

describe('HESA SID allocation (BL-736)', () => {
  it('refuses to allocate until the UKPRN is set', async () => {
    const p = await student('NoUkprn');
    const res = await call('POST', `/students/${p}/hesa-sid`, regulatory);
    expect(res.statusCode).toBe(422);
    expect(res.json<{ detail: string }>().detail).toContain('UKPRN');
  });

  it('allocates year of entry, UKPRN, the next reference and a check digit; a second call keeps it', async () => {
    expect((await call('PATCH', '/tenant/configuration', admin, { ukprn: '10007145' })).statusCode).toBe(200);
    const p = await student('First');
    const first = await call('POST', `/students/${p}/hesa-sid`, regulatory);
    expect(first.statusCode, first.body).toBe(200);
    const { sid, allocated } = first.json<{ sid: string; allocated: boolean }>();
    expect(allocated).toBe(true);
    expect(isValidSid(sid)).toBe(true);
    expect(sid.slice(0, 10)).toBe('2610007145');
    expect((await call('POST', `/students/${p}/hesa-sid`, regulatory)).json()).toEqual({ sid, allocated: false });
    expect((await call('GET', `/students/${p}`, registry)).json<{ hesaId: string }>().hesaId).toBe(sid);
  });

  it('gives concurrent allocations distinct references', async () => {
    const people = await Promise.all(['C1', 'C2', 'C3', 'C4', 'C5', 'C6'].map((n) => student(n)));
    const sids = await Promise.all(people.map(async (p) => (await call('POST', `/students/${p}/hesa-sid`, regulatory)).json<{ sid: string }>().sid));
    expect(new Set(sids).size).toBe(6);
    expect(sids.every(isValidSid)).toBe(true);
  });

  it('starts a year from a loaded sequence, which only moves forward, and keeps years apart', async () => {
    expect((await call('PUT', '/regulatory/hesa/sid-sequences/25', regulatory, { lastReference: 41000 })).statusCode).toBe(200);
    const p = await student('Migrated', '2025-26');
    const { sid } = (await call('POST', `/students/${p}/hesa-sid`, regulatory)).json<{ sid: string }>();
    expect(sid.slice(0, 16)).toBe('2510007145041001');
    expect((await call('PUT', '/regulatory/hesa/sid-sequences/25', regulatory, { lastReference: 100 })).statusCode).toBe(409);
    const list = (await call('GET', '/regulatory/hesa/sid-sequences', regulatory)).json<Array<{ entryYear: string; lastReference: number }>>();
    expect(list.find((s) => s.entryYear === '25')!.lastReference).toBe(41001);
    expect(list.find((s) => s.entryYear === '26')!.lastReference).toBeGreaterThanOrEqual(7);
  });

  it('refuses a loaded SID another student already holds', async () => {
    const a = await student('HoldA');
    const b = await student('HoldB');
    const { sid } = (await call('POST', `/students/${a}/hesa-sid`, regulatory)).json<{ sid: string }>();
    expect((await call('PATCH', `/students/${b}/hesa-id`, registry, { hesaId: sid })).statusCode).toBe(409);
  });

  it('a generated return allocates SIDs to the students in it who have none', async () => {
    const p = await student('InReturn', '2024-25');
    await ctx.fixture(sql`UPDATE enrolment SET status_code = 'enrolled' WHERE person_id = ${p}::uuid`);
    const gen = await call('POST', '/regulatory/hesa/returns', regulatory, { academicYear: '2024-25' });
    expect(gen.statusCode, gen.body).toBe(201);
    const hesaId = (await call('GET', `/students/${p}`, registry)).json<{ hesaId: string | null }>().hesaId;
    expect(hesaId && isValidSid(hesaId) && hesaId.startsWith('24')).toBe(true);
  });
});
