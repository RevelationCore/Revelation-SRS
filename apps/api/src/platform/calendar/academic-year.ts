/**
 * The academic (reporting) year a date falls in, as 'YYYY-YY', with the year
 * starting on 1 August. One place for the rule, so the SLC exchange and its
 * notifications agree on which year's fee a change belongs to. Making the
 * start date an institution setting is BL-738.
 */
export function academicYearOf(isoDate: string): string {
  const year = Number(isoDate.slice(0, 4));
  const start = Number(isoDate.slice(5, 7)) >= 8 ? year : year - 1;
  return `${start}-${String((start + 1) % 100).padStart(2, '0')}`;
}

/** The first day of an academic year given as 'YYYY-YY' (1 August; BL-738 makes it a setting). */
export function academicYearStart(academicYear: string): string {
  return `${academicYear.slice(0, 4)}-08-01`;
}
