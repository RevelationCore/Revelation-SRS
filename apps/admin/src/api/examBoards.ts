import { api } from './client.js';

export interface ExamBoard {
  examBoardId:    string;
  boardTypeCode:  string;
  academicYear:   string;
  academicPeriodId: string | null;
  periodCode:       string | null;
  meetingDate:    string | null;
  ratifiedAt:     string | null;
  deferredAt:     string | null;
  deferralReason: string | null;
  quorumCount:    number | null;
  quorumRecordedAt: string | null;
  actorId:        string;
  createdAt:      string;
}

export interface ExamBoardDataPack {
  dataPackId:           string;
  examBoardId:          string;
  packVersion:          number;
  supersededById:       string | null;
  sourceTransactionTime: string;
  candidateCount:       number;
  generatedAt:          string;
  generatedBy:          string;
  /** sha256 of the pack's canonical content (D-36); null for packs generated before hashing. */
  packHash:             string | null;
  ruleManifestRef:      string | null;
}

export interface PackVerification {
  dataPackId: string; storedHash: string | null; recomputedHash: string | null;
  status: 'verified' | 'mismatch' | 'unhashed'; superseded: boolean; supersededById: string | null;
  ruleManifestRef: string | null; manifestHashMatches: boolean | null;
  drift: Array<{ versionId: string; ruleTypeCode: string }>;
  decisions: Array<{ decisionId: string; decisionTypeCode: string; packHash: string | null; matches: boolean; decidedAt: string }>;
  ratifiedAgainst: { dataPackId: string | null; packHash: string | null } | null;
}

export function verifyDataPack(boardId: string, dataPackId: string): Promise<PackVerification> {
  return api.get<PackVerification>(`/api/v1/exam-boards/${boardId}/data-packs/${dataPackId}/verification`);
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
}

export interface CandidateProfile {
  candidateProfileId: string;
  dataPackId:         string;
  enrolmentId:        string;
  personId:           string;
  profileData:        Record<string, unknown>;
  createdAt:          string;
}

export function listExamBoards(params?: {
  academicYear?: string;
  boardTypeCode?: string;
}): Promise<ExamBoard[]> {
  const qs = new URLSearchParams();
  if (params?.academicYear)  qs.set('academicYear',  params.academicYear);
  if (params?.boardTypeCode) qs.set('boardTypeCode', params.boardTypeCode);
  const query = qs.toString();
  return api.get<ExamBoard[]>(`/api/v1/exam-boards${query ? `?${query}` : ''}`);
}

export function createExamBoard(body: {
  boardTypeCode:    string;
  academicYear:     string;
  academicPeriodId?: string;
  meetingDate?:     string;
}): Promise<{ examBoardId: string }> {
  return api.post('/api/v1/exam-boards', body);
}

export function getExamBoard(boardId: string): Promise<ExamBoard> {
  return api.get<ExamBoard>(`/api/v1/exam-boards/${boardId}`);
}

export function generateDataPack(boardId: string): Promise<{ dataPackId: string }> {
  return api.post(`/api/v1/exam-boards/${boardId}/data-pack`, {});
}

export function getDataPack(boardId: string): Promise<ExamBoardDataPack> {
  return api.get<ExamBoardDataPack>(`/api/v1/exam-boards/${boardId}/data-pack`);
}

export function generateExamEntries(boardId: string): Promise<void> {
  return api.post(`/api/v1/exam-boards/${boardId}/exam-entries/generate`, {});
}

export function listExamEntries(boardId: string): Promise<ExamEntry[]> {
  return api.get<ExamEntry[]>(`/api/v1/exam-boards/${boardId}/exam-entries`);
}

export function getCandidateProfile(boardId: string, enrolmentId: string): Promise<CandidateProfile> {
  return api.get<CandidateProfile>(`/api/v1/exam-boards/${boardId}/candidates/${enrolmentId}`);
}

// ── External examining (BL-266, BL-267, BL-556) ────────────────────────────

export type SignoffStatus = 'signed-off' | 'qualified' | 'withheld';

export interface ExternalExaminerAppointment {
  appointmentId:     string;
  examinerPersonId:  string;
  homeInstitution:   string;
  termStart:         string;
  termEnd:           string;
  conflictsDeclared: string | null;
  examBoardIds:      string[];
  appointedBy:       string;
  appointedAt:       string;
  endedAt:           string | null;
  endReason:         string | null;
}

export interface ExternalSignoff {
  signoffId:        string;
  statusCode:       SignoffStatus;
  reason:           string | null;
  commentary:       string | null;
  examinerPersonId: string | null;
  recordedBy:       string;
  onBehalfReason:   string | null;
  signedOffAt:      string;
}

export interface ExternalExaminerQuery {
  queryId:      string;
  examBoardId:  string;
  appointmentId: string;
  queryText:    string;
  raisedBy:     string;
  raisedAt:     string;
  responseText: string | null;
  respondedBy:  string | null;
  respondedAt:  string | null;
}

/** One candidate as an external examiner sees them (SME-47). */
export interface ExternalCandidate {
  candidate: { enrolmentId: string; studentNumber: string | null; legalFirstName?: string; legalFamilyName?: string };
  held?: { reasonCode: string };
  moduleRegistrations: Array<{ moduleRegistrationId: string; moduleOfferingId: string; statusCode: string; moduleResult?: { aggregateMark?: number | null; outcomeCode?: string | null } | null }>;
  exceptionalCircumstances: Array<{ outcomeCode: string; moduleOfferingId: string | null }>;
  misconductFindings: Array<{ penaltyCode: string; effects: Array<{ targetEntityType: string; targetEntityId: string }> }>;
  preBoardRecommendation?: { type?: string } | null;
}

export interface ExternalView {
  examBoardId: string;
  dataPackId:  string;
  packHash:    string | null;
  showNames:   boolean;
  candidates:  ExternalCandidate[];
}

/** The appointed examiner signs off as themselves; staff name the examiner and say why (D-40). */
export function signOffExternalExaminer(boardId: string, body: {
  statusCode: SignoffStatus;
  reason?: string;
  commentary?: string;
  examinerPersonId?: string;
  onBehalfReason?: string;
}): Promise<{ signoffId: string }> {
  return api.post(`/api/v1/exam-boards/${boardId}/external-examiner-signoff`, body);
}

export function listExternalSignoffs(boardId: string): Promise<ExternalSignoff[]> {
  return api.get(`/api/v1/exam-boards/${boardId}/external-examiner-signoffs`);
}

export function listBoardAppointments(boardId: string): Promise<ExternalExaminerAppointment[]> {
  return api.get(`/api/v1/external-examiner-appointments?examBoardId=${boardId}`);
}

export function listMyAppointments(): Promise<ExternalExaminerAppointment[]> {
  return api.get('/api/v1/external-examiner-appointments/mine');
}

export function appointExternalExaminer(body: {
  examinerPersonId: string; homeInstitution: string; termStart: string; termEnd: string; examBoardIds: string[]; conflictsDeclared?: string;
}): Promise<{ appointmentId: string }> {
  return api.post('/api/v1/external-examiner-appointments', body);
}

export function endExternalExaminerAppointment(appointmentId: string, reason: string): Promise<void> {
  return api.post(`/api/v1/external-examiner-appointments/${appointmentId}/end`, { reason });
}

export function getExternalView(boardId: string): Promise<ExternalView> {
  return api.get(`/api/v1/exam-boards/${boardId}/external-view`);
}

export function listExternalQueries(boardId: string): Promise<ExternalExaminerQuery[]> {
  return api.get(`/api/v1/exam-boards/${boardId}/external-examiner-queries`);
}

export function raiseExternalQuery(boardId: string, queryText: string): Promise<{ queryId: string }> {
  return api.post(`/api/v1/exam-boards/${boardId}/external-examiner-queries`, { queryText });
}

export function respondToExternalQuery(boardId: string, queryId: string, responseText: string): Promise<void> {
  return api.post(`/api/v1/exam-boards/${boardId}/external-examiner-queries/${queryId}/response`, { responseText });
}

/** Ratification names the hash of the pack the board decided on (D-36). */
/**
 * SME-59 (BL-180), SME-21 (BL-181): a ratified decision left without a
 * reassessment plan for a module (or the stage): a cap or limit rule is not
 * set, or the plan would go past the attempt or repeat limit.
 */
export interface ReassessmentException {
  progressionDecisionId: string;
  enrolmentId:           string;
  decisionCode:          'resit' | 'repeat-year';
  studentName:           string | null;
  studentNumber:         string | null;
  /** Null for a repeated stage. */
  moduleRegistrationId:  string | null;
  moduleCode:            string | null;
  ruleTypeCode:          'resit-mark-cap' | 'repeat-stage-mark-cap' | 'reassessment-attempt-limit' | 'repeat-stage-limit';
  ruleSet:               boolean;
  /** Past the limit: the board decides what happens instead. */
  limitReached:          boolean;
  reason:                string;
}

export function listReassessmentExceptions(boardId: string): Promise<ReassessmentException[]> {
  return api.get<ReassessmentException[]>(`/api/v1/exam-boards/${boardId}/reassessment-exceptions`);
}

export function ratifyExamBoard(boardId: string, packHash: string): Promise<void> {
  return api.post(`/api/v1/exam-boards/${boardId}/ratification`, { packHash });
}
