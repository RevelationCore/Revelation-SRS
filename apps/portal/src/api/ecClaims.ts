import { wellbeingApi } from './wellbeingModule.js';

/**
 * A student's own exceptional-circumstances claims, held in the EC case
 * system (the wellbeing module), not in core SRS (BL-253, ADR-028). Core SRS
 * holds only the decided outcome, which the page reads from core as before.
 */
export interface OwnEcClaim {
  id: string;
  enrolmentId: string;
  assessmentPeriodRef: string;
  affectedModuleCodes: string[];
  statusCode: string;
  submittedAt: string;
  evidenceDeadline: string | null;
  /** The student's own account, if they submitted the claim themselves. */
  circumstancesNarrative: string | null;
}

export function getOwnEcClaims(): Promise<{ items: OwnEcClaim[] }> {
  return wellbeingApi.get('/api/v1/ec-claims/own');
}

export function submitOwnEcClaim(body: {
  enrolmentId: string;
  assessmentPeriodRef: string;
  affectedModuleCodes: string[];
  circumstancesNarrative: string;
}): Promise<{ id: string }> {
  return wellbeingApi.post('/api/v1/ec-claims/own', body);
}
