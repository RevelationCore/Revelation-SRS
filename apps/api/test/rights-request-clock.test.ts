/** BL-288: the statutory response date (UK GDPR Art. 12(3); ICO guidance). */
import { describe, expect, it } from 'vitest';

import { statutoryResponseDate } from '../src/platform/privacy/rights-request-service.js';

const day = (iso: string) => new Date(`${iso}T10:00:00Z`);
const iso = (d: Date) => d.toISOString().slice(0, 10);

describe('statutoryResponseDate (BL-288)', () => {
  it('is the same date the next month', () => {
    expect(iso(statutoryResponseDate(day('2027-01-03'), 0, 0))).toBe('2027-02-03');
  });
  it('is the month\'s last day when it has no such date', () => {
    expect(iso(statutoryResponseDate(day('2027-01-31'), 0, 0))).toBe('2027-02-28');
    expect(iso(statutoryResponseDate(day('2028-01-31'), 0, 0))).toBe('2028-02-29');
  });
  it('adds an extension of two further months, and the days the clock was stopped', () => {
    expect(iso(statutoryResponseDate(day('2027-01-03'), 2, 0))).toBe('2027-04-03');
    expect(iso(statutoryResponseDate(day('2027-01-03'), 0, 10))).toBe('2027-02-13');
    expect(iso(statutoryResponseDate(day('2027-11-30'), 2, 0))).toBe('2028-02-29');
  });
});
