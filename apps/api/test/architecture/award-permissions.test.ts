/**
 * BP-06 pre-review G5 (BL-279): awards are conferred by an academic authority, never an IT role.
 * SME-23 (BL-545): both conferment permissions are the conferment authority's alone.
 */
import { PERMISSION_ROLES } from '@revelation-srs/domain';
import { describe, expect, it } from 'vitest';

describe('award conferment authority', () => {
  it('award:confer and award:confer:research are held by the conferment authority only', () => {
    expect([...(PERMISSION_ROLES['award:confer'] as string[])]).toEqual(['conferment-authority']);
    expect([...(PERMISSION_ROLES['award:confer:research'] as string[])]).toEqual(['conferment-authority']);
  });
});
