import { api } from './client.js';

/** Applications and offers (BPR-D01, BPR-D02; BP-01-001 to BP-01-004). */

export type ApplicationStatus = 'received' | 'incomplete' | 'under-assessment' | 'recommended' | 'rejected' | 'offered' | 'withdrawn';
export type RoutingReason = 'incomplete' | 'duplicate' | 'restricted' | 'identity';

export interface Application {
  id: string;
  channelCode: string;
  sourceReference: string;
  cycle: string;
  personId: string | null;
  identityMatchCode: 'matched' | 'created' | 'needs-review';
  programmeId: string | null;
  intakeCode: string | null;
  modeOfStudyCode: string | null;
  latestPayloadId: string;
  ucasApplicationId: string | null;
  statusCode: ApplicationStatus;
  routingReasonCode: RoutingReason | null;
  recommendationCode: 'offer' | 'reject' | null;
  recommendationReason: string | null;
  recommendedBy: string | null;
  recommendedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ApplicationAssessment {
  id: string;
  assessmentTypeCode: string;
  outcomeCode: string;
  evidenceRef: string | null;
  evidenceVersion: string | null;
  note: string | null;
  /** Null when the assessment is restricted and the reader lacks application:suitability (SME-75). */
  assessedBy: string | null;
  assessedAt: string;
  /** Safeguarding and suitability assessments are restricted (SME-75). */
  restricted: boolean;
}

export interface ConditionEvidence {
  id: string;
  provenanceCode: string;
  evidenceRef: string;
  reportedValue: string | null;
  verified: boolean;
  /** BL-191: who verified it (a separate action, or the trusted feed that sent it). */
  verifiedBy?: string | null;
  verifiedAt?: string | null;
  receivedBy: string;
  receivedAt: string;
  /** What the UCAS results matcher suggested (D-15); a person still decides. */
  matchOutcomeCode?: 'meets' | 'below' | 'needs-review' | null;
  embargoedUntil?: string | null;
}

export interface OfferCondition {
  id: string;
  conditionTypeCode: string;
  description: string;
  requiredValue: string | null;
  statusCode: 'pending' | 'met' | 'waived' | 'unmet';
  decidedBy: string | null;
  decidedAt: string | null;
  decisionNote: string | null;
  evidence: ConditionEvidence[];
}

export interface OfferConfirmation {
  decisionCode: 'confirmed' | 'confirmed-alternative' | 'unsuccessful';
  alternativeProgrammeId: string | null;
  reason: string | null;
  handoffWorkflowInstanceId: string | null;
  decidedBy: string;
  decidedAt: string;
}

export interface Offer {
  id: string;
  version: number;
  previousOfferId: string | null;
  programmeId: string;
  intakeCode: string;
  modeOfStudyCode: string;
  offerTypeCode: 'conditional' | 'unconditional';
  statusCode: string;
  expiresOn: string | null;
  decidedBy: string;
  decidedAt: string;
  changeReason: string | null;
  responseCode: 'accept' | 'decline' | null;
  responseSourceAt: string | null;
  /** BL-195: the terms version and letter of this version, and what the applicant accepted. */
  termsVersion?: string | null;
  offerLetterRef?: string | null;
  acceptedTermsVersion?: string | null;
  acceptedOfferLetterRef?: string | null;
  /** BL-193: an accepted offer's withdrawal is proposed by one person and approved by another. */
  withdrawalReasonCode?: string | null;
  withdrawalNote?: string | null;
  withdrawalProposedBy?: string | null;
  withdrawnBy?: string | null;
  conditions: OfferCondition[];
  confirmation: OfferConfirmation | null;
}

export interface ApplicationDetail extends Application {
  assessments: ApplicationAssessment[];
  offers: Offer[];
}

export interface ConditionInput { conditionTypeCode: string; description: string; requiredValue?: string }
/** BL-195 (CMA182): an offer records the terms version and the offer letter sent. */
export interface OfferTermsInput { offerTypeCode: 'conditional' | 'unconditional'; expiresOn?: string; conditions?: ConditionInput[]; termsVersion: string; offerLetterRef: string }

export const listApplicationWorklist = () => api.get<Application[]>('/api/v1/applications');
export const getApplication = (id: string) => api.get<ApplicationDetail>(`/api/v1/applications/${id}`);

export const confirmIdentity = (id: string, personId: string) =>
  api.post<ApplicationDetail>(`/api/v1/applications/${id}/identity`, { personId });
export const routeApplication = (id: string, reasonCode: 'incomplete' | 'duplicate' | 'restricted' | null) =>
  api.post<ApplicationDetail>(`/api/v1/applications/${id}/routing`, { reasonCode });
export const recordAssessment = (id: string, body: { assessmentTypeCode: string; outcomeCode: string; evidenceRef?: string; evidenceVersion?: string; note?: string }) =>
  api.post<ApplicationDetail>(`/api/v1/applications/${id}/assessments`, body);
export const recommendApplication = (id: string, body: { recommendationCode: 'offer' | 'reject'; reason: string }) =>
  api.post<ApplicationDetail>(`/api/v1/applications/${id}/recommendation`, body);
export const decideApplication = (id: string, body: { decisionCode: 'offer' | 'reject'; reason?: string; offer?: OfferTermsInput }) =>
  api.post<ApplicationDetail>(`/api/v1/applications/${id}/decision`, body);

export const recordOfferResponse = (offerId: string, body: { responseCode: 'accept' | 'decline'; sourceTimestamp: string }) =>
  api.post(`/api/v1/admissions-offers/${offerId}/response`, body);
export const changeOffer = (offerId: string, body: { reason: string; offerTypeCode?: 'conditional' | 'unconditional'; expiresOn?: string; conditions?: ConditionInput[]; offerLetterRef: string; termsVersion?: string }) =>
  api.post(`/api/v1/admissions-offers/${offerId}/change`, body);
/** BL-193: a made offer is withdrawn at once; an accepted offer's withdrawal is only proposed. */
export const withdrawOffer = (offerId: string, body: { reasonCode: string; note: string }) =>
  api.post(`/api/v1/admissions-offers/${offerId}/withdrawal`, body);
export const approveOfferWithdrawal = (offerId: string) =>
  api.post(`/api/v1/admissions-offers/${offerId}/withdrawal/approval`, {});
export const confirmOffer = (offerId: string, body: { decisionCode: 'confirmed' | 'confirmed-alternative' | 'unsuccessful'; alternativeProgrammeId?: string; reason?: string }) =>
  api.post(`/api/v1/admissions-offers/${offerId}/confirmation`, body);

export const recordConditionEvidence = (conditionId: string, body: { provenanceCode: string; evidenceRef: string; reportedValue?: string }) =>
  api.post(`/api/v1/offer-conditions/${conditionId}/evidence`, body);
/** BL-191: verifying evidence is its own action; whoever verifies cannot also decide the condition met. */
export const verifyConditionEvidence = (evidenceId: string) =>
  api.post(`/api/v1/condition-evidence/${evidenceId}/verification`, {});
export const decideCondition = (conditionId: string, body: { statusCode: 'met' | 'waived' | 'unmet'; note?: string }) =>
  api.post(`/api/v1/offer-conditions/${conditionId}/decision`, body);

export interface ProgrammeSummary { programmeId: string; code: string; title: string }
export const listProgrammes = () => api.get<ProgrammeSummary[]>('/api/v1/programmes');

/** Applicant conversion (BP-01-007, BP-02-001; D-10). */
export interface EnrolmentConversion {
  applicationId: string; personId: string | null; offerId: string | null; enrolmentId: string | null; enrolmentExists: boolean;
  programmeId: string | null; programmeSource: 'offer' | 'alternative' | null; modeOfStudyCode: string | null; intakeCode: string | null;
  academicYearOfEntry: string | null; startDate: string | null; feeStatusBasisCode: string | null;
  handoffTaskId: string | null; handoffTaskStatus: string | null;
  blockers: Array<{ code: string; message: string }>;
}
export const getEnrolmentConversion = (applicationId: string) => api.get<EnrolmentConversion>(`/api/v1/applications/${applicationId}/enrolment-conversion`);
export const convertToEnrolment = (applicationId: string, startDate?: string) =>
  api.post<EnrolmentConversion>(`/api/v1/applications/${applicationId}/enrolment-conversion`, startDate ? { startDate } : {});

/** Clearing (BP-01-006; D-13). */
export interface ClearingStatus { open: boolean; opensAt: string | null; closesAt: string | null; programmeIds: string[]; verbalOfferHours: number }
export interface ClearingDeclarations { safeguardingConcern: boolean; convictionDeclared: boolean; fitnessToPractiseRequired: boolean; studentVisaRequired: boolean }
export interface ClearingCall {
  callReference: string; reason: string; cycle: string; ucasPersonalId?: string;
  applicant: { legalFirstName: string; legalFamilyName: string; dateOfBirth?: string; emailPersonal?: string };
  programmeId: string; intakeCode: string; modeOfStudyCode: string; declarations: ClearingDeclarations;
  offer: { offerTypeCode: 'clearing-verbal' | 'unconditional'; termsVersion: string };
}
export interface ClearingReview {
  caseId: string; statusCode: string; applicationId: string; sourceReference: string; offerId: string; offerTypeCode: string; expiresOn: string | null;
  programmeId: string; decidedBy: string; decidedAt: string; reviewDueBy: string;
  review: { outcomeCode: string; reviewedBy: string; reviewedAt: string; note: string | null } | null;
}
export const getClearingStatus = () => api.get<ClearingStatus>('/api/v1/clearing/status');
export const takeClearingCall = (body: ClearingCall) => api.post<{ application: { id: string }; reviewCaseId: string }>('/api/v1/clearing/calls', body);
export const listClearingReviews = (pending = true) => api.get<ClearingReview[]>(`/api/v1/clearing/reviews${pending ? '?pending=true' : ''}`);
export const reviewClearingDecision = (caseId: string, body: { outcomeCode: 'upheld' | 'correction-needed'; note?: string }) =>
  api.post<ClearingReview>(`/api/v1/clearing/reviews/${caseId}`, body);

/** Confirms as met every pending condition whose UCAS evidence all meets (D-15). */
export const confirmSuggestedMet = (offerId: string) =>
  api.post<{ confirmed: string[] }>(`/api/v1/admissions-offers/${offerId}/conditions/suggested-met-confirmation`);
