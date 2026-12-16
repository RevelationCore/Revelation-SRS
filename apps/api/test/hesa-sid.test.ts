import { buildSid, isLegacyHusid, isValidSid, sidCheckDigit, sidEntryYear } from '@revelation-srs/domain';
import { describe, expect, it } from 'vitest';

describe('HESA student identifier (BL-736)', () => {
  it('matches HESA\'s worked example: 2210007145456789 sums to 329, check digit 1', () => {
    expect(sidCheckDigit('2210007145456789')).toBe(1);
    expect(buildSid('22', '10007145', 456789)).toBe('22100071454567891');
  });

  it('gives a check digit of 0 when the sum ends in 0', () => {
    // 1*1 + 3*3 = 10, a multiple of 10.
    expect(sidCheckDigit('1300000000000000')).toBe(0);
  });

  it('validates the check digit and the length', () => {
    expect(isValidSid('22100071454567891')).toBe(true);
    expect(isValidSid('22100071454567892')).toBe(false);
    expect(isValidSid('2210007145456789')).toBe(false);
    expect(isLegacyHusid('1310007145123')).toBe(true);
  });

  it('pads the reference and refuses one that is too long', () => {
    expect(buildSid('26', '10007145', 7).slice(10, 16)).toBe('000007');
    expect(() => buildSid('26', '10007145', 1_000_000)).toThrow();
  });

  it('takes the year of entry from the academic year', () => {
    expect(sidEntryYear('2026-27')).toBe('26');
    expect(sidEntryYear('2026/27')).toBe('26');
  });
});
