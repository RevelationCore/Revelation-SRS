/**
 * Working days for the module's own periods (BL-241): Monday to Friday.
 * The module holds no institution calendar, so bank holidays and closure
 * days are not skipped: a period spanning one ends that many days earlier
 * than the institution's own count (backlog BL-751).
 */
export function addWorkingDays(fromIsoDate: string, days: number): string {
  const d = new Date(`${fromIsoDate}T00:00:00Z`);
  let left = days;
  while (left > 0) {
    d.setUTCDate(d.getUTCDate() + 1);
    const dow = d.getUTCDay();
    if (dow !== 0 && dow !== 6) left -= 1;
  }
  return d.toISOString().slice(0, 10);
}
