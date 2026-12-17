/**
 * The HESA student identifier (SID) of the Data Futures model (BL-736,
 * ADR-044 Decision 6). The provider allocates it; it is 17 digits:
 *
 *   positions 1-2   the last two digits of the year the student entered the provider
 *   positions 3-10  the provider's UKPRN
 *   positions 11-16 a reference the provider allocates, unique within that year
 *   position 17     a check digit
 *
 * The check digit weights the first 16 digits 1, 3, 7, 9 repeating, adds the
 * products, and is 10 less the last digit of the sum (0 when that digit is 0).
 * HESA's worked example: 2210007145456789 sums to 329, so its check digit is 1.
 * A continuing student's 13-digit HUSID from the legacy Student return is
 * submitted as their SID, so it is accepted as one.
 */
const WEIGHTS = [1, 3, 7, 9] as const;

export function sidCheckDigit(first16: string): number {
  if (!/^\d{16}$/.test(first16)) throw new Error('A SID check digit is computed from 16 digits');
  let sum = 0;
  for (let i = 0; i < 16; i += 1) sum += Number(first16[i]) * WEIGHTS[i % 4]!;
  return (10 - (sum % 10)) % 10;
}

/** Builds a SID from the year of entry (two digits), the UKPRN and the provider's reference. */
export function buildSid(entryYear: string, ukprn: string, reference: number): string {
  if (!/^\d{2}$/.test(entryYear)) throw new Error('The year of entry is two digits');
  if (!/^\d{8}$/.test(ukprn)) throw new Error('A UKPRN is eight digits');
  if (!Number.isInteger(reference) || reference < 0 || reference > 999_999) throw new Error('The reference is six digits');
  const first16 = `${entryYear}${ukprn}${String(reference).padStart(6, '0')}`;
  return `${first16}${sidCheckDigit(first16)}`;
}

/** Whether a value is a well-formed 17-digit SID with a correct check digit. */
export function isValidSid(value: string): boolean {
  return /^\d{17}$/.test(value) && sidCheckDigit(value.slice(0, 16)) === Number(value[16]);
}

/** A legacy 13-digit HUSID, which a continuing student keeps as their SID. */
export function isLegacyHusid(value: string): boolean {
  return /^\d{13}$/.test(value);
}

/** The two-digit year of entry from an academic year such as 2026-27 or 2026/27. */
export function sidEntryYear(academicYearOfEntry: string): string {
  const m = /^(\d{4})/.exec(academicYearOfEntry);
  if (!m) throw new Error(`Not an academic year: ${academicYearOfEntry}`);
  return m[1]!.slice(2);
}
