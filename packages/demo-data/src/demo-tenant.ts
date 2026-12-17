import { tenants, type Db } from '@revelation-srs/db';
import { and, eq } from 'drizzle-orm';

import { wipeTenantScenarioData } from './reset.js';
import { assertResetAllowed } from './safety.js';

export const DEFAULT_DEMO_TENANT_CODE = 'DEMO';
/**
 * The id the default demo tenant must have. The development realm's users
 * (infra/compose/keycloak/srs-realm.json) and setup-keycloak's default carry
 * this tenant_id, and each student persona's srs_person_id is derived from it
 * (packages/demo-data/src/generators/keycloak.ts). A default demo tenant with
 * any other id signs every persona in to a tenant that does not exist, and the
 * portal answers 404 for their person record (BL-375, BL-516).
 */
export const DEFAULT_DEMO_TENANT_ID = '00000000-0000-0000-0000-000000000001';
export const DEFAULT_DEMO_TENANT_NAME = 'Demo Institution';

export class DemoTenantError extends Error {}

/**
 * Resolves the demo tenant a command operates on.
 *
 * - An explicit id wins; then an explicit code (which must be a demo tenant).
 * - Otherwise the default demo tenant, the one the realm's personas belong to.
 * - Otherwise, for `reset` (allowCreate), the default is created. A default
 *   demo tenant left from before BL-375 (code DEMO, another id) is retired
 *   first: its scenario data is wiped, its code freed and demo mode turned
 *   off, so the personas and the data meet in one tenant again. Demo tenants
 *   with other codes (hosted demos) are never touched; name them with
 *   --tenant-code.
 * - Otherwise any demo tenant, as before, with a warning if it is a stale
 *   default.
 */
export async function resolveDemoTenant(
  db: Db,
  opts: { tenantId?: string | undefined; tenantCode?: string | undefined; allowCreate?: boolean },
  log: (msg: string) => void = (msg) => { console.log(msg); },
): Promise<string> {
  if (opts.tenantId) return opts.tenantId;

  if (opts.tenantCode) {
    const [row] = await db.select({ id: tenants.id }).from(tenants)
      .where(and(eq(tenants.code, opts.tenantCode), eq(tenants.demoMode, true))).limit(1);
    if (row) return row.id;
    throw new DemoTenantError(`No demo tenant found with code "${opts.tenantCode}". Ensure the tenant exists and has demo_mode = true.`);
  }

  const [preferred] = await db.select({ id: tenants.id }).from(tenants)
    .where(and(eq(tenants.id, DEFAULT_DEMO_TENANT_ID), eq(tenants.demoMode, true))).limit(1);
  if (preferred) return preferred.id;

  const demoTenants = await db.select({ id: tenants.id, code: tenants.code }).from(tenants).where(eq(tenants.demoMode, true));
  const staleDefault = demoTenants.find((t) => t.code === DEFAULT_DEMO_TENANT_CODE);

  if (opts.allowCreate) {
    if (staleDefault) {
      await assertResetAllowed(db, staleDefault.id);
      await wipeTenantScenarioData(db, staleDefault.id);
      await db.update(tenants)
        .set({ code: `${DEFAULT_DEMO_TENANT_CODE}-retired-${staleDefault.id.slice(0, 8)}`, demoMode: false, active: false })
        .where(eq(tenants.id, staleDefault.id));
      log(`Retired demo tenant "${DEFAULT_DEMO_TENANT_CODE}" (${staleDefault.id}): its id is not the one the demo personas use. Its scenario data was wiped.`);
    } else if (demoTenants[0]) {
      return demoTenants[0].id;
    }
    const [created] = await db.insert(tenants).values({
      id: DEFAULT_DEMO_TENANT_ID, code: DEFAULT_DEMO_TENANT_CODE, name: DEFAULT_DEMO_TENANT_NAME, active: true, demoMode: true,
    }).returning({ id: tenants.id });
    log(`Created demo tenant "${DEFAULT_DEMO_TENANT_CODE}" (${created!.id}).`);
    return created!.id;
  }

  if (demoTenants[0]) {
    if (staleDefault) log(`Warning: demo tenant "${DEFAULT_DEMO_TENANT_CODE}" has id ${staleDefault.id}, not ${DEFAULT_DEMO_TENANT_ID}, so the demo personas cannot see its data. Run pnpm demo:reset <slug> to replace it.`);
    return (staleDefault ?? demoTenants[0]).id;
  }
  throw new DemoTenantError('No demo tenant found. Ensure a tenant exists with demo_mode = true, or supply --tenant-code.');
}
