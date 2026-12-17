import { describe, expect, it } from 'vitest';

import { classVerdict, longestPeriod, monthsBefore, resolvePeriods } from '../src/platform/privacy/record-classes.js';

/** BL-464: the disposal sweep's period comes from the institution's schedules. */
describe('retention periods (BL-464)', () => {
  it('no schedule gives no period', () => {
    expect(longestPeriod([])).toBeNull();
  });

  it('the longest schedule wins, and permanent beats any number', () => {
    expect(longestPeriod(['72', '120', ' 84 '])).toBe(120);
    expect(longestPeriod(['72', 'permanent'])).toBe('permanent');
  });

  it('a period that is not whole months is read as permanent, so it never disposes', () => {
    expect(longestPeriod(['72', '6 years'])).toBe('permanent');
    expect(longestPeriod(['-1'])).toBe('permanent');
    expect(longestPeriod(['7.5'])).toBe('permanent');
  });

  it('counts calendar months back, clamped to the end of a shorter month', () => {
    expect(monthsBefore('2026-12-04', 72)).toBe('2020-12-04');
    expect(monthsBefore('2026-03-31', 1)).toBe('2026-02-28');
    expect(monthsBefore('2028-03-31', 1)).toBe('2028-02-29');
    expect(monthsBefore('2026-01-15', 13)).toBe('2024-12-15');
    expect(monthsBefore('2026-05-10', 0)).toBe('2026-05-10');
  });
});

describe('record classes (BL-478)', () => {
  it('each class takes its schedule with the matching trigger, else its product default, else none', () => {
    const periods = resolvePeriods([
      { entityType: 'student-record', trigger: 'end-of-study', period: '72' },
      { entityType: 'finance-record', trigger: 'award-conferred', period: '12' }, // wrong trigger: ignored
    ]);
    const of = (c: string) => periods.find((p) => p.recordClass === c);
    expect(of('student-record')).toMatchObject({ period: 72, source: 'schedule' });
    expect(of('finance-record')).toMatchObject({ period: null, source: 'none' });
    expect(of('rights-request')).toMatchObject({ period: 72, source: 'product-default', trigger: 'request-closed' });
  });

  it('a class is due only once its period has passed since its trigger', () => {
    const p = { recordClass: 'finance-record', trigger: 'end-of-study' as const, period: 84, source: 'schedule' as const };
    expect(classVerdict(p, '2019-12-04', '2026-12-05')).toEqual({ due: true });
    expect(classVerdict(p, '2020-01-01', '2026-12-05')).toEqual({ due: false, reason: 'not-due:finance-record' });
    expect(classVerdict({ ...p, period: null }, '2000-01-01', '2026-12-05')).toEqual({ due: false, reason: 'no-schedule:finance-record' });
    expect(classVerdict({ ...p, period: 'permanent' }, '2000-01-01', '2026-12-05')).toEqual({ due: false, reason: 'kept-permanently:finance-record' });
  });
});
