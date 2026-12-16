import { api } from './client.js';

export interface AcademicRule {
  academicRuleId:  string;
  programmeId:     string | null;
  ruleTypeCode:    string;
  ruleKey:         string;
  ruleValue:       Record<string, unknown>;
  description:     string | null;
  appliesToLevel:  number | null;
  validFrom:       string;
  validTo:         string | null;
  recordedAt:      string;
  recordedUntil:   string | null;
}

export function listAcademicRules(params?: {
  ruleTypeCode?: string;
}): Promise<AcademicRule[]> {
  const qs = new URLSearchParams();
  if (params?.ruleTypeCode) qs.set('ruleTypeCode', params.ruleTypeCode);
  const query = qs.toString();
  return api.get<AcademicRule[]>(`/api/v1/academic-rules${query ? `?${query}` : ''}`);
}

export function createAcademicRule(body: {
  ruleTypeCode:    string;
  ruleKey:         string;
  ruleValue:       Record<string, unknown>;
  description?:    string;
  programmeId?:    string;
  appliesToLevel?: number;
  validFrom?:      string;
}): Promise<{ academicRuleId: string } | AcademicRuleProposal> {
  // 201 writes the rule; 202 proposes it for a second person's approval (SME-16).
  return api.post('/api/v1/academic-rules', body);
}

/** SME-16 (BL-467): a proposed rule change, used only once another rules approver approves it. */
export interface AcademicRuleProposal {
  proposalId: string;
  changeKindCode: 'create' | 'update';
  academicRuleId: string | null;
  proposedValue: Record<string, unknown>;
  proposedBy: string;
  proposedAt: string;
  statusCode: 'proposed' | 'approved' | 'rejected';
  decidedBy: string | null;
  decidedAt: string | null;
  decisionNote: string | null;
  appliedRuleId: string | null;
}

export const listAcademicRuleProposals = (statusCode = 'proposed') =>
  api.get<AcademicRuleProposal[]>(`/api/v1/academic-rule-proposals?statusCode=${encodeURIComponent(statusCode)}`);
export const decideAcademicRuleProposal = (proposalId: string, body: { decisionCode: 'approved' | 'rejected'; note?: string }) =>
  api.post<AcademicRuleProposal>(`/api/v1/academic-rule-proposals/${proposalId}/decision`, body);

export function getAcademicRule(academicRuleId: string): Promise<AcademicRule> {
  return api.get<AcademicRule>(`/api/v1/academic-rules/${academicRuleId}`);
}

export function updateAcademicRule(
  academicRuleId: string,
  body: Partial<Pick<AcademicRule, 'ruleKey' | 'description' | 'ruleValue' | 'validTo' | 'appliesToLevel'>>,
): Promise<void> {
  return api.put(`/api/v1/academic-rules/${academicRuleId}`, body);
}

export function deleteAcademicRule(academicRuleId: string): Promise<void> {
  return api.delete(`/api/v1/academic-rules/${academicRuleId}`);
}

export function getAcademicRuleHistory(academicRuleId: string): Promise<AcademicRule[]> {
  return api.get<AcademicRule[]>(`/api/v1/academic-rules/${academicRuleId}/history`);
}
