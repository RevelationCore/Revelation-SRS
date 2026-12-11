/**
 * BL-220 (BP-02 delegate review F9, R8): each status-case assessor code is
 * bound to a role, and every bound role may record status-case advice.
 */
import { canRecordStatusCaseAdvice, hasPermission, STATUS_CASE_ASSESSOR_ROLES } from '@revelation-srs/domain';
import { describe, expect, it } from 'vitest';

describe('status-case assessor roles', () => {
  it('binds compliance, finance and the academic codes to their roles', () => {
    expect(STATUS_CASE_ASSESSOR_ROLES).toEqual({
      academic: ['programme-approver'],
      'destination-academic': ['programme-approver'],
      finance: ['finance-administrator'],
      compliance: ['regulatory-officer'],
    });
  });

  it('gives every bound role status-case:assess', () => {
    for (const roles of Object.values(STATUS_CASE_ASSESSOR_ROLES)) {
      for (const role of roles) expect(hasPermission([role], 'status-case:assess'), role).toBe(true);
    }
  });

  it('refuses a registry administrator the bound codes, and leaves a tenant\'s own code open', () => {
    for (const code of Object.keys(STATUS_CASE_ASSESSOR_ROLES)) {
      expect(canRecordStatusCaseAdvice(['registry-administrator'], code), code).toBe(false);
    }
    expect(canRecordStatusCaseAdvice(['registry-administrator'], 'tenant-own-code')).toBe(true);
  });
});
