/**
 * SME-75 (BL-200): the application assessment types anyone who reads an
 * application may see in full. Every other type, including any an
 * institution adds, is restricted: conviction, safeguarding and
 * fitness-to-practise (suitability) detail needs application:suitability.
 * An allow-list, so an unknown type fails closed.
 */
export const UNRESTRICTED_ASSESSMENT_TYPES: readonly string[] = ['academic', 'contextual', 'interview', 'portfolio'];

export function isRestrictedAssessmentType(code: string): boolean {
  return !UNRESTRICTED_ASSESSMENT_TYPES.includes(code);
}

/** The outcomes a safeguarding (suitability) assessment may have, so a 'meets' cannot slip past the offer block. */
export const SAFEGUARDING_OUTCOMES: readonly string[] = ['clear', 'concern'];
