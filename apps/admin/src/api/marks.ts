import type { RuleVersion } from '../components/RuleVersionsPanel.js';

import { api } from './client.js';

export interface Mark {
  markId:                 string;
  moduleRegistrationId:  string;
  assessmentComponentId: string;
  assessmentSubmissionId: string | null;
  attemptNumber:         number;
  rawMark:               number;
  adjustedMark:          number | null;
  penaltyApplied:        boolean;
  penaltyPercent:        number | null;
  locked:                boolean;
  sourceSystem:          string | null;
  actorId:               string;
  validFrom:             string;
  validTo:               string | null;
  recordedAt:            string;
  recordedUntil:         string | null;
  changeReasonCode:      string | null;
  changeNote:            string | null;
}

export interface AssessmentComponent {
  assessmentComponentId: string;
  moduleOfferingId:      string;
  componentTypeCode:     string;
  title:                 string;
  weighting:             number;
  passMarkOverride:      number | null;
  /** Timed length in minutes (exams); null when untimed or not recorded. */
  durationMinutes:       number | null;
  createdAt:             string;
  updatedAt:             string;
}

export interface ModuleResult {
  moduleResultId:       string;
  moduleRegistrationId: string;
  aggregateMark:        number;
  resultCode:           string;
  locked:               boolean;
  calculatedAt:         string;
  ruleVersions:         RuleVersion[];
  validFrom:            string;
  validTo:              string | null;
  recordedAt:           string;
  recordedUntil:        string | null;
}

export function listMarks(moduleRegistrationId: string): Promise<Mark[]> {
  return api.get<Mark[]>(`/api/v1/module-registrations/${moduleRegistrationId}/marks`);
}

export function submitMark(
  moduleRegistrationId: string,
  body: {
    assessmentComponentId: string;
    rawMark:               number;
    attemptNumber?:        number;
    sourceSystem?:         string;
    sourceReference?:      string;
  },
): Promise<{ markId: string }> {
  return api.post(`/api/v1/module-registrations/${moduleRegistrationId}/marks`, body);
}

export function correctMark(
  markId: string,
  body: { rawMark?: number; reasonCode: string; note?: string },
): Promise<void> {
  return api.patch(`/api/v1/marks/${markId}`, body);
}

export function getMarkHistory(markId: string): Promise<Mark[]> {
  return api.get<Mark[]>(`/api/v1/marks/${markId}/history`);
}

export function listComponents(moduleOfferingId: string): Promise<AssessmentComponent[]> {
  return api.get<AssessmentComponent[]>(`/api/v1/module-offerings/${moduleOfferingId}/components`);
}

export function getModuleResult(moduleRegistrationId: string): Promise<ModuleResult> {
  return api.get<ModuleResult>(`/api/v1/module-registrations/${moduleRegistrationId}/result`);
}

export function getModuleResultHistory(moduleRegistrationId: string): Promise<ModuleResult[]> {
  return api.get<ModuleResult[]>(`/api/v1/module-registrations/${moduleRegistrationId}/result/history`);
}

/** Record (or clear) an exam's duration. Allowed after marks exist. */
export function setComponentDuration(moduleOfferingId: string, assessmentComponentId: string, durationMinutes: number | null): Promise<void> {
  return api.patch(`/api/v1/module-offerings/${moduleOfferingId}/components/${assessmentComponentId}`, { durationMinutes });
}

/** Assessment structure (BP-05-001): the API refuses changes other than duration once marks exist, and a total weighting over 100. */
export function createComponent(moduleOfferingId: string, body: {
  componentTypeCode: string; title: string; weighting: number; passMarkOverride?: number; durationMinutes?: number;
}): Promise<{ assessmentComponentId: string }> {
  return api.post(`/api/v1/module-offerings/${moduleOfferingId}/components`, body);
}

export function updateComponent(moduleOfferingId: string, assessmentComponentId: string, body: {
  componentTypeCode?: string; title?: string; weighting?: number; passMarkOverride?: number | null; durationMinutes?: number | null;
}): Promise<void> {
  return api.patch(`/api/v1/module-offerings/${moduleOfferingId}/components/${assessmentComponentId}`, body);
}
