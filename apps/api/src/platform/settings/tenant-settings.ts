import { eq } from 'drizzle-orm';
import { settingValue, storedValidSetting } from '@revelation-srs/domain';
import { tenants, type Db, type TenantScopedDb } from '@revelation-srs/db';

/**
 * BL-634: the one way services read an institution's settings. Each key must
 * be in the settings catalogue (packages/domain/src/settings-catalogue.ts);
 * apps/api/test/architecture/settings-reads.test.ts fails on any other read
 * of tenant.configuration, on a key the catalogue does not have, and on a
 * catalogued setting nothing reads.
 */
export class TenantSettings {
  constructor(
    private readonly configuration: Record<string, unknown>,
    /** Whether the tenant is a demonstration tenant (SME-9 and BL-650 rules depend on it). */
    readonly demoMode: boolean,
  ) {}

  /** The value in force: the institution's, or the product default (null when there is none). */
  value<T>(key: string): T {
    return settingValue(this.configuration, key) as T;
  }

  /** The institution's own value, or undefined when it has not set a valid one. */
  stored<T>(key: string): T | undefined {
    return storedValidSetting(this.configuration, key) as T | undefined;
  }
}

type Reader = Pick<Db, 'select'> | Pick<TenantScopedDb, 'select'>;

/** The settings of a tenant by id; an unknown tenant reads as all product defaults. */
export async function readTenantSettings(db: Reader, tenantId: string): Promise<TenantSettings> {
  const [row] = await (db as Pick<Db, 'select'>).select({ configuration: tenants.configuration, demoMode: tenants.demoMode }).from(tenants)
    .where(eq(tenants.id, tenantId as `${string}-${string}-${string}-${string}-${string}`)).limit(1);
  return new TenantSettings(row?.configuration ?? {}, row?.demoMode === true);
}

/** The tenant and its settings by tenant code, for public routes that know only the code. */
export async function readTenantSettingsByCode(db: Pick<Db, 'select'>, code: string): Promise<{ tenantId: string; settings: TenantSettings } | null> {
  const [row] = await db.select({ id: tenants.id, configuration: tenants.configuration, demoMode: tenants.demoMode }).from(tenants)
    .where(eq(tenants.code, code)).limit(1);
  return row ? { tenantId: row.id, settings: new TenantSettings(row.configuration ?? {}, row.demoMode === true) } : null;
}
