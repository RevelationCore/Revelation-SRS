/**
 * Every stored deadline, and what acts on it (ADR-039 decision 3 and Guard 2,
 * BL-582). deadline-register.test.ts finds every timestamp or date column
 * whose name looks like a deadline in packages/db/src/schema and
 * modules/<name>/src/db/schema, and fails unless it is here as one of:
 *
 *   swept               something acts when it passes: a case-deadline-type-code
 *                       member, the workflow-escalation sweep, or the
 *                       right-to-study scan
 *   checked-on-request  a window that refuses late requests and needs nothing
 *                       to happen when it closes; `check` names where
 *   display-only        nothing acts yet: `reason`, and the backlog row that
 *                       wires it (this list only shrinks), or a reason nothing
 *                       in the SRS should act (`noActionInSrs`)
 */
export type DeadlineEntry = { column: string } & (
  | { kind: 'swept'; by: string }
  | { kind: 'checked-on-request'; check: string }
  | { kind: 'display-only'; reason: string; backlog: string }
  | { kind: 'display-only'; reason: string; noActionInSrs: true }
);

export const DEADLINE_REGISTER: readonly DeadlineEntry[] = [
  { column: 'case_deadline.due_at', kind: 'swept', by: 'the case-deadlines sweep itself (CaseDeadlineService.sweep)' },
  { column: 'workflow_task.due_at', kind: 'swept', by: 'workflow-escalation (WorkflowEscalationService)' },
  { column: 'module_selection_window.closes_at', kind: 'checked-on-request', check: 'SelectionWindowService.check at submission (D-29)' },
  { column: 'module_selection_window.resubmission_closes_at', kind: 'checked-on-request', check: 'SelectionWindowService.check with resubmission (D-29)' },
  { column: 'support_instalment.due_date', kind: 'display-only', reason: 'the payments system pays on this date from the F-SIS-PAY-01 instruction', noActionInSrs: true },
  { column: 'individual_rights_request.statutory_deadline_date', kind: 'swept', by: 'case-deadline-type-code rights-request-response (BL-288, BL-583)' },
  { column: 'foi_request.statutory_deadline_date', kind: 'swept', by: 'case-deadline-type-code foi-response (BL-583)' },
  { column: 'reenrolment_period.reminder_at', kind: 'swept', by: 'case-deadline-type-code re-registration-reminder (BL-583)' },
  { column: 'reenrolment_period.closes_at', kind: 'swept', by: 'case-deadline-type-code re-registration-close (BL-583)' },
  { column: 'thesis_correction_requirement.deadline_date', kind: 'swept', by: 'case-deadline-type-code thesis-corrections (BL-583)' },
  { column: 'regulatory_collection.submission_deadline', kind: 'swept', by: 'case-deadline-type-code regulatory-submission (BL-294, BL-740)' },
  { column: 'thesis_submission.restriction_review_date', kind: 'display-only', reason: 'review of a thesis access restriction (embargo)', backlog: 'BL-624' },
  { column: 'status_case_condition.due_date', kind: 'swept', by: 'case-deadline-type-code status-case-condition (BL-583)' },
  { column: 'reassessment_plan.due_date', kind: 'swept', by: 'case-deadline-type-code reassessment-due (BL-583)' },
  { column: 'engagement_intervention_case.due_at', kind: 'display-only', reason: 'attendance intervention due date (module schema, ADR-039 decision 4)', backlog: 'BL-622' },
  { column: 'engagement_action.due_at', kind: 'display-only', reason: 'attendance intervention action due date (module schema)', backlog: 'BL-622' },
  { column: 'ec_claim.evidence_deadline', kind: 'display-only', reason: 'EC evidence deadline (wellbeing schema)', backlog: 'BL-585' },
  { column: 'adjustment_case.review_date', kind: 'display-only', reason: "the adviser's review prompt, listed by GET /adjustment-cases/due-for-review (BL-240); by design an adjustment never lapses on a date, only a review outcome ends it (Equality Act 2010 anticipatory duty)", noActionInSrs: true },
  { column: 'intervention_plan.review_date', kind: 'display-only', reason: 'mental-health intervention plan review (wellbeing schema)', backlog: 'BL-585' },
  { column: 'wellbeing_case.retention_due_date', kind: 'display-only', reason: 'wellbeing retention (wellbeing schema)', backlog: 'BL-585' },
];
