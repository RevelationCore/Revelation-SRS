/**
 * BL-516: the demo personas' srs_person_id values are derived from
 * DEFAULT_DEMO_TENANT_ID. A default demo tenant created with any other id
 * (before BL-375) kept receiving every reset, so the portal personas got 404
 * for their own person record. resolveDemoTenant prefers the default tenant,
 * and a reset retires a stale one; hosted demo tenants are left alone.
 */
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { createDb, type Db } from '@revelation-srs/db';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { DEFAULT_DEMO_TENANT_ID, resolveDemoTenant } from '../src/demo-tenant.js';

import { applyAllMigrations } from './helpers/migrations.js';

const STALE = '6d225e7a-a338-4d79-be96-67853d0ab6b4';
const HOSTED = 'dd000000-0000-4000-8000-0000000000c3';
const quiet = () => undefined;

let container: StartedPostgreSqlContainer;
let db: Db;

beforeAll(async () => {
  container = await new PostgreSqlContainer('postgres:16-alpine').withDatabase('srs_demo_tenant_test').start();
  db = createDb(container.getConnectionUri());
  await applyAllMigrations(db);
  await db.execute(sql`UPDATE deployment_environment SET active = false WHERE production_like = true`);
  process.env['DEMO_DATA_ENABLED'] = 'true';
  process.env['DEMO_RESET_ALLOWED'] = 'true';
}, 240_000);

afterAll(async () => {
  delete process.env['DEMO_DATA_ENABLED'];
  delete process.env['DEMO_RESET_ALLOWED'];
  await container?.stop();
});

const tenant = async (id: string) =>
  (await db.execute(sql`SELECT code, demo_mode, active FROM tenant WHERE id = ${id}`) as unknown as Array<{ code: string; demo_mode: boolean; active: boolean }>)[0];

describe('resolveDemoTenant', () => {
  it('uses a hosted demo tenant with its own code, and creates nothing', async () => {
    await db.execute(sql`INSERT INTO tenant (id, code, name, active, demo_mode) VALUES (${HOSTED}, 'HOSTED', 'DEMO - Hosted', true, true)`);
    expect(await resolveDemoTenant(db, { allowCreate: true }, quiet)).toBe(HOSTED);
    expect(await tenant(DEFAULT_DEMO_TENANT_ID)).toBeUndefined();
    await db.execute(sql`UPDATE tenant SET demo_mode = false WHERE id = ${HOSTED}`);
  });

  it('on reset, retires a default demo tenant with the wrong id and creates the one the personas use', async () => {
    await db.execute(sql`INSERT INTO tenant (id, code, name, active, demo_mode) VALUES (${STALE}, 'DEMO', 'Demo Institution', true, true)`);
    await db.execute(sql`INSERT INTO person (id, tenant_id, student_number) VALUES (gen_random_uuid(), ${STALE}, 'STALE-1')`);
    // Before the reset, other commands warn and keep using it.
    const warnings: string[] = [];
    expect(await resolveDemoTenant(db, {}, (m) => warnings.push(m))).toBe(STALE);
    expect(warnings.join()).toMatch(/cannot see its data/);

    expect(await resolveDemoTenant(db, { allowCreate: true }, quiet)).toBe(DEFAULT_DEMO_TENANT_ID);
    expect(await tenant(DEFAULT_DEMO_TENANT_ID)).toMatchObject({ code: 'DEMO', demo_mode: true, active: true });
    expect(await tenant(STALE)).toMatchObject({ code: 'DEMO-retired-6d225e7a', demo_mode: false, active: false });
    const [left] = await db.execute(sql`SELECT count(*)::int AS n FROM person WHERE tenant_id = ${STALE}`) as unknown as Array<{ n: number }>;
    expect(left?.n).toBe(0);
  });

  it('afterwards, every command resolves the default tenant', async () => {
    expect(await resolveDemoTenant(db, {}, quiet)).toBe(DEFAULT_DEMO_TENANT_ID);
    expect(await resolveDemoTenant(db, { allowCreate: true }, quiet)).toBe(DEFAULT_DEMO_TENANT_ID);
  });

  it('honours an explicit code, and refuses a code that is not a demo tenant', async () => {
    await db.execute(sql`UPDATE tenant SET demo_mode = true WHERE id = ${HOSTED}`);
    expect(await resolveDemoTenant(db, { tenantCode: 'HOSTED' }, quiet)).toBe(HOSTED);
    await expect(resolveDemoTenant(db, { tenantCode: 'DEMO-retired-6d225e7a' }, quiet)).rejects.toThrow(/No demo tenant found/);
  });
});
