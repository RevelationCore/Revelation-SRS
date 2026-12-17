import { wellbeingApi } from './wellbeingModule.js';

export type AdjustmentCaseStatus =
  | 'referral_received' | 'assessment_pending' | 'under_assessment' | 'determination_made'
  | 'approved' | 'rejected' | 'under_review' | 'review_complete' | 'closed';

export interface AdjustmentCaseEvidence {
  id: string;
  documentId: string;
  evidenceTypeCode: string;
  uploadedBy: string;
  uploadedAt: string;
  /** The malware check (ADR-030): only 'clean' evidence can be downloaded. */
  documentStatusCode: 'pending-scan' | 'clean' | 'infected' | null;
}

export interface AdjustmentCase {
  id: string;
  personId: string;
  adjustmentTypeCode: string;
  statusCode: AdjustmentCaseStatus;
  recommendedAdjustment: string | null;
  rationale: string | null;
  validFrom: string;
}

/** BL-241: the adjustment offered once approved, and the student's answer. */
export interface AdjustmentOffer {
  offerId: string;
  adjustmentTypeCode: string;
  /** Changes how the student is assessed: nothing is put in place until they accept. */
  assessmentAffecting: boolean;
  offeredAt: string;
  /** Otherwise: the last day to decline before it is taken as accepted. */
  respondBy: string | null;
  responseCode: 'accepted' | 'declined' | 'deemed-accepted' | 'superseded' | null;
  shareAgreed: boolean | null;
  respondedAt: string | null;
}

export interface AdjustmentCaseDetail extends AdjustmentCase {
  evidence: AdjustmentCaseEvidence[];
  offer: AdjustmentOffer | null;
}

export function respondToOffer(caseId: string, body: { response: 'accept' | 'decline'; shareAgreed?: boolean }): Promise<{ status: string }> {
  return wellbeingApi.post(`/api/v1/adjustment-cases/${caseId}/offer-response`, body);
}

export function requestReview(caseId: string, reason: string): Promise<void> {
  return wellbeingApi.post(`/api/v1/adjustment-cases/${caseId}/request-review`, { reason });
}

export function listMyAdjustmentCases(personId: string): Promise<{ items: AdjustmentCase[]; total: number }> {
  return wellbeingApi.get(`/api/v1/adjustment-cases?personId=${personId}`);
}

export function getMyAdjustmentCase(caseId: string): Promise<AdjustmentCaseDetail> {
  return wellbeingApi.get(`/api/v1/adjustment-cases/${caseId}`);
}

export function requestAdjustment(input: {
  personId: string;
  adjustmentTypeCode: string;
  rationale?: string;
}): Promise<{ id: string }> {
  return wellbeingApi.post('/api/v1/adjustment-cases', input);
}

export function deleteMyEvidence(caseId: string, evidenceId: string): Promise<void> {
  return wellbeingApi.delete(`/api/v1/adjustment-cases/${caseId}/evidence/${evidenceId}`);
}
