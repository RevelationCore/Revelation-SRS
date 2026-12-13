import { bffFetch } from '@revelation-srs/ui';

import { api, ApiError, SRS_BASE } from './client.js';

// ── Types ─────────────────────────────────────────────────────────────────────

export interface StudentIdentity {
  legalFirstName:    string;
  legalFamilyName:   string;
  preferredName:     string | null;
  preferredPronouns: string | null;
  dateOfBirth:       string | null;
  genderCode:        string | null;
  nationalityCode:   string | null;
  emailInstitutional: string | null;
  emailPersonal:     string | null;
  phoneMobile:       string | null;
}

export interface StudentAddress {
  id:              string;
  addressTypeCode: string;
  line1:           string;
  line2:           string | null;
  city:            string | null;
  postcode:        string | null;
  countryCode:     string | null;
  validFrom:       string;
}

export interface StudentProfile {
  personId:         string;
  studentNumber:    string;
  hesaId:           string | null;
  personStatusCode: string;
  createdAt:        string;
  identity:         StudentIdentity | null;
}

export interface Enrolment {
  enrolmentId:         string;
  personId:            string;
  programmeId:         string | null;
  programmeCode:       string | null;
  programmeName:       string | null;
  statusCode:          string;
  modeOfStudyCode:     string;
  attendanceTypeCode:  string | null;
  academicYearOfEntry: string;
  feeBandCode:         string | null;
  fundingSourceCode:   string | null;
  startDate:           string | null;
  expectedEndDate:     string | null;
  actualEndDate:       string | null;
  validFrom:           string;
  recordedAt:          string;
}

export interface ModuleRegistration {
  moduleRegistrationId: string;
  enrolmentId:          string;
  moduleOfferingId:     string;
  moduleId:             string;
  moduleCode:           string;
  moduleTitle:          string;
  academicPeriodId:     string;
  periodCode:           string;
  creditValue:          number | null;
  statusCode:           string;
  registrationDate:     string;
  validFrom:            string;
  recordedAt:           string;
}

export interface TimetableEntry {
  moduleRegistrationId: string;
  enrolmentId:          string;
  moduleId:             string;
  moduleCode:           string;
  moduleTitle:          string;
  academicYear:         string;
  periodCode:           string;
  periodTypeCode:       string;
  startDate:            string;
  endDate:              string;
  deliveryModeCode:     string;
  /** The offering's published timetable (Phase 4 D-24); empty until the timetabling system publishes it. */
  activities?:          Array<{
    activityTypeCode: string;
    groupSetCode:     string | null;
    groupCode:        string | null;
    slots:            Array<{ dayOfWeek: number; startTime: string; endTime: string; weekCommencing: string[]; locationRef: string | null }>;
  }>;
}

export interface ExamEntry {
  examEntryId:          string;
  moduleRegistrationId: string;
  examBoardId:          string;
  candidateNumber:      string;
  scheduledDate:        string | null;
  roomReference:        string | null;
  statusCode:           string;
  accommodations:       string[];
  validFrom:            string;
  recordedAt:           string;
  personId:             string;
}

export interface Adjustment {
  adjustmentId:      string;
  enrolmentId:       string;
  personId:          string;
  adjustmentTypeCode: string;
  scopeCode:         string;
  notes:             string | null;
  validFrom:         string;
  validTo:           string | null;
  recordedAt:        string;
  outcomeDocumentId: string | null;
}

export interface ExceptionalCircumstances {
  exceptionalCircumstancesId: string;
  enrolmentId:                string;
  personId:                   string;
  moduleOfferingId:           string | null;
  moduleCode:                 string | null;
  moduleTitle:                string | null;
  outcomeCode:                string;
  determinationDate:          string | null;
  notes:                      string | null;
  validFrom:                  string;
  recordedAt:                 string;
}

// ── API calls ─────────────────────────────────────────────────────────────────

export function getProfile(personId: string): Promise<StudentProfile> {
  return api.get(`/api/v1/students/${personId}`);
}

export function getAddresses(personId: string): Promise<StudentAddress[]> {
  return api.get(`/api/v1/students/${personId}/addresses`);
}

export function getEnrolments(personId: string): Promise<Enrolment[]> {
  return api.get(`/api/v1/students/${personId}/enrolments`);
}

export function getEnrolment(personId: string, enrolmentId: string): Promise<Enrolment> {
  return api.get(`/api/v1/students/${personId}/enrolments/${enrolmentId}`);
}

export interface EnrolmentHistoryEntry extends Enrolment {
  validTo:       string | null;
  recordedUntil: string | null;
}

export function getEnrolmentHistory(personId: string, enrolmentId: string): Promise<EnrolmentHistoryEntry[]> {
  return api.get(`/api/v1/students/${personId}/enrolments/${enrolmentId}/history`);
}

export interface EnrolmentTransition {
  transitionId:   string;
  enrolmentId:    string;
  fromStatusCode: string;
  toStatusCode:   string;
  reasonCode:     string | null;
  reasonText:     string | null;
  effectiveAt:    string;
  actorId:        string;
  createdAt:      string;
}

export function getEnrolmentTransitions(personId: string, enrolmentId: string): Promise<EnrolmentTransition[]> {
  return api.get(`/api/v1/students/${personId}/enrolments/${enrolmentId}/transitions`);
}

export interface FeeLiability {
  feeLiabilityId:    string;
  enrolmentId:       string;
  personId:          string;
  academicYear:      string;
  feeBandCode:       string | null;
  fundingSourceCode: string | null;
  statusCode:        string;
  generatedAt:       string;
}

export function getEnrolmentFeeLiabilities(personId: string, enrolmentId: string): Promise<FeeLiability[]> {
  return api.get(`/api/v1/students/${personId}/enrolments/${enrolmentId}/fee-liabilities`);
}

export interface PgrSupervisionAssignment {
  assignmentId:   string;
  personId:       string;
  roleDetailCode: string;
  validFrom:      string;
}

export interface PgrMilestone {
  milestoneId:       string;
  milestoneTypeCode: string;
  achievedDate:      string;
  publishedAt:       string | null;
}

export function getPgrSupervision(personId: string, enrolmentId: string): Promise<PgrSupervisionAssignment[]> {
  return api.get(`/api/v1/students/${personId}/enrolments/${enrolmentId}/pgr/supervision`);
}

export function getPgrMilestones(personId: string, enrolmentId: string): Promise<PgrMilestone[]> {
  return api.get(`/api/v1/students/${personId}/enrolments/${enrolmentId}/pgr/milestones`);
}

export function getModuleRegistrations(enrolmentId: string): Promise<ModuleRegistration[]> {
  return api.get(`/api/v1/module-registrations?enrolmentId=${enrolmentId}`);
}

export function getTimetable(enrolmentId: string): Promise<TimetableEntry[]> {
  return api.get(`/api/v1/module-registrations/timetable?enrolmentId=${enrolmentId}`);
}

export function getExamEntries(moduleRegistrationId: string): Promise<ExamEntry[]> {
  return api.get(`/api/v1/module-registrations/${moduleRegistrationId}/exam-timetable`);
}

export function getAdjustments(personId: string, enrolmentId?: string): Promise<Adjustment[]> {
  const qs = enrolmentId ? `?enrolmentId=${enrolmentId}` : '';
  return api.get(`/api/v1/students/${personId}/adjustments${qs}`);
}

// A detail document expanding on the coded adjustment (e.g. a specific
// seating/equipment/software specification) that a disability adviser
// attached to this record.
export async function downloadAdjustmentOutcomeDocument(personId: string, adjustmentId: string): Promise<Blob> {
  const baseUrl = SRS_BASE;
  const res = await bffFetch(`${baseUrl}/api/v1/students/${personId}/adjustments/${adjustmentId}/outcome-document`, {
    headers: {},
  });
  if (!res.ok) throw new ApiError(res.status, `Download failed (${res.status})`);
  return res.blob();
}

export function getExceptionalCircumstances(
  personId:    string,
  enrolmentId?: string,
): Promise<ExceptionalCircumstances[]> {
  const qs = enrolmentId ? `?enrolmentId=${enrolmentId}` : '';
  return api.get(`/api/v1/students/${personId}/exceptional-circumstances${qs}`);
}

// ── Write operations (Stage 4) ────────────────────────────────────────────────

export interface PatchIdentityBody {
  preferredName?:     string | null;
  preferredPronouns?: string | null;
  emailPersonal?:     string | null;
  phoneMobile?:       string | null;
}

export function patchIdentity(personId: string, body: PatchIdentityBody): Promise<void> {
  return api.patch(`/api/v1/students/${personId}/identity`, body);
}

export interface IdentityChangeRequest {
  workflowInstanceId: string;
  workflowTaskId:      string;
  statusCode:          string;
  context:             Record<string, unknown>;
  startedAt:           string;
}

/** Requests a change to gender/nationality — requires personal-tutor/registry approval before it takes effect. */
export function requestIdentityChange(
  personId: string,
  body: { genderCode?: string; nationalityCode?: string; reason?: string },
): Promise<IdentityChangeRequest> {
  return api.post(`/api/v1/students/${personId}/identity-change-requests`, body);
}

export function getMyIdentityChangeRequests(personId: string): Promise<IdentityChangeRequest[]> {
  return api.get(`/api/v1/students/${personId}/identity-change-requests`);
}

export interface PostAddressBody {
  addressTypeCode: string;
  line1:           string;
  line2?:          string | null;
  city?:           string | null;
  postcode?:       string | null;
  countryCode?:    string | null;
}

export function postAddress(personId: string, body: PostAddressBody): Promise<{ addressId: string }> {
  return api.post(`/api/v1/students/${personId}/addresses`, body);
}

export function getAddress(personId: string, addressId: string): Promise<StudentAddress> {
  return api.get(`/api/v1/students/${personId}/addresses/${addressId}`);
}

export function deleteAddress(personId: string, addressId: string): Promise<void> {
  return api.delete(`/api/v1/students/${personId}/addresses/${addressId}`);
}

export interface DisabilityDeclaration {
  declarationId:         string;
  disabilityCategoryCode: string;
  declarationStatusCode: string;
  declaredAt:            string;
  validFrom:             string;
  notes:                 string | null;
}

export function getDisabilityDeclarations(personId: string): Promise<DisabilityDeclaration[]> {
  return api.get(`/api/v1/students/${personId}/disability-declarations`);
}

export function postDisabilityDeclaration(
  personId: string,
  body: { disabilityCategoryCode: string; declarationStatusCode?: string; notes?: string | null },
): Promise<{ declarationId: string }> {
  return api.post(`/api/v1/students/${personId}/disability-declarations`, body);
}

export function patchDisabilityDeclaration(
  personId: string,
  declarationId: string,
  notes: string | null,
): Promise<void> {
  return api.patch(`/api/v1/students/${personId}/disability-declarations/${declarationId}`, { notes });
}

export function withdrawDisabilityDeclaration(personId: string, declarationId: string): Promise<void> {
  return api.post(`/api/v1/students/${personId}/disability-declarations/${declarationId}/withdrawal`, {});
}

export interface ModuleOffering {
  moduleOfferingId: string;
  moduleId:         string;
  moduleCode:       string;
  moduleTitle:      string;
  academicPeriodId: string;
  periodCode:       string;
  deliveryModeCode: string | null;
  capacity:         number | null;
  creditValue:      number | null;
}

export function getModuleOfferings(params?: { academicPeriodId?: string }): Promise<ModuleOffering[]> {
  const qs = params?.academicPeriodId ? `?academicPeriodId=${params.academicPeriodId}` : '';
  return api.get(`/api/v1/module-offerings${qs}`);
}

export function postModuleRegistration(body: {
  enrolmentId:      string;
  moduleOfferingId: string;
}): Promise<{ moduleRegistrationId: string }> {
  return api.post('/api/v1/module-registrations', body);
}

export function postWithdrawal(moduleRegistrationId: string): Promise<void> {
  return api.post(`/api/v1/module-registrations/${moduleRegistrationId}/withdrawal`, {});
}

export interface ChangeRequest {
  workflowInstanceId: string;
  workflowTaskId:      string;
  statusCode:          string;
  context:             Record<string, unknown>;
  startedAt:           string;
}

/** Requests module registration — requires personal-tutor/registry approval before it takes effect. */
export function requestModuleRegistration(body: {
  enrolmentId:      string;
  moduleOfferingId: string;
  reason?:          string;
}): Promise<ChangeRequest> {
  return api.post('/api/v1/module-registrations/requests', body);
}

/** Requests withdrawal from a module — requires personal-tutor/registry approval before it takes effect. */
export function requestWithdrawal(moduleRegistrationId: string, reason?: string): Promise<ChangeRequest> {
  return api.post(`/api/v1/module-registrations/${moduleRegistrationId}/withdrawal-requests`, { reason });
}

export function getMyModuleRegistrationRequests(personId: string): Promise<ChangeRequest[]> {
  return api.get(`/api/v1/students/${personId}/module-registration-requests`);
}

export interface ModuleResult {
  moduleResultId:       string;
  moduleRegistrationId: string;
  aggregateMark:        number;
  resultCode:           string;
  locked:               boolean;
  calculatedAt:         string;
  validFrom:            string;
  validTo:              string | null;
  recordedAt:           string;
  recordedUntil:        string | null;
}

export function getModuleResult(moduleRegistrationId: string): Promise<ModuleResult> {
  return api.get(`/api/v1/module-registrations/${moduleRegistrationId}/result`);
}

export function submitExceptionalCircumstances(body: {
  enrolmentId:      string;
  description:      string;
  moduleOfferingId?: string;
}): Promise<{ exceptionalCircumstancesId: string }> {
  return api.post('/api/v1/exceptional-circumstances/submissions', body);
}

export interface ValueSetMember {
  code:         string;
  displayLabel: string;
  description:  string | null;
  sortOrder:    number;
}

export interface ValueSetDto {
  setCode:      string;
  displayName:  string;
  members:      ValueSetMember[];
}

/** A field's value set: selectable values by default, or every value (include 'all') to label any code. */
export function getFieldValueSet(entity: string, field: string, include?: 'all', locale?: string): Promise<ValueSetDto> {
  const q = new URLSearchParams();
  if (include) q.set('include', include);
  if (locale) q.set('locale', locale);
  const qs = q.toString();
  return api.get(`/api/v1/fields/${entity}/${field}/value-set${qs ? `?${qs}` : ''}`);
}

// ── Module selection proposals ─────────────────────────────────────────────────

export interface AcademicPeriod {
  academicPeriodId: string;
  academicYear:     string;
  periodCode:       string;
  periodTypeCode:   string;
  startDate:        string;
  endDate:          string;
}

export function getAcademicPeriods(): Promise<AcademicPeriod[]> {
  return api.get('/api/v1/academic-periods');
}

export interface Programme {
  programmeId: string;
  code:        string;
  title:       string;
  fheqLevel:   number | null;
}

export function getProgramme(programmeId: string): Promise<Programme> {
  return api.get(`/api/v1/programmes/${programmeId}`);
}

export interface ProposalValidationMessage {
  ruleTypeCode: string;
  message:      string;
  severity:     'error' | 'warning';
}

export interface ProposalItem {
  proposalItemId:       string;
  moduleId:             string;
  moduleCode:           string;
  moduleTitle:          string;
  creditValue:          number | null;
  fheqLevel:            number | null;
  moduleOfferingId:     string | null;
  preferenceRank:       number | null;
  /** Items sharing a slot are ranked alternatives for one place (D-30). */
  choiceSlot:           number | null;
  reassessmentPlanId:   string | null;
  isReplacement:        boolean;
  heldUntil:            string | null;
  sourceCode:           string;
  validationStateCode:  string;
  validationMessages:   ProposalValidationMessage[];
}

export interface ModuleSelectionProposal {
  moduleSelectionProposalId: string;
  enrolmentId:               string;
  academicPeriodId:          string;
  programmeRuleSetId:        string;
  statusCode:                string;
  submittedAt:               string | null;
  decidedAt:                 string | null;
  decisionAuthorityCode:     string | null;
  decisionReason:            string | null;
  workflowInstanceId:        string | null;
  items:                     ProposalItem[];
}

export function getModuleSelectionProposals(enrolmentId: string): Promise<ModuleSelectionProposal[]> {
  return api.get(`/api/v1/module-selection-proposals?enrolmentId=${enrolmentId}`);
}

export function getModuleSelectionProposal(proposalId: string): Promise<ModuleSelectionProposal> {
  return api.get(`/api/v1/module-selection-proposals/${proposalId}`);
}

export function postModuleSelectionProposal(body: {
  enrolmentId:      string;
  academicPeriodId: string;
  fheqLevel:        number;
}): Promise<{ moduleSelectionProposalId: string }> {
  return api.post('/api/v1/module-selection-proposals', body);
}

export function postProposalItem(
  proposalId: string,
  body: { moduleId: string; moduleOfferingId?: string; choiceSlot?: number; preferenceRank?: number },
): Promise<{ proposalItemId: string }> {
  return api.post(`/api/v1/module-selection-proposals/${proposalId}/items`, body);
}

export function deleteProposalItem(proposalId: string, proposalItemId: string): Promise<void> {
  return api.delete(`/api/v1/module-selection-proposals/${proposalId}/items/${proposalItemId}`);
}

export function postProposalSubmission(proposalId: string): Promise<ModuleSelectionProposal> {
  return api.post(`/api/v1/module-selection-proposals/${proposalId}/submission`, {});
}

export interface ProposalValidationPreview {
  valid: boolean;
  capacityConflict: boolean;
  messages: Array<ProposalValidationMessage & { proposalItemId: string | null }>;
}

/** Checks a selection without submitting it (Phase 4 D-25): rules, clashes and warnings. */
export function getProposalValidation(proposalId: string): Promise<ProposalValidationPreview> {
  return api.get(`/api/v1/module-selection-proposals/${proposalId}/validation`);
}

/** The student's own allocation outcome, once an allocation has been applied (D-30). */
export function getProposalAllocation(proposalId: string): Promise<{ allocationRunId: string; orderPosition: number } | null> {
  return api.get(`/api/v1/module-selection-proposals/${proposalId}/allocation`);
}

// ── Status changes (BP-02-006 to 009; D-2) ───────────────────────────────────

export interface StatusCaseCondition { conditionId: string; description: string; statusCode: string; dueDate: string | null }
export interface MyStatusCase {
  statusCaseId: string; caseTypeCode: string; statusCode: string; initiatedByCode: string; reasonCategoryCode: string | null;
  requestedEffectiveDate: string; expectedReturnDate: string | null;
  /** The reason written for the student (BL-223); staff reasons are never sent to the student (BL-221). */
  studentReason: string | null;
  approvedEffectiveDate: string | null; approvedReturnDate: string | null; createdBy: string; createdAt: string;
  conditions: StatusCaseCondition[];
}
export interface StatusCaseOptions {
  enrolmentStatusCode: string;
  requestableTypes: string[];
  openCaseId: string | null;
  returnFrom: { statusCaseId: string; caseTypeCode: string; approvedEffectiveDate: string | null; approvedReturnDate: string | null; outstandingConditions: StatusCaseCondition[] } | null;
  sponsored: boolean;
}

/** A change to your enrolment that is recorded but has not yet taken effect (ADR-037). */
export interface MyPendingChange {
  effectiveFrom: string;
  statusCode: string;
  changes: Record<string, { from: unknown; to: unknown }>;
}
export const listMyPendingChanges = (enrolmentId: string) => api.get<MyPendingChange[]>(`/api/v1/enrolments/${enrolmentId}/pending-changes`);

export function getStatusCaseOptions(enrolmentId: string): Promise<StatusCaseOptions> {
  return api.get(`/api/v1/enrolments/${enrolmentId}/status-case-options`);
}
export function listMyStatusCases(enrolmentId: string): Promise<MyStatusCase[]> {
  return api.get(`/api/v1/enrolments/${enrolmentId}/status-cases`);
}
export function requestStatusCase(enrolmentId: string, body: {
  caseTypeCode: string; reasonCategoryCode?: string; requestedEffectiveDate: string; expectedReturnDate?: string;
  destinationProgrammeId?: string; destinationModeOfStudyCode?: string; destinationStudyIntensityPercent?: number; relatedCaseId?: string;
}): Promise<MyStatusCase> {
  return api.post(`/api/v1/enrolments/${enrolmentId}/status-cases`, body);
}
export function withdrawMyStatusCase(statusCaseId: string): Promise<MyStatusCase> {
  return api.post(`/api/v1/status-cases/${statusCaseId}/withdrawal`, {});
}
export function listCatalogueProgrammes(): Promise<Array<{ programmeId: string; code: string; title: string }>> {
  return api.get('/api/v1/programmes');
}

// ── Award documents and graduation (BP-06-004/005; D-4) ──────────────────────

export interface MyDocument {
  documentIssueId: string; documentTypeCode: string; issueNumber: number; issueTypeCode: string; channelCode: string;
  verificationCode: string; statusCode: string; issuedAt: string;
  /** A signed PDF is available (D-20). */
  rendered?: { documentId: string } | null;
}
export interface MyGraduationInvitation {
  invitationId: string; cycleId: string; awardId: string; responseCode: string; guestCount: number;
  accessibilityRequired: boolean; respondedAt: string | null; createdAt: string;
}

export function listMyDocuments(personId: string): Promise<MyDocument[]> {
  return api.get(`/api/v1/students/${personId}/documents`);
}
export function listMyGraduationInvitations(personId: string): Promise<MyGraduationInvitation[]> {
  return api.get(`/api/v1/students/${personId}/graduation-invitations`);
}
export function respondToGraduationInvitation(invitationId: string, body: { responseCode: string; guestCount?: number; accessibilityRequired?: boolean }): Promise<MyGraduationInvitation> {
  return api.post(`/api/v1/graduation-invitations/${invitationId}/response`, body);
}

/** Annual registration (BP-02-010; D-8). */
export interface MyRegistration {
  confirmation: { confirmationId: string; enrolmentId: string; statusCode: 'pending' | 'confirmed' | 'lapsed'; confirmedAt: string | null; channelCode: 'portal' | 'assisted' | null; termsVersion: string | null };
  period: { periodId: string; academicYear: string; opensAt: string; closesAt: string; periodTypeCode: 'annual' | 'initial'; closedAt: string | null };
  blockers: Array<{ code: string; message: string }>;
  termsVersion: string | null;
}
export function listMyRegistrations(personId: string): Promise<MyRegistration[]> {
  return api.get(`/api/v1/students/${personId}/registrations`);
}
export function confirmMyRegistration(confirmationId: string, acceptedTermsVersion: string): Promise<unknown> {
  return api.post(`/api/v1/registration-confirmations/${confirmationId}/confirmation`, { acceptedTermsVersion });
}

/** Right to study (D-17): the student shares a View and Prove code. */
export function submitRightToStudyShareCode(personId: string, shareCode: string): Promise<unknown> {
  return api.post(`/api/v1/students/${personId}/right-to-study/share-code`, { shareCode });
}

/** Downloads one of my issued documents as its signed PDF (D-20). */
export async function downloadMyDocument(documentIssueId: string, filename: string): Promise<void> {
  const res = await bffFetch(`${SRS_BASE}/api/v1/document-issues/${documentIssueId}/pdf`, { headers: {} });
  if (!res.ok) throw new Error(`Download failed (${res.status})`);
  const url = URL.createObjectURL(await res.blob());
  const a = document.createElement('a');
  a.href = url; a.download = filename; a.click();
  URL.revokeObjectURL(url);
}
