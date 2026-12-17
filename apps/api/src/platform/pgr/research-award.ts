import { DomainError, ValidationError } from '@revelation-srs/domain';

import type { ValueSetService } from '../value-sets/service.js';

/**
 * SME-69 (BL-684): which qualification a research completion confers. It is
 * the programme's configured research award, from the award-qualification-code
 * value set, never free text from the person conferring.
 */
export const AWARD_QUALIFICATION_SET = 'award-qualification-code';

export type ResearchAwardRefusal =
  | 'research-award-no-programme'
  | 'research-award-not-configured'
  | 'research-award-invalid-qualification'
  | 'research-award-level-mismatch'
  | 'research-award-qualification-mismatch'
  | 'research-award-outcome-not-completable';

/** A refused conferral, its reason code the problem type (422). */
export class ResearchAwardRefusedError extends DomainError {
  constructor(public readonly reason: ResearchAwardRefusal, message: string) {
    super(message, reason, 422);
    this.name = 'ResearchAwardRefusedError';
  }
}

interface ResearchMember { code: string; fheqLevel: number | null }

/** The member, if it is selectable for the tenant (active, not hidden) and of route research. */
export async function researchAwardMember(valueSets: ValueSetService, tenantId: string, code: string): Promise<ResearchMember | null> {
  const set = await valueSets.getValueSet(AWARD_QUALIFICATION_SET, tenantId);
  const member = set?.members.find((m) => m.code === code);
  if (!member || member.sourceMetadata?.['route'] !== 'research') return null;
  const level = member.sourceMetadata['fheqLevel'];
  return { code, fheqLevel: typeof level === 'number' ? level : null };
}

/** Saving a programme's research award: a selectable research member at the programme's FHEQ level (SME-69 rule 2). */
export async function assertProgrammeResearchAward(
  valueSets: ValueSetService, tenantId: string, code: string | null | undefined, fheqLevel: number | null | undefined,
): Promise<void> {
  if (code === undefined || code === null) return;
  const member = await researchAwardMember(valueSets, tenantId, code);
  if (!member) {
    throw new ValidationError(`'${code}' is not a research award this institution offers`, [{ field: 'researchAwardQualificationCode', message: 'Not a selectable research award' }]);
  }
  if (member.fheqLevel === null || fheqLevel === null || fheqLevel === undefined || member.fheqLevel !== fheqLevel) {
    throw new ValidationError(`'${code}' is an FHEQ level ${member.fheqLevel ?? 'unknown'} award, and the programme is at level ${fheqLevel ?? 'unknown'}`, [
      { field: 'researchAwardQualificationCode', message: 'Must be at the programme’s FHEQ level' },
    ]);
  }
}

/** Conferral (SME-69 rule 3): the qualification the programme version leads to, checked again now. */
export async function resolveResearchAward(
  valueSets: ValueSetService,
  tenantId: string,
  programme: { researchAwardQualificationCode: string | null; fheqLevel: number | null } | null,
  supplied: string | undefined,
): Promise<string> {
  if (!programme) throw new ResearchAwardRefusedError('research-award-no-programme', 'The enrolment has no programme, so there is no research award to confer');
  const code = programme.researchAwardQualificationCode;
  if (!code) throw new ResearchAwardRefusedError('research-award-not-configured', 'The programme names no research award: set it on the programme first');
  const member = await researchAwardMember(valueSets, tenantId, code);
  if (!member) throw new ResearchAwardRefusedError('research-award-invalid-qualification', `The programme's research award '${code}' is not a selectable research award`);
  if (member.fheqLevel === null || programme.fheqLevel === null || member.fheqLevel !== programme.fheqLevel) {
    throw new ResearchAwardRefusedError('research-award-level-mismatch', `The programme's research award '${code}' is not at the programme's FHEQ level`);
  }
  if (supplied !== undefined && supplied !== code) {
    throw new ResearchAwardRefusedError('research-award-qualification-mismatch', `The programme confers '${code}', not '${supplied}'`);
  }
  return code;
}
