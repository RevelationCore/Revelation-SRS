import type { EVENT_TYPES } from './index.js';

/**
 * Who may receive each domain event (ADR-040 decision 1.1, BL-596). A new
 * event type that is not classified here fails to compile.
 *
 *   connector  carries no person data (no person, student, enrolment,
 *              registration, application or regulator identifier, and no
 *              personal attribute): an external connector may subscribe.
 *   target     a per-target instruction from an SRS ledger, published with
 *              the target system or the flow as the final subject token
 *              (srs.adjustment.distribution-requested.vle,
 *              srs.delivery.requested.f-sis-vle-01): a connector may
 *              subscribe to its own target's subjects only. The ledger
 *              holds an item about a person whose processing is restricted.
 *   internal   everything else: only first-party SRS modules (wellbeing,
 *              attendance) receive these, as part of the institution's own
 *              record. A connector never does.
 *
 * apps/api/test/architecture/connector-subscriptions.test.ts holds every
 * connector's subscriptions to this, and every connector event's schema to
 * carrying no person identifier.
 */
export type EventAudience = 'connector' | 'target' | 'internal';

export const EVENT_AUDIENCE: Record<keyof typeof EVENT_TYPES, EventAudience> = {
  STUDENT_CREATED: 'internal',
  STUDENT_IDENTITY_UPDATED: 'internal',
  STUDENT_ENROLLED: 'internal',
  STUDENT_STATUS_CHANGED: 'internal',
  STUDENT_RE_ENROLLED: 'internal',
  STUDENT_DISABILITY_DECLARATION_UPDATED: 'internal',
  IDENTITY_VERIFICATION_REQUESTED: 'internal',
  IDENTITY_VERIFICATION_COMPLETED: 'internal',
  ENROLMENT_FEE_LIABILITY_GENERATED: 'internal',
  ENROLMENT_DOWNSTREAM_TRIGGER_CREATED: 'internal',
  ENROLMENT_MODULE_REGISTERED: 'internal',
  ENROLMENT_MODULE_REGISTRATION_WITHDRAWN: 'internal',
  ENROLMENT_MODULE_REGISTRATION_COMPLETED: 'internal',
  ENROLMENT_MODULE_SELECTION_PROPOSAL_SUBMITTED: 'internal',
  ENROLMENT_MODULE_SELECTION_PROPOSAL_DECIDED: 'internal',
  CATALOGUE_PROGRAMME_UPDATED: 'connector',
  CATALOGUE_MODULE_UPDATED: 'connector',
  CATALOGUE_MODULE_RELATIONSHIP_UPDATED: 'connector',
  CATALOGUE_LEARNING_OUTCOME_UPDATED: 'connector',
  ASSESSMENT_MARK_RECEIVED: 'internal',
  ASSESSMENT_MARK_UPDATED: 'internal',
  ASSESSMENT_MODULE_RESULT_CALCULATED: 'internal',
  ASSESSMENT_MODULE_RESULT_RATIFIED: 'internal',
  ADJUSTMENT_APPROVED: 'internal',
  ADJUSTMENT_DISTRIBUTED: 'internal',
  ADJUSTMENT_EXPIRED: 'internal',
  PERSON_MERGED: 'internal',
  PERSON_UNMERGED: 'internal',
  ADJUSTMENT_DISTRIBUTION_REQUESTED: 'target',
  ADJUSTMENT_DISTRIBUTION_WITHDRAWAL_REQUESTED: 'target',
  DELIVERY_REQUESTED: 'target',
  CIRCUMSTANCES_EC_FLAGGED: 'internal',
  CIRCUMSTANCES_EC_UPDATED: 'internal',
  CIRCUMSTANCES_MISCONDUCT_OUTCOME_RECORDED: 'internal',
  GOVERNANCE_EXAM_BOARD_DATA_PACK_READY: 'internal',
  GOVERNANCE_EXAM_BOARD_RATIFIED: 'internal',
  GOVERNANCE_RECORD_LOCKED: 'internal',
  GOVERNANCE_RECORD_AMENDED: 'internal',
  PROGRESSION_DECIDED: 'internal',
  AWARD_CONFERRED: 'internal',
  REGULATORY_UCAS_APPLICATION_RECEIVED: 'internal',
  REGULATORY_UCAS_CONFIRMATION_SENT: 'internal',
  REGULATORY_HESA_RETURN_GENERATED: 'internal',
  REGULATORY_HESA_RETURN_SUBMITTED: 'internal',
  REGULATORY_HESA_ID_ASSIGNED: 'internal',
  REGULATORY_SLC_CONFIRMATION_SENT: 'internal',
  REGULATORY_SLC_NOTIFICATION_RECEIVED: 'internal',
  REGULATORY_UKVI_CAS_REQUESTED: 'internal',
  REGULATORY_UKVI_CAS_ASSIGNED: 'internal',
  REGULATORY_UKVI_ATTENDANCE_SUBMITTED: 'internal',
  REGULATORY_UKVI_VISA_STATUS_UPDATED: 'internal',
  REGULATORY_UKVI_COMPLIANCE_ALERT: 'internal',
  REGULATORY_OFS_EXTRACT_GENERATED: 'internal',
  GOVERNANCE_EXAM_ENTRY_SUBMITTED: 'internal',
  GOVERNANCE_EXAM_SCHEDULE_RECEIVED: 'internal',
  ENGAGEMENT_EXPECTED_EVENT_CREATED: 'internal',
  ENGAGEMENT_OBSERVATION_RECORDED: 'internal',
  ENGAGEMENT_OBSERVATION_CORRECTED: 'internal',
  ENGAGEMENT_ALERT_RAISED: 'internal',
  ENGAGEMENT_ALERT_SUSPENDED: 'internal',
  ENGAGEMENT_INTERVENTION_OPENED: 'internal',
  ENGAGEMENT_INTERVENTION_REVIEWED: 'internal',
  ENGAGEMENT_REFERRAL_CREATED: 'internal',
  ENGAGEMENT_INTERVENTION_CLOSED: 'internal',
  ENGAGEMENT_OUTCOME_RECORDED: 'internal',
  WORKFLOW_TASK_ASSIGNED: 'internal',
  WORKFLOW_TASK_COMPLETED: 'internal',
  WORKFLOW_TASK_ESCALATED: 'internal',
  WORKFLOW_DECISION_RECORDED: 'internal',
  WORKFLOW_COMPLETED: 'internal',
  PRIVACY_RESTRICTION_CHANGED: 'internal',
  PRIVACY_PERSON_ANONYMISED: 'internal',
  CASE_DEADLINE_MISSED: 'internal', // the subject may be a person (ADR-041)
};
