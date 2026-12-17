/**
 * ADR-041 (BL-581): the Deadlines queue is for staff. Every staff role may
 * open it, since the query scopes it to the caller's roles; students,
 * applicants, examiners outside the institution and service identities may
 * not. Every deadline in the tenant is for administrators and the DPO.
 */
import { PERMISSION_ROLES, ROLES } from '@revelation-srs/domain';
import { describe, expect, it } from 'vitest';

/** Not staff of the institution, or not a person; or narrow roles that hold only their own permissions (ADR-033). */
const NOT_IN_QUEUE = [
  'student', 'applicant', 'pgr-examiner', 'external-examiner',
  'integration-service', 'wellbeing-service', 'vle-connector-service',
  'adjustment-approver', 'adjustment-proposer',
  // SME-34 (BL-550): approves disposal plans and holds nothing else.
  'records-manager',
  // BL-294: signs regulatory returns off and reads them, nothing else.
  'accountable-officer',
  // SME-75: suitability assessments on applications, nothing else.
  'admissions-suitability-officer',
  // SME-16 (BL-467): approves academic rule changes and reads rules, nothing else.
  'rules-approver',
];

describe('case deadline permissions (ADR-041)', () => {
  it('case-deadline:read is every staff role, and no one else', () => {
    const holders = [...(PERMISSION_ROLES['case-deadline:read'] as string[])].sort();
    expect(holders).toEqual(ROLES.filter((r) => !NOT_IN_QUEUE.includes(r)).sort());
  });

  it('case-deadline:read:all is the tenant and registry administrators and the DPO', () => {
    expect([...(PERMISSION_ROLES['case-deadline:read:all'] as string[])].sort()).toEqual(['dpo', 'registry-administrator', 'tenant-administrator']);
  });
});
