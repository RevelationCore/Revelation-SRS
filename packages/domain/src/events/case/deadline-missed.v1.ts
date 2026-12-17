/**
 * Payload for srs.case.deadline-missed v1.0.0 (ADR-039 decision 3, ADR-041,
 * BL-581): a case deadline passed while still open. Published by the
 * case-deadlines sweep through the event outbox, keyed by the subject. Ids
 * and codes only: the subject may be a person (audience internal, P-30).
 */
export interface CaseDeadlineMissedV1Payload {
  deadlineId:          string;
  /** The business process reference, for example BP-08-004. */
  processId:           string;
  /** case-deadline-type-code */
  deadlineTypeCode:    string;
  statutory:           boolean;
  subjectType:         string;
  subjectId:           string;
  businessCaseId:      string | null;
  dueAt:               string;
  missedAt:            string;
  ownerRoleCode:       string;
  escalatedToRoleCode: string | null;
}
