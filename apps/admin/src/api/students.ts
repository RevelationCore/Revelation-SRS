import { bffFetch } from '@revelation-srs/ui';

import { api, ApiError, SRS_BASE } from './client.js';

export interface StudentSummary {
  personId:        string;
  studentNumber:   string;
  legalFirstName:  string;
  legalFamilyName: string;
}

export interface PersonIdentity {
  versionId:          string;
  legalFirstName:     string;
  legalFamilyName:    string;
  preferredName:      string | null;
  dateOfBirth:        string | null;
  genderCode:         string | null;
  nationalityCode:    string | null;
  domicileCode:       string | null;
  emailInstitutional: string | null;
  emailPersonal:      string | null;
  phoneMobile:        string | null;
  validFrom:          string;
  recordedAt:         string;
}

export interface Student {
  personId:         string;
  studentNumber:    string;
  hesaId:           string | null;
  personStatusCode: string;
  sourceSystem:     string | null;
  createdAt:        string;
  identity:         PersonIdentity | null;
}

export type PersonStatusCode = 'prospective' | 'student' | 'alumnus' | 'deceased' | 'merged';

export interface CreateStudentInput {
  legalFirstName:     string;
  legalFamilyName:    string;
  preferredName?:     string;
  dateOfBirth?:       string;
  emailInstitutional?: string;
  emailPersonal?:     string;
  phoneMobile?:       string;
}

export type IdentityPatch = Partial<{
  legalFirstName:     string;
  legalFamilyName:    string;
  preferredName:      string;
  dateOfBirth:        string;
  emailInstitutional: string;
  emailPersonal:      string;
  phoneMobile:        string;
}>;

export function listStudents(
  limit = 20,
  offset = 0,
  search?: string,
  statusCode?: string,
): Promise<StudentSummary[]> {
  const qs = new URLSearchParams({ limit: String(limit), offset: String(offset) });
  if (search)     qs.set('search',     search);
  if (statusCode) qs.set('statusCode', statusCode);
  return api.get<StudentSummary[]>(`/api/v1/students?${qs.toString()}`);
}

export function getStudent(personId: string): Promise<Student> {
  return api.get<Student>(`/api/v1/students/${personId}`);
}

export function createStudent(input: CreateStudentInput): Promise<{ personId: string; studentNumber: string }> {
  return api.post('/api/v1/students', input);
}

export function updateStudentIdentity(personId: string, patch: IdentityPatch): Promise<void> {
  return api.patch(`/api/v1/students/${personId}/identity`, patch);
}

export function updateHesaId(personId: string, hesaId: string): Promise<void> {
  return api.patch(`/api/v1/students/${personId}/hesa-id`, { hesaId });
}

export function updatePersonStatus(personId: string, statusCode: PersonStatusCode): Promise<void> {
  return api.patch(`/api/v1/students/${personId}/status`, { statusCode });
}

export interface StudentNotification {
  id:        string;
  personId:  string;
  category:  string;
  title:     string;
  body:      string;
  linkUrl:   string | null;
  readAt:    string | null;
  createdAt: string;
}

export function listStudentNotifications(personId: string): Promise<StudentNotification[]> {
  return api.get<StudentNotification[]>(`/api/v1/admin/students/${personId}/notifications`);
}

// ── Wellbeing data ────────────────────────────────────────────────────────────

export interface DisabilityDeclaration {
  declarationId:          string;
  disabilityCategoryCode: string;
  declarationStatusCode:  string;
  declaredAt:             string;
  validFrom:              string;
  notes:                  string | null;
}

export function listDisabilityDeclarations(personId: string): Promise<DisabilityDeclaration[]> {
  return api.get<DisabilityDeclaration[]>(`/api/v1/students/${personId}/disability-declarations`);
}

export interface Adjustment {
  adjustmentId:       string;
  enrolmentId:        string;
  personId:           string;
  adjustmentTypeCode: string;
  scopeCode:          string;
  /** Structured amount, e.g. { value: 25, unitCode: 'percent-of-duration' }. */
  amount:             { value: number; unitCode: string } | null;
  notes:              string | null;
  actorId:            string;
  validFrom:          string;
  validTo:            string | null;
  recordedAt:         string;
  recordedUntil:      string | null;
  sourceCaseId:       string | null;
  outcomeDocumentId:  string | null;
}

export function listAdjustments(personId: string): Promise<Adjustment[]> {
  return api.get<Adjustment[]>(`/api/v1/students/${personId}/adjustments`);
}

// A detail document expanding on the coded adjustment (e.g. a specific
// seating/equipment/software specification), stored independently in
// core SRS's own document store — see AdjustmentService#attachOutcomeDocument.
export async function uploadOutcomeDocument(
  personId: string,
  adjustmentId: string,
  file: File,
): Promise<{ documentId: string; checksumSha256: string }> {
  const form = new FormData();
  form.append('file', file);
  const res = await bffFetch(
    `${SRS_BASE}/api/v1/students/${personId}/adjustments/${adjustmentId}/outcome-document`,
    { method: 'POST', headers: {}, body: form },
  );
  if (!res.ok) {
    let message = `Upload failed (${res.status})`;
    try {
      const body = await res.json() as { detail?: string; title?: string };
      message = body.detail ?? body.title ?? message;
    } catch {
      // response wasn't JSON — keep the generic message
    }
    throw new ApiError(res.status, message);
  }
  return res.json() as Promise<{ documentId: string; checksumSha256: string }>;
}

export async function downloadOutcomeDocument(personId: string, adjustmentId: string): Promise<Blob> {
  const res = await bffFetch(
    `${SRS_BASE}/api/v1/students/${personId}/adjustments/${adjustmentId}/outcome-document`,
    { headers: {} },
  );
  if (!res.ok) throw new ApiError(res.status, `Download failed (${res.status})`);
  return res.blob();
}

export interface ExceptionalCircumstances {
  exceptionalCircumstancesId: string;
  enrolmentId:                string;
  personId:                   string;
  moduleOfferingId:           string | null;
  moduleCode:                 string | null;
  moduleTitle:                string | null;
  outcomeCode:                string;
  determinationDate:          string;
  notes:                      string | null;
  actorId:                    string;
  validFrom:                  string;
  validTo:                    string | null;
  recordedAt:                 string;
  recordedUntil:              string | null;
}

export function listExceptionalCircumstances(personId: string): Promise<ExceptionalCircumstances[]> {
  return api.get<ExceptionalCircumstances[]>(`/api/v1/students/${personId}/exceptional-circumstances`);
}

// ── EC determinations (Phase 5 D-41) ─────────────────────────────────────────

export interface EcDetermination {
  id: string; exceptionalCircumstancesId: string; proposedOutcomeCode: string;
  /** BL-742: why, as a code; the rationale stays in the EC case system. Internal. */
  reasonCode: string; reasonNote: string | null; reasonNoteClassificationCode: string | null;
  /** SME-72: what the student is told if the outcome is upheld. */
  studentReason: string | null; statusCode: string;
  proposedBy: string; proposedAt: string; recordedBy: string; decidedBy: string | null; decidedAt: string | null; decisionReason: string | null;
}

export const listEcDeterminations = (params: { statusCode?: string; ecId?: string } = {}) => {
  const entries: Array<[string, string]> = Object.entries(params).flatMap(([k, v]) => (v ? [[k, v] as [string, string]] : []));
  const qs = new URLSearchParams(entries).toString();
  return api.get<EcDetermination[]>(`/api/v1/ec-determinations${qs ? `?${qs}` : ''}`);
};
export const proposeEcDetermination = (ecId: string, body: { outcomeCode: string; reasonCode: string; reasonNote?: string; reasonNoteClassificationCode?: string; studentReason: string }) =>
  api.post<EcDetermination>(`/api/v1/exceptional-circumstances/${ecId}/determination-proposals`, body);
export const decideEcDetermination = (id: string, body: { decisionCode: 'upheld' | 'not-upheld'; reason?: string }) =>
  api.post<EcDetermination>(`/api/v1/ec-determinations/${id}/decision`, body);
