import type { OmbudsmanSchemeCode } from '@revelation-srs/db';

import type { CalendarDivision } from '../calendar/working-days.js';

/**
 * BL-699 (SME-72): the independent scheme a student may complain to once the
 * institution's own procedures are finished. It follows the institution's
 * nation, so it is a product fact, not a setting. contentVersion names the
 * rules the wording reflects and is recorded on every notice.
 */
export interface OmbudsmanScheme {
  code:           OmbudsmanSchemeCode;
  name:           string;
  url:            string;
  /** How long after the Completion of Procedures letter a complaint may be made. */
  timeLimit:      string;
  contentVersion: string;
  /** Only the OIA is in Beta scope; the others are preview wording until their nation's pack is reviewed. */
  preview:        boolean;
}

export const OMBUDSMAN_SCHEMES: Readonly<Record<OmbudsmanSchemeCode, OmbudsmanScheme>> = {
  oia:   { code: 'oia',   name: 'the Office of the Independent Adjudicator for Higher Education (OIA)', url: 'https://www.oiahe.org.uk', timeLimit: '12 months', contentVersion: 'OIA Rules 2026-12', preview: false },
  spso:  { code: 'spso',  name: 'the Scottish Public Services Ombudsman (SPSO)', url: 'https://www.spso.org.uk', timeLimit: '12 months', contentVersion: 'SPSO 2026-12 (preview)', preview: true },
  nipso: { code: 'nipso', name: 'the Northern Ireland Public Services Ombudsman (NIPSO)', url: 'https://www.nipso.org.uk', timeLimit: '6 months', contentVersion: 'NIPSO 2026-12 (preview, to be confirmed)', preview: true },
};

/**
 * Until the jurisdiction packs exist, the scheme comes from the bank-holiday
 * division, which separates the three exactly: England and Wales share the
 * OIA. Nothing else reads the division for this; the packs replace this one
 * function.
 */
export function resolveOmbudsman(division: CalendarDivision): { scheme: OmbudsmanScheme; source: string } {
  const code: OmbudsmanSchemeCode = division === 'scotland' ? 'spso' : division === 'northern-ireland' ? 'nipso' : 'oia';
  return { scheme: OMBUDSMAN_SCHEMES[code], source: `calendar.division=${division}` };
}

/** The notice's last step: never presented as the next one. */
export function ombudsmanSentence(scheme: OmbudsmanScheme): string {
  return `If you are still unhappy when the procedure is finished, we will send you a Completion of Procedures letter. You can then complain to ${scheme.name} within ${scheme.timeLimit} of that letter (${scheme.url}).`;
}
