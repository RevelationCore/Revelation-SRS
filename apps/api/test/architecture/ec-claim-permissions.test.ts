/**
 * ADR-028 and BL-469 (BP-04 delegate review C6): who holds the wellbeing EC
 * claim permissions. Case officers run a claim, decision makers decide it, the
 * auditor reads it. A wellbeing adviser helps the student make a claim but
 * neither runs nor reads claims, and registry gets the decided outcome in core.
 */
import { PERMISSION_ROLES } from '@revelation-srs/domain';
import { describe, expect, it } from 'vitest';

const holders = (p: keyof typeof PERMISSION_ROLES) => [...(PERMISSION_ROLES[p] as string[])].sort();

describe('EC claim permissions', () => {
  it('matches the ADR-028 role matrix, as amended by BL-469', () => {
    expect(holders('ec-claim:read')).toEqual(['ec-case-officer', 'ec-decision-maker', 'wellbeing-auditor']);
    expect(holders('ec-claim:manage')).toEqual(['ec-case-officer']);
    expect(holders('ec-claim:determine')).toEqual(['ec-decision-maker']);
  });

  it('gives a wellbeing adviser and a registry administrator no EC claim permission', () => {
    const ecClaim = Object.entries(PERMISSION_ROLES).filter(([p]) => p.startsWith('ec-claim:'));
    for (const [permission, roles] of ecClaim) {
      expect(roles, permission).not.toContain('wellbeing-advisor');
      expect(roles, permission).not.toContain('registry-administrator');
    }
  });
});
