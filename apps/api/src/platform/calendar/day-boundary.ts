import { type Db } from '@revelation-srs/db';

import { readTenantSettings } from '../settings/tenant-settings.js';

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

/** 23:59:59 on a calendar date in a time zone: the last moment a deadline stated as a date is met. */
export function endOfDayInZone(date: string, timeZone: string = DEFAULT_TIME_ZONE): Date {
  const next = new Date(`${date}T00:00:00Z`);
  next.setUTCDate(next.getUTCDate() + 1);
  return new Date(startOfDayInZone(next.toISOString().slice(0, 10), timeZone).getTime() - 1000);
}

/** The calendar date of an instant in a time zone (YYYY-MM-DD). */
export function dateInZone(at: Date, timeZone: string = DEFAULT_TIME_ZONE): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(at);
}

/** The wall-clock time of day of an instant in a time zone, in milliseconds after local midnight. */
export function timeOfDayInZone(at: Date, timeZone: string = DEFAULT_TIME_ZONE): number {
  const local = at.getTime() + offsetMs(timeZone, at.getTime());
  return ((local % 86_400_000) + 86_400_000) % 86_400_000;
}

/** The instant at a wall-clock time of day (ms after midnight) on a calendar date in a time zone. */
export function atTimeOfDayInZone(date: string, msOfDay: number, timeZone: string = DEFAULT_TIME_ZONE): Date {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  const wall = Date.UTC(y, m - 1, d) + msOfDay;
  let at = wall - offsetMs(timeZone, wall);
  at = wall - offsetMs(timeZone, at); // across a clock change
  return new Date(at);
}

/** The institution's time zone: the defaultTimezone setting (BL-632 catalogue), else Europe/London. */
export async function tenantTimeZone(db: Db, tenantId: string): Promise<string> {
  // The catalogue refuses an unknown zone, so a bad stored value reads as the default.
  return (await readTenantSettings(db, tenantId)).value<string>('defaultTimezone');
}
