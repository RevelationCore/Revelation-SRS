import { and, asc, eq, gte, inArray, lte } from 'drizzle-orm';
import { nonWorkingDays, type Db, type NonWorkingDay, withTenantContext } from '@revelation-srs/db';
import { ValidationError } from '@revelation-srs/domain';

import { readTenantSettings } from '../settings/tenant-settings.js';

import { atTimeOfDayInZone, dateInZone, tenantTimeZone, timeOfDayInZone } from './day-boundary.js';

type Uuid = `${string}-${string}-${string}-${string}-${string}`;

export const CALENDAR_DIVISIONS = ['england-and-wales', 'scotland', 'northern-ireland'] as const;
export type CalendarDivision = typeof CALENDAR_DIVISIONS[number];

/** A calendar date (YYYY-MM-DD) moved by whole days, with its day of the week (0 Sunday). */
function shiftDate(date: string, by: number): { date: string; weekday: number } {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + by);
  return { date: d.toISOString().slice(0, 10), weekday: d.getUTCDay() };
}

/** Steps `days` working days from a calendar date (YYYY-MM-DD), forwards or back, on the tenant's calendar. */
async function stepDate(db: Db, tenantId: string, start: string, days: number, direction: 1 | -1, kind: DeadlineKind): Promise<string> {
  const division = await divisionFor(db, tenantId);
  // Enough calendar days to cover the span with any plausible run of holidays.
  const far = shiftDate(start, direction * (days * 2 + 21)).date;
  const [lo, hi] = direction === 1 ? [start, far] : [far, start];
  const rows = await withTenantContext(db, tenantId, (tx) => tx.select({ date: nonWorkingDays.date }).from(nonWorkingDays).where(and(
    eq(nonWorkingDays.tenantId, tenantId as Uuid), inArray(nonWorkingDays.divisionCode, kind === 'statutory' ? [division] : [division, 'tenant']),
    gte(nonWorkingDays.date, lo), lte(nonWorkingDays.date, hi),
  )));
  const closed = new Set(rows.map((r) => r.date));
  let date = start;
  let left = days;
  while (left > 0) {
    const next = shiftDate(date, direction);
    date = next.date;
    if (next.weekday !== 0 && next.weekday !== 6 && !closed.has(date)) left -= 1;
  }
  return date;
}

/**
 * Steps working days from an instant on the institution's own calendar
 * (BL-737, ADR-044): the day an event falls on is its date in the
 * institution's time zone, not in UTC, so an event at 00:30 BST counts from
 * that day. The result keeps the local time of day across a clock change.
 */
async function stepInstant(db: Db, tenantId: string, at: Date, days: number, direction: 1 | -1, kind: DeadlineKind): Promise<Date> {
  const zone = await tenantTimeZone(db, tenantId);
  const date = await stepDate(db, tenantId, dateInZone(at, zone), days, direction, kind);
  return atTimeOfDayInZone(date, timeOfDayInZone(at, zone), zone);
}

/** The tenant's division for bank holidays (calendar.division, default England and Wales). */
async function divisionFor(db: Db, tenantId: string): Promise<CalendarDivision> {
  return (await readTenantSettings(db, tenantId)).value<CalendarDivision>('calendar.division');
}

/**
 * What a deadline counts as non-working (institution-confirmations pre-review
 * F-1, BL-178). A statutory deadline (UKVI reporting, FOI) excludes only
 * weekends and bank holidays: neither the law nor UKVI counts an institution's
 * closure as non-working. An institutional one (a Clearing review, UCAS
 * reconciliation) also skips the institution's closure days.
 */
export type DeadlineKind = 'statutory' | 'institutional';

/**
 * Adds working days to a date (Phase 5 D-42): Monday to Friday, less the
 * tenant's bank holidays for its division and, for an institutional deadline
 * only, its own closure days. The kind is required, so no caller can forget it.
 */
export async function addWorkingDaysFor(db: Db, tenantId: string, from: Date, days: number, kind: DeadlineKind): Promise<Date> {
  return stepInstant(db, tenantId, from, days, 1, kind);
}

/**
 * The working day `days` working days before `to` (a deadline's warning
 * date, ADR-039), counted as addWorkingDaysFor counts forwards. 0 is `to`.
 */
export async function workingDaysBeforeFor(db: Db, tenantId: string, to: Date, days: number, kind: DeadlineKind): Promise<Date> {
  if (days <= 0) return new Date(to);
  return stepInstant(db, tenantId, to, days, -1, kind);
}

/**
 * Adds working days to a calendar date (YYYY-MM-DD) and returns a calendar
 * date, for deadlines the law states as dates (FOIA s.10, UK GDPR Art. 12)
 * where no time of day or time zone is involved.
 */
export async function addWorkingDaysToDate(db: Db, tenantId: string, date: string, days: number, kind: DeadlineKind): Promise<string> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new ValidationError(`Not a calendar date: ${date}`);
  return stepDate(db, tenantId, date, days, 1, kind);
}

/** The GOV.UK bank holidays JSON (https://www.gov.uk/bank-holidays.json). */
export type GovUkBankHolidays = Partial<Record<CalendarDivision, { division?: string; events: Array<{ title: string; date: string; notes?: string; bunting?: boolean }> }>>;

/** Loads bank holidays from the GOV.UK format; existing days are left as they are. */
export async function importBankHolidays(db: Db, tenantId: string, data: GovUkBankHolidays, actorId: string): Promise<{ imported: number }> {
  const rows: Array<typeof nonWorkingDays.$inferInsert> = [];
  for (const division of CALENDAR_DIVISIONS) {
    for (const e of data[division]?.events ?? []) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(e.date) || !e.title) throw new ValidationError(`Invalid bank holiday in ${division}: ${JSON.stringify(e)}`);
      rows.push({ tenantId: tenantId, date: e.date, divisionCode: division, description: e.title, source: 'gov-uk-json', createdBy: actorId });
    }
  }
  if (rows.length === 0) throw new ValidationError('No bank holidays found; expected the GOV.UK bank-holidays.json format');
  const inserted = await withTenantContext(db, tenantId, (tx) => tx.insert(nonWorkingDays).values(rows).onConflictDoNothing().returning({ id: nonWorkingDays.id }));
  return { imported: inserted.length };
}

/** An institution closure day, which applies whatever the division. */
export async function addClosureDay(db: Db, tenantId: string, input: { date: string; description: string }, actorId: string): Promise<NonWorkingDay> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.date)) throw new ValidationError('A closure day needs a date (YYYY-MM-DD)');
  const [row] = await withTenantContext(db, tenantId, (tx) => tx.insert(nonWorkingDays).values({
    tenantId: tenantId as Uuid, date: input.date, divisionCode: 'tenant', description: input.description, source: 'manual', createdBy: actorId,
  }).onConflictDoNothing().returning());
  if (!row) throw new ValidationError(`${input.date} is already a closure day`);
  return row;
}

export async function listNonWorkingDays(db: Db, tenantId: string, filter: { from?: string; to?: string; divisionCode?: string } = {}): Promise<NonWorkingDay[]> {
  return withTenantContext(db, tenantId, (tx) => tx.select().from(nonWorkingDays).where(and(
    eq(nonWorkingDays.tenantId, tenantId as Uuid),
    ...(filter.from ? [gte(nonWorkingDays.date, filter.from)] : []),
    ...(filter.to ? [lte(nonWorkingDays.date, filter.to)] : []),
    ...(filter.divisionCode ? [eq(nonWorkingDays.divisionCode, filter.divisionCode)] : []),
  )).orderBy(asc(nonWorkingDays.date)));
}
