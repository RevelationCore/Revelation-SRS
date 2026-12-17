/**
 * Every place an outcome about a person is set without a person deciding it
 * (ADR-040 decision 4 and Guard 3, BL-604), so a no-automated-decision or
 * processing-paused restriction can stop it at one known point.
 *
 *   gated           the site calls AutomatedOutcomeGate.decide before the
 *                   outcome takes effect
 *   not-yet-gated   it does not yet; `backlog` names the row that adds it
 *   not-a-decision  it is not an outcome that takes effect without a person
 *                   (ADR-040 4.2); `reason` says why
 *
 * apps/api/test/architecture/restriction-register.test.ts fails when a file
 * in apps/api/src/platform or modules/<name>/src writes an automatic decision
 * or acts as a system actor without being listed here, when a gated site's
 * file does not call gate.decide, and when the not-yet-gated list grows.
 * `file` is relative to the repository root.
 */
import type { OutcomeFamily } from '@revelation-srs/domain';

export type { OutcomeFamily };

export type AutomatedOutcomeSite = { file: string; site: string } & (
  | { status: 'gated'; siteCode: string; family: OutcomeFamily; kind: 'outcome' | 'calculation'; decisionRoleCode: string }
  | { status: 'not-yet-gated'; family: OutcomeFamily; kind: 'outcome' | 'calculation'; decisionRoleCode: string; backlog: string }
  | { status: 'not-a-decision'; reason: string }
);

const API = 'apps/api/src/platform';

export const AUTOMATED_OUTCOME_REGISTER: readonly AutomatedOutcomeSite[] = [
  {
    file: `${API}/registration-periods/service.ts`, site: 'a registration period closed by the system after its close date (BL-463)',
    status: 'not-a-decision',
    reason: 'Closing marks unconfirmed registrations lapsed and opens a non-registration case for each; nothing about the student changes until people decide that case, the withdrawal by a second person (D-9). It runs only where the tenant has chosen it.',
  },
  {
    file: `${API}/module-selection/service.ts`, site: 'auto-confirmation of a valid module selection proposal',
    status: 'gated', siteCode: 'selection.auto-confirmation', family: 'selection', kind: 'outcome', decisionRoleCode: 'registry-administrator',
  },
  // Calculations held while processing is paused (ADR-040 4.4, BL-615): the site calls gate.calculationHeld.
  {
    file: `${API}/governance/board-service.ts`, site: 'module results, marks and recommendation in the board pack',
    status: 'gated', siteCode: 'assessment.board-pack', family: 'assessment', kind: 'calculation', decisionRoleCode: 'exam-board-chair',
  },
  {
    file: `${API}/progression/progression-service.ts`, site: 'progression calculation',
    status: 'gated', siteCode: 'progression.evaluation', family: 'progression', kind: 'calculation', decisionRoleCode: 'exam-board-chair',
  },
  {
    file: `${API}/progression/award-service.ts`, site: 'classification calculation',
    status: 'gated', siteCode: 'award.classification', family: 'award', kind: 'calculation', decisionRoleCode: 'exam-board-chair',
  },
  {
    file: `${API}/assessment/module-result-service.ts`, site: 'module result recalculated when a mark is entered or corrected',
    status: 'gated', siteCode: 'assessment.module-result', family: 'assessment', kind: 'calculation', decisionRoleCode: 'exam-board-chair',
  },
  // BL-625: the engagement and regulatory families.
  {
    file: `${API}/registration/financial-registration-service.ts`, site: 'financial registration arranged by an SLC tuition-fee-loan confirmation',
    status: 'gated', siteCode: 'registration.slc-tuition-loan', family: 'regulatory', kind: 'outcome', decisionRoleCode: 'finance-administrator',
  },
  {
    file: 'modules/attendance/src/services/engagement-policy-service.ts', site: 'at-risk engagement outcome recorded in core when a policy matches',
    status: 'gated', siteCode: 'engagement.at-risk', family: 'engagement', kind: 'outcome', decisionRoleCode: 'engagement-officer',
  },
  {
    file: `${API}/regulatory/ukvi-service.ts`, site: 'UKVI compliance alerts on an attendance threshold or a curtailed or refused visa',
    status: 'not-a-decision', reason: 'an alert asks a person to act (ADR-040 4.2); sponsor reports are a person\'s decision, independently authorised',
  },
  {
    file: `${API}/registration/right-to-study-service.ts`, site: 'right to study marked recheck-required on a visa status change',
    status: 'not-a-decision', reason: 'puts the check on a worklist for a person to make again (D-17); blocks nothing',
  },
  {
    file: 'modules/wellbeing/src/projections/context-projection.ts', site: 'early-warning alert from a UKVI compliance alert',
    status: 'not-a-decision', reason: 'an alert asks a practitioner to triage it (ADR-040 4.2)',
  },
  {
    file: 'modules/wellbeing/src/srs/deemed-acceptance.ts', site: 'an adjustment deemed accepted when the student has not declined it in time (SME-43, BL-241)',
    status: 'gated', siteCode: 'adjustments.deemed-acceptance', family: 'adjustments', kind: 'outcome', decisionRoleCode: 'adjustment-approver',
  },
  {
    file: `${API}/status-cases/status-case-service.ts`, site: 'a leaver closure opened, with its generated items, when an enrolment ends (BL-230)',
    status: 'not-a-decision', reason: 'opens a worklist for the registry; nothing about the student changes until a person approves the closure, with a second person deciding it',
  },
  {
    file: 'modules/wellbeing/src/routes/admin-retention.ts', site: 'closing wellbeing cases past their retention date',
    status: 'not-a-decision', reason: 'a retention action on a date a person set; held under processing-paused by the module\'s projection (ADR-040 4.7, BL-626)',
  },
  {
    file: `${API}/module-selection/service.ts`, site: 'binding the programme default rule set',
    status: 'not-a-decision', reason: 'applies the programme default rule set to all students; nothing about one person is decided',
  },
  {
    file: `${API}/assessment/mark-service.ts`, site: 'late penalty applied to a mark',
    status: 'gated', siteCode: 'assessment.late-penalty', family: 'assessment', kind: 'outcome', decisionRoleCode: 'module-tutor',
  },
  {
    file: `${API}/adjustments/adjustment-withdrawal-service.ts`, site: 'adjustments ended when the enrolment ends',
    status: 'not-a-decision', reason: 'the consequence of an enrolment end a person decided, by a status case or conferral (ADR-034)',
  },
  {
    file: `${API}/adjustments/task-notices.ts`, site: 'overdue digests for manual task queues',
    status: 'not-a-decision', reason: 'tells a staff team that tasks wait; asks a person to act',
  },
  {
    file: `${API}/platform-controls/review-activities.ts`, site: 'review task escalation on a timer',
    status: 'not-a-decision', reason: 'escalates a review to another person; the decision stays with a person',
  },
  {
    file: `${API}/platform-controls/workflow-bridge-service.ts`, site: 'workflow events recorded by the system',
    status: 'not-a-decision', reason: 'records what a workflow did; sets no outcome',
  },
  {
    file: `${API}/regulatory/exchange-service.ts`, site: 'exchanges recorded by the system',
    status: 'not-a-decision', reason: 'records an exchange; what is sent is in the outbound register',
  },
  {
    file: `${API}/admissions/application-service.ts`, site: 'finding the UCAS registration for an application',
    status: 'not-a-decision', reason: 'looks up configuration; sets no outcome',
  },
  {
    file: `${API}/globalisation/currency-service.ts`, site: 'platform currency defaults',
    status: 'not-a-decision', reason: 'configuration; about no person',
  },
  {
    file: `${API}/globalisation/locale-service.ts`, site: 'platform locale defaults',
    status: 'not-a-decision', reason: 'configuration; about no person',
  },
  {
    file: 'modules/wellbeing/src/projections/person-merge.ts', site: 'applying an identity merge to wellbeing records',
    status: 'not-a-decision', reason: 'the consequence of a merge a person decided (ADR-031)',
  },
  {
    file: 'modules/wellbeing/src/projections/person-anonymised.ts', site: 'applying a core anonymisation to wellbeing records',
    status: 'not-a-decision', reason: 'the consequence of a disposal plan two people approved, after holds and restrictions were checked (BL-291, BL-327)',
  },
  {
    file: 'modules/attendance/src/db/schema/expected-event.ts', site: 'expected engagement events created by the system',
    status: 'not-a-decision', reason: 'records what is expected; sets no outcome',
  },
  {
    file: 'modules/attendance/src/db/schema/alert.ts', site: 'engagement alerts raised by the system',
    status: 'not-a-decision', reason: 'an alert asks a person to act (ADR-040 4.2)',
  },
];
