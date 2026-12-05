import { tenants, type Db } from '@revelation-srs/db';
import { eq } from 'drizzle-orm';

/** The product default when an institution has not set its time zone (principle §19). */
export const DEFAULT_TIME_ZONE = 'Europe/London';

/** The UTC offset of a time zone at an instant, in milliseconds. */
function offsetMs(timeZone: string, at: number): number {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
  }).formatToParts(new Date(at));
  const get = (type: string) => Number(parts.find((p) => p.type === type)!.value);
  return Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second')) - at;
}

/**
 * 00:00 on a calendar date in a time zone, as an instant (ADR-037 item 4):
 * an effective date starts at the institution's midnight, not UTC's.
 */
export function startOfDayInZone(date: string, timeZone: string = DEFAULT_TIME_ZONE): Date {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  const utcMidnight = Date.UTC(y, m - 1, d);
  let at = utcMidnight - offsetMs(timeZone, utcMidnight);
  at = utcMidnight - offsetMs(timeZone, at); // across a clock change
  return new Date(at);
}

/** The calendar date of an instant in a time zone (YYYY-MM-DD). */
export function dateInZone(at: Date, timeZone: string = DEFAULT_TIME_ZONE): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(at);
}

/** The institution's time zone: tenant configuration defaultTimezone (or timezone), else Europe/London. */
export async function tenantTimeZone(db: Db, tenantId: string): Promise<string> {
  const [row] = await db.select({ configuration: tenants.configuration }).from(tenants).where(eq(tenants.id, tenantId as `${string}-${string}-${string}-${string}-${string}`)).limit(1);
  const cfg = row?.configuration ?? {};
  const zone = cfg['defaultTimezone'] ?? cfg['timezone'];
  if (typeof zone === 'string' && zone) {
    try { new Intl.DateTimeFormat('en-GB', { timeZone: zone }); return zone; } catch { /* an unknown zone falls back */ }
  }
  return DEFAULT_TIME_ZONE;
}
