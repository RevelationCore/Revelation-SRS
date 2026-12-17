import { api } from './client.js';

export interface CorrectionCase {
  caseId:       string;
  enrolmentId:  string;
  caseTypeCode: string;
  statusCode:   string;
  reference:    string;
  actorId:      string;
  errorCategoryCode: string | null;
  evidenceRef:       string | null;
  authorisedBy:      string | null;
  /** BL-270: who upheld it, and under which authority. */
  decidedBy:             string | null;
  decisionAuthorityCode: string | null;
  validFrom:    string;
  validTo:      string | null;
  recordedAt:   string;
  recordedUntil: string | null;
}

export function listCorrectionCases(enrolmentId: string): Promise<CorrectionCase[]> {
  return api.get<CorrectionCase[]>(`/api/v1/enrolments/${enrolmentId}/correction-cases`);
}

export interface CreateCorrectionCaseInput {
  errorCategoryCode?: string;
  evidenceRef?:       string;
  authorisedBy?:      string;
}

export function createCorrectionCase(
  enrolmentId:  string,
  caseTypeCode: string,
  reference?:   string,
  extra?:       CreateCorrectionCaseInput,
): Promise<{ caseId: string }> {
  const body: { caseTypeCode: string; reference?: string } & CreateCorrectionCaseInput = { caseTypeCode };
  if (reference) body.reference = reference;
  if (extra?.errorCategoryCode) body.errorCategoryCode = extra.errorCategoryCode;
  if (extra?.evidenceRef)       body.evidenceRef       = extra.evidenceRef;
  if (extra?.authorisedBy)      body.authorisedBy      = extra.authorisedBy;
  return api.post(`/api/v1/enrolments/${enrolmentId}/correction-cases`, body);
}

/** Upholding needs the error category, which decides who may uphold (BL-270). */
export function updateCaseStatus(
  caseId:     string,
  statusCode: string,
  errorCategoryCode?: string,
): Promise<void> {
  return api.patch(`/api/v1/correction-cases/${caseId}/status`, { statusCode, ...(errorCategoryCode ? { errorCategoryCode } : {}) });
}

export type AmendableEntityType = 'mark' | 'module_result' | 'progression_decision';

export function addCaseAmendment(
  caseId: string,
  body: {
    entityType: AmendableEntityType;
    entityId:   string;
    afterValue: Record<string, unknown>;
  },
): Promise<{ amendmentId: string }> {
  return api.post(`/api/v1/correction-cases/${caseId}/amendments`, body);
}

export function distributeAmendment(
  amendmentId:        string,
  targetSystemCodes:  string[],
): Promise<{ distributionItemIds: string[] }> {
  return api.post(`/api/v1/correction-cases/amendments/${amendmentId}/distribute`, { targetSystemCodes });
}

/** An amendment and the exact versions it replaced and created (D-37). */
export interface CaseAmendment {
  amendmentId: string; caseId: string; entityType: string; entityId: string;
  beforeValue: unknown; afterValue: unknown; authorisedBy: string; amendedAt: string;
  before: { versionId: string; recordedAt: string } | null;
  after: { versionId: string; recordedAt: string } | null;
}

export function listCaseAmendments(caseId: string): Promise<CaseAmendment[]> {
  return api.get<CaseAmendment[]>(`/api/v1/correction-cases/${caseId}/amendments`);
}
