/** SME-34 (BL-550): a records manager approves disposal plans; preparing and executing them stay with the DPO. */
import { PERMISSION_ROLES } from '@revelation-srs/domain';
import { describe, expect, it } from 'vitest';

describe('retention disposal permissions', () => {
  it('retention:approve is held by the DPO and the records manager only', () => {
    expect([...(PERMISSION_ROLES['retention:approve'] as string[])].sort()).toEqual(['dpo', 'records-manager']);
  });

  it('retention:enforce (prepare, execute, schedules) stays with the DPO; the records manager holds nothing else', () => {
    expect(PERMISSION_ROLES['retention:enforce']).toEqual(['dpo']);
    const held = Object.entries(PERMISSION_ROLES).filter(([, roles]) => (roles as string[]).includes('records-manager')).map(([p]) => p);
    expect(held).toEqual(['retention:approve']);
  });
});
