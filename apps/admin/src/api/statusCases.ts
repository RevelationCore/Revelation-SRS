import { api } from './client.js';

/** Governed changes to a student's study status (BPR-D04; BP-02-006 to 009, 012). */

export type StatusCaseType = 'interruption' | 'suspension' | 'return' | 'withdrawal' | 'transfer' | 'leaver-closure' | 'reinstatement';

export interface StatusCaseCondition {
  conditionId: string;
  statusCaseId: string;
  conditionTypeCode: string;
  description: string;
  dueDate: string | null;
  statusCode: 'open' | 'met' | 'waived';
  evidenceRef: string | null;
  resolvedBy: string | null;
  resolvedAt: string | null;
  resolutionNote: string | null;
  /** BL-230: the role that owns the item, and whether it was generated from the record. */
  ownerRoleCode: string | null;
  sourceCode: 'manual' | 'generated';
}

export interface StatusCaseSubject { personId: string; studentNumber: string; studentName: string; programmeCode: string | null; programmeTitle: string | null }

export interface StatusCase {
  statusCaseId: string;
  enrolmentId: string;
  personId: string;
  caseTypeCode: StatusCaseType;
  initiatedByCode: 'student' | 'institution';
  reasonCategoryCode: string | null;
  requestedEffectiveDate: string;
  expectedReturnDate: string | null;
  destinationProgrammeId: string | null;
  destinationModeOfStudyCode: string | null;
  destinationStudyIntensityPercent: number | null;
  transferKinds: string[];
  /** Advice for the decider, such as the SLC 25% intensity floor (Phase 4 D-31). */
  warnings: string[];
  /** Credit this transfer maps to the destination (D-32). */
  creditMappings: Array<{ recognisedCreditId: string; moduleId: string | null; creditValue: number; statusCode: string; sourceDescription: string }>;
  relatedCaseId: string | null;
  institutionalOutcomeRef: string | null;
  statusCode: 'requested' | 'approved' | 'rejected' | 'withdrawn' | 'rescinded';
  decidedBy: string | null;
  decidedAt: string | null;
  decisionReason: string | null;
  /** SME-72: the reason the student sees in their decision notice. */
  studentReason: string | null;
  approvedEffectiveDate: string | null;
  approvedReturnDate: string | null;
  /** BL-215: the last date of attendance given when the case was opened, and the one an approval recorded. */
  requestedLastAttendanceDate?: string | null;
  approvedLastAttendanceDate?: string | null;
  /** BL-218: the expected end date an approved return or transfer set. */
  approvedExpectedEndDate?: string | null;
  /** Set when an approved change was rescinded before it took effect (ADR-037). */
  rescindedAt: string | null;
  rescindedBy: string | null;
  rescindReason: string | null;
  /** BL-216: an approval dated beyond the retrospective limit, held for a second decider. */
  retrospectiveReasonCode: string | null;
  retrospectiveProposedBy: string | null;
  retrospectiveProposedAt: string | null;
  retrospectiveProposal: RetrospectiveProposal | null;
  retrospectiveConfirmedBy: string | null;
  retrospectiveConfirmedAt: string | null;
  /** Roles that may confirm a held back-dated approval here (statusCase.retrospectiveConfirmerRoles). */
  retrospectiveConfirmerRoles: string[];
  /** SME-80: the default UKVI awareness date if decided today, and the date the case was opened; null when no UKVI report could apply. */
  ukviAwareness: { defaultDate: string; openedOn: string } | null;
  createdBy: string;
  /** BL-230: opened by the system when the enrolment was withdrawn or graduated. */
  openedAutomatically: boolean;
  createdAt: string;
  assessments: Array<{ assessmentId: string; assessorRoleCode: string; outcomeCode: string; note: string | null; assessedBy: string; assessedAt: string }>;
  conditions: StatusCaseCondition[];
  outstandingReturnConditions: StatusCaseCondition[];
  subject?: StatusCaseSubject;
}

export interface OpenStatusCaseInput {
  caseTypeCode: StatusCaseType;
  initiatedByCode?: 'student' | 'institution';
  reasonCategoryCode?: string;
  requestedEffectiveDate: string;
  expectedReturnDate?: string;
  destinationProgrammeId?: string;
  destinationModeOfStudyCode?: string;
  destinationStudyIntensityPercent?: number;
  relatedCaseId?: string;
  institutionalOutcomeRef?: string;
}

export const listOpenStatusCases = () => api.get<StatusCase[]>('/api/v1/status-cases');
export const getStatusCase = (id: string) => api.get<StatusCase>(`/api/v1/status-cases/${id}`);
export const listEnrolmentStatusCases = (enrolmentId: string) => api.get<StatusCase[]>(`/api/v1/enrolments/${enrolmentId}/status-cases`);
export const openStatusCase = (enrolmentId: string, body: OpenStatusCaseInput) => api.post<StatusCase>(`/api/v1/enrolments/${enrolmentId}/status-cases`, body);
export const assessStatusCase = (id: string, body: { assessorRoleCode: string; outcomeCode: string; note?: string }) =>
  api.post<StatusCase>(`/api/v1/status-cases/${id}/assessments`, body);
export const addStatusCaseCondition = (id: string, body: { conditionTypeCode: string; description: string; dueDate?: string; ownerRoleCode?: string }) =>
  api.post<StatusCase>(`/api/v1/status-cases/${id}/conditions`, body);
/** BL-230: generate a leaver closure's items again, adding what has appeared since it opened. */
export const regenerateClosureItems = (id: string) => api.post<StatusCase>(`/api/v1/status-cases/${id}/closure-items`, {});

/** BL-230: a withdrawn or graduated enrolment whose leaver closure is not approved. */
export interface UnclosedLeaver {
  enrolmentId: string; personId: string; statusCode: 'withdrawn' | 'graduated'; endedOn: string | null;
  daysSinceEnd: number | null; closureCaseId: string | null; openItems: number;
  studentNumber: string | null; studentName: string | null;
}
export const listUnclosedLeavers = () => api.get<UnclosedLeaver[]>('/api/v1/leaver-closures/unclosed');
export const resolveStatusCaseCondition = (conditionId: string, body: { statusCode: 'met' | 'waived'; note?: string; evidenceRef?: string }) =>
  api.post(`/api/v1/status-case-conditions/${conditionId}/resolution`, body);
export interface RetrospectiveEffect {
  slcFunded: boolean;
  sponsored: boolean;
  feeLiabilities: Array<{ academicYear: string; statusCode: string; feeBandCode: string | null }>;
  /** Plain-English consequences of dating the change back. */
  notes: string[];
}
export interface RetrospectiveProposal {
  decisionReason: string; studentReason?: string | null; effectiveDate: string; returnDate: string | null; sponsorAwareOn?: string | null; daysBack: number; limitDays: number; effect: RetrospectiveEffect;
}
export interface RetrospectiveCheck { daysBack: number; limitDays: number; beyondLimit: boolean; effect: RetrospectiveEffect }
/** How far back a date is against statusCase.retrospectiveLimitDays, and its funding effect (BL-216). */
export const checkRetrospective = (id: string, effectiveDate: string) =>
  api.get<RetrospectiveCheck>(`/api/v1/status-cases/${id}/retrospective-check?effectiveDate=${encodeURIComponent(effectiveDate)}`);
/** A second decider confirms an approval dated beyond the limit. */
export const confirmRetrospective = (id: string) => api.post<StatusCase>(`/api/v1/status-cases/${id}/retrospective-confirmation`, {});
export const decideStatusCase = (id: string, body: { decisionCode: 'approved' | 'rejected'; reason: string; effectiveDate?: string; returnDate?: string; retrospectiveReasonCode?: string; studentReason?: string; sponsorAwareOn?: string; lastAttendanceDate?: string; expectedEndDate?: string }) =>
  api.post<StatusCase>(`/api/v1/status-cases/${id}/decision`, body);
export const withdrawStatusCase = (id: string) => api.post<StatusCase>(`/api/v1/status-cases/${id}/withdrawal`, {});
/** Rescind an approved change before its effective date (ADR-037 item 6). */
export const rescindStatusCase = (id: string, reason: string) => api.post<StatusCase>(`/api/v1/status-cases/${id}/rescission`, { reason });

/** A recorded enrolment change that has not yet taken effect (ADR-037). */
export interface PendingEnrolmentChange {
  effectiveFrom: string;
  statusCode: string;
  programmeId: string | null;
  modeOfStudyCode: string;
  studyIntensityPercent: number | null;
  changes: Record<string, { from: unknown; to: unknown }>;
  recordedAt: string;
  changeKind: string | null;
  scheduledEffectId: string | null;
}
export const listPendingEnrolmentChanges = (enrolmentId: string) => api.get<PendingEnrolmentChange[]>(`/api/v1/enrolments/${enrolmentId}/pending-changes`);
