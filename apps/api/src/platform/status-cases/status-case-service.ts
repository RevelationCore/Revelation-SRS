import { randomUUID } from 'node:crypto';

import {
  academicPeriods,
  casCases,
  enrolmentCurrentSql,
  enrolmentStatusTransitions,
  feeLiabilities,
  moduleOfferings,
  moduleRegistrations,
  modules,
  programmes,
  recognisedCredits,
  statusCaseAssessments,
  statusCaseConditions,
  studentStatusCases,
  ukviComplianceAlerts,
  ukviVisaStatuses,
  type Db,
  type RetrospectiveEffect,
  type RetrospectiveProposal,
  type StatusCaseAssessment,
  type StatusCaseCondition,
  type StudentStatusCase,
  withTenantContext,
} from '@revelation-srs/db';
import { canRecordStatusCaseAdvice, ConflictError, ForbiddenError, NotFoundError, STATUS_CASE_ASSESSOR_ROLES, ValidationError } from '@revelation-srs/domain';
import { and, desc, eq, isNull, ne, sql } from 'drizzle-orm';

import type { BusinessCaseService } from '../cases/business-case-service.js';
import { clockNow } from '../clock.js';
import { dateInZone, endOfDayInZone, startOfDayInZone, tenantTimeZone } from '../calendar/day-boundary.js';
import { addWorkingDaysToDate } from '../calendar/working-days.js';
import type { CaseDeadlineService } from '../cases/case-deadline-service.js';
import type { DecisionNoticeService } from '../decision-notices/decision-notice-service.js';
import type { EnrolmentService } from '../enrolment/service.js';
import { type EnrolmentSubject, subjectsForEnrolments } from '../enrolment/subjects.js';
import { deterministicUuid } from '../platform-controls/governed-review.js';
import type { RulesEngine } from '../rules-engine/engine.js';
import type { ValueSetService } from '../value-sets/service.js';
import { readTenantSettings } from '../settings/tenant-settings.js';

import { decisionKindPhrase, nonRegistrationNotice, type NonRegistrationNoticeFacts, type NoticeCaseType, statusCaseNotice } from './status-case-notice.js';

type Uuid = `${string}-${string}-${string}-${string}-${string}`;

export type StatusCaseType = 'interruption' | 'suspension' | 'return' | 'withdrawal' | 'transfer' | 'leaver-closure' | 'reinstatement';

const PROCESS_ID: Record<StatusCaseType, string> = {
  interruption: 'BP-02-007',
  suspension: 'BP-02-007',
  return: 'BP-02-008',
  withdrawal: 'BP-02-009',
  transfer: 'BP-02-006',
  'leaver-closure': 'BP-02-012',
  // F11 (BL-222): reversing a withdrawal is part of the withdrawal process.
  reinstatement: 'BP-02-009',
};

/** Enrolment statuses each case type may start from. */
const STARTS_FROM: Record<StatusCaseType, string[]> = {
  interruption: ['enrolled'],
  suspension: ['enrolled'],
  return: ['intermitting', 'suspended'],
  withdrawal: ['pre-registration', 'enrolled', 'intermitting', 'suspended'],
  transfer: ['enrolled'],
  'leaver-closure': ['withdrawn', 'graduated'],
  reinstatement: ['withdrawn'],
};

/** Enrolment status an approval moves to (transfer and closure keep it). */
/** BL-215: the changes that end attendance, which record the last date of attendance. */
const LEAVING: StatusCaseType[] = ['withdrawal', 'interruption', 'suspension'];

const TARGET_STATUS: Partial<Record<StatusCaseType, 'intermitting' | 'suspended' | 'enrolled' | 'withdrawn'>> = {
  interruption: 'intermitting',
  suspension: 'suspended',
  return: 'enrolled',
  withdrawal: 'withdrawn',
  reinstatement: 'enrolled',
};

/** Case types a student may request for themselves; the others are institutional. */
/** Changes a student may ever ask for, in display order; which besides withdrawal is the institution's setting (SME-67, BL-187). */
const STUDENT_REQUEST_ORDER: StatusCaseType[] = ['interruption', 'return', 'withdrawal', 'transfer'];

export interface OpenStatusCaseInput {
  caseTypeCode: StatusCaseType;
  initiatedByCode: 'student' | 'institution';
  reasonCategoryCode?: string;
  requestedEffectiveDate: string;
  expectedReturnDate?: string;
  /** BL-215: the last date the student attended, if known when the case is opened; on or before the requested effective date. */
  lastAttendanceDate?: string;
  destinationProgrammeId?: string;
  destinationModeOfStudyCode?: string;
  /** Reduced-intensity study as a transfer (Phase 4 D-31): percentage of full time. */
  destinationStudyIntensityPercent?: number;
  relatedCaseId?: string;
  institutionalOutcomeRef?: string;
  /** BL-230: opened by the system on a withdrawal or graduation, not by a person. */
  openedAutomatically?: boolean;
}

/** BL-230 (BP-02-012 F3): a withdrawn or graduated enrolment and its closure, for the ageing view. */
export interface UnclosedLeaverDto {
  enrolmentId: string;
  personId: string;
  statusCode: 'withdrawn' | 'graduated';
  endedOn: string | null;
  daysSinceEnd: number | null;
  closureCaseId: string | null;
  openItems: number;
}

/** The system actor that opens leaver closures and generates their items. */
export const LEAVER_CLOSURE_ACTOR = 'system:leaver-closure';

export interface StatusCaseConditionDto {
  conditionId: string;
  statusCaseId: string;
  conditionTypeCode: string;
  description: string;
  dueDate: string | null;
  statusCode: string;
  evidenceRef: string | null;
  resolvedBy: string | null;
  resolvedAt: Date | null;
  resolutionNote: string | null;
  /** BL-230: the role that owns the item; whether a person added it or it was generated from the record. */
  ownerRoleCode: string | null;
  sourceCode: string;
}

export interface StatusCaseAssessmentDto {
  assessmentId: string;
  assessorRoleCode: string;
  outcomeCode: string;
  note: string | null;
  assessedBy: string;
  assessedAt: Date;
}

export interface StatusCaseRequestOptions {
  enrolmentStatusCode: string;
  requestableTypes: StatusCaseType[];
  openCaseId: string | null;
  returnFrom: {
    statusCaseId: string; caseTypeCode: string; approvedEffectiveDate: string | null; approvedReturnDate: string | null;
    outstandingConditions: StatusCaseConditionDto[];
  } | null;
  /** Only whether the student is on a Student visa, never visa details (ADR-017). */
  sponsored: boolean;
}

export interface StatusCaseDto {
  statusCaseId: string;
  businessCaseId: string;
  enrolmentId: string;
  personId: string;
  caseTypeCode: string;
  initiatedByCode: string;
  reasonCategoryCode: string | null;
  requestedEffectiveDate: string;
  expectedReturnDate: string | null;
  destinationProgrammeId: string | null;
  destinationModeOfStudyCode: string | null;
  destinationStudyIntensityPercent: number | null;
  /** For a transfer: what it changes (D-31). */
  transferKinds: Array<'programme' | 'mode' | 'intensity'>;
  /** Advice for the decider, such as an SLC intensity floor (D-31). */
  warnings: string[];
  /** Credit mapped to the destination by this transfer (D-32). */
  creditMappings: Array<{ recognisedCreditId: string; moduleId: string | null; creditValue: number; statusCode: string; sourceDescription: string }>;
  relatedCaseId: string | null;
  institutionalOutcomeRef: string | null;
  statusCode: string;
  decidedBy: string | null;
  decidedAt: Date | null;
  decisionReason: string | null;
  /** SME-72: the reason written for the student, shown in their notice; decisionReason is for staff only. */
  studentReason: string | null;
  approvedEffectiveDate: string | null;
  /** ADR-037 item 6: set when an approved change was rescinded before it took effect. */
  rescindedAt: Date | null;
  rescindedBy: string | null;
  rescindReason: string | null;
  /** BL-216: an approval dated beyond the retrospective limit, waiting for (or confirmed by) a second person. */
  retrospectiveReasonCode: string | null;
  retrospectiveProposedBy: string | null;
  retrospectiveProposedAt: Date | null;
  retrospectiveProposal: RetrospectiveProposal | null;
  retrospectiveConfirmedBy: string | null;
  retrospectiveConfirmedAt: Date | null;
  /** Who may confirm a held back-dated approval here (statusCase.retrospectiveConfirmerRoles). */
  retrospectiveConfirmerRoles: string[];
  /**
   * SME-80 (BL-732): for an open case a sponsored student would need a UKVI
   * report for, the default date the report clock starts if it were decided
   * today, and the date the case was opened (an effective date before it
   * needs the awareness date recorded). Null for other cases.
   */
  ukviAwareness: { defaultDate: string; openedOn: string } | null;
  approvedReturnDate: string | null;
  /** BL-215: the last date of attendance given when the case was opened. */
  requestedLastAttendanceDate: string | null;
  /** BL-215: the last date of attendance an approved withdrawal, interruption or suspension recorded. */
  approvedLastAttendanceDate: string | null;
  /** BL-218: the expected end date an approved return or transfer set. */
  approvedExpectedEndDate: string | null;
  enrolmentStatusTransitionId: string | null;
  createdBy: string;
  createdAt: Date;
  /** BL-230: opened by the system on a withdrawal or graduation. */
  openedAutomatically: boolean;
  assessments: StatusCaseAssessmentDto[];
  conditions: StatusCaseConditionDto[];
  /** For a return: the open conditions of the interruption it ends. */
  outstandingReturnConditions: StatusCaseConditionDto[];
}

/**
 * Governed changes to a student's study status (BPR-D04). The enrolment
 * changes only when a case is approved, and the approval applies the change
 * first: if the change is refused the case stays open.
 */
/** Changes a sponsor must report to UKVI for a sponsored student. */
/** ADR-037 item 4: how far ahead a change may be dated, unless statusCase.futureLimitDays says otherwise (A-88). */
export const DEFAULT_FUTURE_LIMIT_DAYS = 366;
/** SME-30 (A-81): how far back a change may be dated before it needs a reason code and a second person, unless statusCase.retrospectiveLimitDays says otherwise. */
export const DEFAULT_RETROSPECTIVE_LIMIT_DAYS = 30;

/**
 * The non-registration case decision a withdrawal follows (BP-02-011), whose
 * notice has a fixed reason (SME-72 (b)), or null for any other case.
 */
function nonRegistrationDecisionId(c: { reasonCategoryCode: string | null; institutionalOutcomeRef: string | null }): string | null {
  const ref = c.institutionalOutcomeRef;
  return c.reasonCategoryCode === 'non-registration' && ref?.startsWith('case-decision:') ? ref.slice('case-decision:'.length) : null;
}

const SPONSOR_REPORTABLE: StatusCaseType[] = ['interruption', 'suspension', 'withdrawal', 'transfer'];

/**
 * BL-213 (pre-review BP-02 F2): the UKVI report an approved change needs for
 * a sponsored student, due 10 working days after the decision (Doc 2
 * reporting duties). A break of study whose approved return is within 60
 * days, with sponsorship kept, needs none and is recorded as such.
 */
export const UKVI_REPORT_WORKING_DAYS = 10;
export const UKVI_SHORT_BREAK_DAYS = 60;
const UKVI_REPORT_TYPE: Partial<Record<StatusCaseType, string>> = {
  withdrawal: 'withdrawal', transfer: 'change-of-course', interruption: 'deferral', suspension: 'deferral',
};

/**
 * SME-80: the default date the institution knew of a sponsored student's
 * change. A student's own withdrawal is known when they asked (Doc 2 table
 * 7.5 row g); anything else when it is decided (rows f and i).
 */
export function defaultSponsorAwareOn(type: StatusCaseType, initiatedByCode: string, openedOn: string, decidedOn: string): string {
  return type === 'withdrawal' && initiatedByCode === 'student' ? openedOn : decidedOn;
}

export function ukviReportNeeded(type: StatusCaseType, effectiveDate: string, returnDate: string | null): boolean {
  if (type !== 'interruption' && type !== 'suspension') return true;
  if (!returnDate) return true;
  const days = (Date.parse(`${returnDate}T00:00:00Z`) - Date.parse(`${effectiveDate}T00:00:00Z`)) / 86_400_000;
  return days > UKVI_SHORT_BREAK_DAYS;
}

/**
 * Whether the enrolment is sponsored on a Student visa: it has a UKVI visa
 * status or a CAS record. Only this yes/no leaves the compliance area
 * (minimum necessary data, ADR-017, ADR-022).
 */
export async function isSponsoredEnrolment(db: Db, tenantId: string, enrolmentId: string): Promise<boolean> {
  return withTenantContext(db, tenantId, async (tx) => {
    const id = enrolmentId as Uuid;
    const t = tenantId as Uuid;
    const [visa] = await tx.select({ id: ukviVisaStatuses.id }).from(ukviVisaStatuses)
      .where(and(eq(ukviVisaStatuses.tenantId, t), eq(ukviVisaStatuses.enrolmentId, id))).limit(1);
    if (visa) return true;
    // A CAS case is the one CAS record (D-16); a withdrawn one never sponsored the student.
    const [cas] = await tx.select({ id: casCases.id }).from(casCases).where(and(
      eq(casCases.tenantId, t), eq(casCases.enrolmentId, id), isNull(casCases.recordedUntil), ne(casCases.statusCode, 'withdrawn'),
    )).limit(1);
    return Boolean(cas);
  });
}

/** What the status-case service needs to send decision notices (BL-223). */
export interface StatusCaseNoticeWiring {
  service: Pick<DecisionNoticeService, 'notify'>;
  /** The facts for a withdrawal that follows a non-registration case decision, or null if the decision is not one. */
  nonRegistrationFacts: (tenantId: string, caseDecisionId: string) => Promise<NonRegistrationNoticeFacts | null>;
  warn: (context: Record<string, unknown>, message: string) => void;
}

export class StatusCaseService {
  constructor(
    private readonly db: Db,
    private readonly valueSets: ValueSetService,
    private readonly enrolments: EnrolmentService,
    private readonly businessCases: BusinessCaseService,
    private readonly rules?: RulesEngine,
  ) {}

  #deadlines: CaseDeadlineService | null = null;

  /** Dated return conditions are registry deadlines, swept (ADR-039, BL-583). */
  useCaseDeadlines(deadlines: CaseDeadlineService): void {
    this.#deadlines = deadlines;
  }

  #notices: StatusCaseNoticeWiring | null = null;

  /**
   * BL-223 (SME-72): tell the student when a status case is decided. The
   * non-registration facts come from the non-registration service, which
   * itself depends on this one.
   */
  useDecisionNotices(notices: StatusCaseNoticeWiring): void {
    this.#notices = notices;
  }

  async openCase(tenantId: string, enrolmentId: string, input: OpenStatusCaseInput, actorId: string): Promise<StatusCaseDto> {
    await this.#code(tenantId, 'student_status_case', 'case_type_code', input.caseTypeCode);
    await this.#code(tenantId, 'student_status_case', 'initiated_by_code', input.initiatedByCode);
    if (input.reasonCategoryCode) await this.#code(tenantId, 'student_status_case', 'reason_category_code', input.reasonCategoryCode);

    const enrolment = await this.enrolments.getEnrolment(enrolmentId, tenantId);
    if (!enrolment) throw new NotFoundError('Enrolment', enrolmentId);
    const type = input.caseTypeCode;
    // BL-230: a leaver closure may already have opened itself; opening one by hand gives that case.
    if (type === 'leaver-closure') {
      const existing = await this.#openClosure(tenantId, enrolmentId);
      if (existing) return this.getCase(tenantId, existing);
    }
    if (!STARTS_FROM[type].includes(enrolment.statusCode)) {
      throw new ValidationError(`A ${type} case cannot start from an enrolment that is ${enrolment.statusCode}`);
    }
    if (type === 'interruption' && !input.expectedReturnDate) {
      throw new ValidationError('An interruption needs an expected return date (BP-02-007 BR-1: time-bound)');
    }
    if (input.lastAttendanceDate && !LEAVING.includes(type)) {
      throw new ValidationError('A last date of attendance is recorded only for a withdrawal, interruption or suspension');
    }
    if (input.lastAttendanceDate && input.lastAttendanceDate > input.requestedEffectiveDate) {
      throw new ValidationError('The last date of attendance cannot be after the requested effective date');
    }
    if (input.expectedReturnDate && input.expectedReturnDate <= input.requestedEffectiveDate) {
      throw new ValidationError('The expected return date must be after the effective date');
    }
    if (type === 'suspension' && input.initiatedByCode !== 'institution') {
      throw new ValidationError('A required suspension is initiated by the institution');
    }
    // F11 (BL-222): only the institution reverses a withdrawal, on an appeal, OIA or correction outcome.
    if (type === 'reinstatement') {
      if (input.initiatedByCode !== 'institution') throw new ValidationError('A reinstatement is opened by the institution, on an appeal, complaint or correction outcome');
      if (!input.institutionalOutcomeRef) throw new ValidationError('A reinstatement must reference the appeal, complaint or correction outcome that overturned the withdrawal');
    }
    if ((type === 'suspension' || (type === 'withdrawal' && input.initiatedByCode === 'institution')) && !input.institutionalOutcomeRef) {
      throw new ValidationError('An institutional suspension or withdrawal must reference the authorising process outcome');
    }
    if (type === 'transfer') {
      if (!input.destinationProgrammeId && !input.destinationModeOfStudyCode && input.destinationStudyIntensityPercent == null) {
        throw new ValidationError('A transfer needs a destination programme, mode of study or study intensity');
      }
      if (input.destinationStudyIntensityPercent != null && (!Number.isInteger(input.destinationStudyIntensityPercent) || input.destinationStudyIntensityPercent < 1 || input.destinationStudyIntensityPercent > 100)) {
        throw new ValidationError('Study intensity must be a whole percentage from 1 to 100');
      }
      if (input.destinationProgrammeId) await this.#requireProgramme(tenantId, input.destinationProgrammeId);
      if (input.destinationModeOfStudyCode) await this.#code(tenantId, 'enrolment', 'mode_of_study_code', input.destinationModeOfStudyCode);
    }

    let relatedCaseId = input.relatedCaseId ?? null;
    if (type === 'return') {
      const related = relatedCaseId
        ? await this.#row(tenantId, relatedCaseId)
        : await this.#latestApprovedBreak(tenantId, enrolmentId);
      if (!related || related.enrolmentId !== enrolmentId || !['interruption', 'suspension'].includes(related.caseTypeCode) || related.statusCode !== 'approved') {
        throw new ValidationError('A return must follow an approved interruption or suspension of this enrolment');
      }
      relatedCaseId = related.id;
    }

    const businessCaseId = await this.businessCases.openCase(tenantId, {
      subjectType: 'enrolment', subjectId: enrolmentId, processId: PROCESS_ID[type], statusCode: 'open', ownerId: actorId,
    }, actorId);

    const id = randomUUID();
    try {
      await withTenantContext(this.db, tenantId, (tx) => tx.insert(studentStatusCases).values({
        id: id,
        tenantId: tenantId as Uuid,
        businessCaseId: businessCaseId as Uuid,
        enrolmentId: enrolmentId as Uuid,
        personId: enrolment.personId as Uuid,
        caseTypeCode: type,
        initiatedByCode: input.initiatedByCode,
        reasonCategoryCode: input.reasonCategoryCode ?? null,
        requestedEffectiveDate: input.requestedEffectiveDate,
        expectedReturnDate: input.expectedReturnDate ?? null,
        requestedLastAttendanceDate: input.lastAttendanceDate ?? null,
        destinationProgrammeId: (input.destinationProgrammeId ?? null) as Uuid | null,
        destinationModeOfStudyCode: input.destinationModeOfStudyCode ?? null,
        destinationStudyIntensityPercent: input.destinationStudyIntensityPercent ?? null,
        relatedCaseId: relatedCaseId as Uuid | null,
        institutionalOutcomeRef: input.institutionalOutcomeRef ?? null,
        createdBy: actorId,
        openedAutomatically: input.openedAutomatically === true,
      }));
    } catch (error) {
      if (isUniqueViolation(error)) {
        const raced = type === 'leaver-closure' ? await this.#openClosure(tenantId, enrolmentId) : null;
        if (raced) return this.getCase(tenantId, raced);
        throw new ConflictError('This enrolment already has an open status case');
      }
      throw error;
    }
    if (type === 'leaver-closure') await this.generateClosureItems(tenantId, id);
    return this.getCase(tenantId, id);
  }

  async #openClosure(tenantId: string, enrolmentId: string): Promise<string | null> {
    const [open] = await withTenantContext(this.db, tenantId, (tx) => tx.select({ id: studentStatusCases.id }).from(studentStatusCases).where(and(
      eq(studentStatusCases.tenantId, tenantId as Uuid), eq(studentStatusCases.enrolmentId, enrolmentId as Uuid),
      eq(studentStatusCases.caseTypeCode, 'leaver-closure'), eq(studentStatusCases.statusCode, 'requested'),
    )).limit(1));
    return open?.id ?? null;
  }

  /**
   * BL-230 (BP-02-012 F3): open the leaver closure of a withdrawn or graduated
   * enrolment that has none. Idempotent: an enrolment that has ever had a
   * closure (open, approved or withdrawn by staff) is left alone, as is one
   * whose ending is still future-dated. Runs after the status change takes
   * effect (for latency) and in the worker loop (the guarantee).
   */
  async openLeaverClosure(tenantId: string, enrolmentId: string): Promise<StatusCaseDto | null> {
    const enrolment = await this.enrolments.getEnrolment(enrolmentId, tenantId);
    if (!enrolment || !STARTS_FROM['leaver-closure'].includes(enrolment.statusCode)) return null;
    const [any] = await withTenantContext(this.db, tenantId, (tx) => tx.select({ id: studentStatusCases.id }).from(studentStatusCases).where(and(
      eq(studentStatusCases.tenantId, tenantId as Uuid), eq(studentStatusCases.enrolmentId, enrolmentId as Uuid),
      eq(studentStatusCases.caseTypeCode, 'leaver-closure'),
    )).limit(1));
    if (any) return null;
    const timeZone = await tenantTimeZone(this.db, tenantId);
    return this.openCase(tenantId, enrolmentId, {
      caseTypeCode: 'leaver-closure', initiatedByCode: 'institution',
      requestedEffectiveDate: enrolment.actualEndDate ?? dateInZone(clockNow(), timeZone),
      openedAutomatically: true,
    }, LEAVER_CLOSURE_ACTOR);
  }

  /**
   * The worker's sweep: every enrolment that ended through a recorded status
   * change and has no leaver closure gets one. An enrolment loaded already
   * ended (a migrated leaver) has no transition and is left for the registry,
   * who see it in the ageing view.
   */
  async openMissingLeaverClosures(tenantId: string): Promise<number> {
    const due = await withTenantContext(this.db, tenantId, (tx) => tx.execute(sql`
      SELECT e.id::text AS enrolment_id
      FROM enrolment e
      WHERE e.tenant_id = ${tenantId}::uuid AND ${enrolmentCurrentSql('e')}
        AND e.status_code IN ('withdrawn', 'graduated') AND e.valid_from <= now()
        AND EXISTS (SELECT 1 FROM enrolment_status_transition t
                    WHERE t.tenant_id = e.tenant_id AND t.enrolment_id = e.id AND t.to_status_code = e.status_code)
        AND NOT EXISTS (SELECT 1 FROM student_status_case c
                        WHERE c.tenant_id = e.tenant_id AND c.enrolment_id = e.id AND c.case_type_code = 'leaver-closure')`)) as unknown as Array<{ enrolment_id: string }>;
    let opened = 0;
    for (const { enrolment_id } of [...due]) {
      if (await this.openLeaverClosure(tenantId, enrolment_id)) opened += 1;
    }
    return opened;
  }

  /**
   * BL-230 (BP-02-012 F3): withdrawn and graduated enrolments whose closure
   * is not approved, oldest ending first, with the open closure and how many
   * of its items are still open.
   */
  async listUnclosedLeavers(tenantId: string): Promise<UnclosedLeaverDto[]> {
    const rows = await withTenantContext(this.db, tenantId, (tx) => tx.execute(sql`
      SELECT e.id::text AS enrolment_id, e.person_id::text AS person_id, e.status_code, e.actual_end_date::text AS ended_on,
             (current_date - e.actual_end_date) AS days_since_end,
             c.id::text AS closure_case_id,
             (SELECT count(*)::int FROM status_case_condition sc WHERE sc.status_case_id = c.id AND sc.status_code = 'open') AS open_items
      FROM enrolment e
      LEFT JOIN student_status_case c ON c.tenant_id = e.tenant_id AND c.enrolment_id = e.id
        AND c.case_type_code = 'leaver-closure' AND c.status_code = 'requested'
      WHERE e.tenant_id = ${tenantId}::uuid AND ${enrolmentCurrentSql('e')}
        AND e.status_code IN ('withdrawn', 'graduated') AND e.valid_from <= now()
        AND NOT EXISTS (SELECT 1 FROM student_status_case a
                        WHERE a.tenant_id = e.tenant_id AND a.enrolment_id = e.id AND a.case_type_code = 'leaver-closure' AND a.status_code = 'approved')
      ORDER BY e.actual_end_date ASC NULLS FIRST, e.id
      LIMIT 500`)) as unknown as Array<{ enrolment_id: string; person_id: string; status_code: 'withdrawn' | 'graduated'; ended_on: string | null; days_since_end: number | null; closure_case_id: string | null; open_items: number | null }>;
    return [...rows].map((r) => ({
      enrolmentId: r.enrolment_id, personId: r.person_id, statusCode: r.status_code, endedOn: r.ended_on,
      daysSinceEnd: r.days_since_end === null ? null : Number(r.days_since_end), closureCaseId: r.closure_case_id, openItems: r.open_items ?? 0,
    }));
  }

  /**
   * BL-230 (BP-02-012 F4, F11): the closure worklist, generated from what the
   * record holds, each item with an owning role. Each is generated once (by
   * its source), so running again adds only what has appeared since. The
   * registry adds anything else by hand.
   */
  async generateClosureItems(tenantId: string, statusCaseId: string): Promise<number> {
    const row = await this.#row(tenantId, statusCaseId);
    if (!row || row.caseTypeCode !== 'leaver-closure' || row.statusCode !== 'requested') return 0;
    const enrolment = await this.enrolments.getEnrolment(row.enrolmentId, tenantId);
    if (!enrolment) return 0;
    const graduated = enrolment.statusCode === 'graduated';
    const items: Array<{ sourceRef: string; conditionTypeCode: string; ownerRoleCode: string; description: string }> = [];

    if (enrolment.fundingSourceCode === 'slc') {
      items.push({ sourceRef: 'funding:slc', conditionTypeCode: 'funding-notification', ownerRoleCode: 'registry-administrator',
        description: graduated
          ? 'Confirm the Student Loans Company has the course completion'
          : 'Confirm the Student Loans Company has the change of circumstances and the last date of attendance' });
    }
    if (await isSponsoredEnrolment(this.db, tenantId, row.enrolmentId)) {
      items.push({ sourceRef: 'sponsorship', conditionTypeCode: 'sponsor-clearance', ownerRoleCode: 'regulatory-officer',
        description: 'Report the end of sponsorship to UKVI and close the sponsorship record' });
    }
    const facts = await withTenantContext(this.db, tenantId, async (tx) => ({
      fees: [...await tx.execute(sql`SELECT count(*)::int AS n FROM fee_liability WHERE tenant_id = ${tenantId}::uuid AND enrolment_id = ${row.enrolmentId}::uuid`)] as unknown as Array<{ n: number }>,
      cases: [...await tx.execute(sql`
        SELECT id::text AS id, case_type_code, reference FROM post_ratification_case
        WHERE tenant_id = ${tenantId}::uuid AND enrolment_id = ${row.enrolmentId}::uuid
          AND recorded_until IS NULL AND valid_to IS NULL AND status_code IN ('open', 'submitted', 'under-review')`)] as unknown as Array<{ id: string; case_type_code: string; reference: string | null }>,
      awards: [...await tx.execute(sql`
        SELECT id::text AS id FROM award_recommendation
        WHERE tenant_id = ${tenantId}::uuid AND enrolment_id = ${row.enrolmentId}::uuid AND status_code = 'recommended'`)] as unknown as Array<{ id: string }>,
      deliveries: [...await tx.execute(sql`
        SELECT count(*)::int AS n FROM delivery_item
        WHERE tenant_id = ${tenantId}::uuid AND person_id = ${row.personId}::uuid AND status_code IN ('pending', 'held', 'failed')`)] as unknown as Array<{ n: number }>,
    }));
    if ((facts.fees[0]?.n ?? 0) > 0) {
      items.push({ sourceRef: 'fee-liability', conditionTypeCode: 'fee-clearance', ownerRoleCode: 'finance-administrator',
        description: 'Finance records the final fee liability and any balance owed or refunded' });
    }
    for (const c of facts.cases) {
      items.push({ sourceRef: `post-ratification-case:${c.id}`, conditionTypeCode: 'open-case', ownerRoleCode: 'registry-administrator',
        description: `The ${c.case_type_code === 'appeal' ? 'appeal' : 'correction'}${c.reference ? ` ${c.reference}` : ''} is still open` });
    }
    for (const a of facts.awards) {
      items.push({ sourceRef: `award-recommendation:${a.id}`, conditionTypeCode: 'pending-award', ownerRoleCode: 'registry-administrator',
        description: graduated ? 'An award the board recommended is not yet conferred' : 'An exit award the board recommended is not yet conferred' });
    }
    items.push({ sourceRef: 'final-documents', conditionTypeCode: 'final-documents', ownerRoleCode: 'registry-administrator',
      description: graduated ? 'Issue the final transcript and award certificate' : 'Issue a transcript of the credit achieved' });
    const pending = facts.deliveries[0]?.n ?? 0;
    if (pending > 0) {
      items.push({ sourceRef: 'delivery', conditionTypeCode: 'downstream-delivery', ownerRoleCode: 'registry-administrator',
        description: `${pending} ${pending === 1 ? 'hand-off' : 'hand-offs'} to other systems not yet confirmed` });
    }

    const added = await withTenantContext(this.db, tenantId, (tx) => tx.insert(statusCaseConditions).values(items.map((i) => ({
      tenantId: tenantId as Uuid, statusCaseId: row.id, conditionTypeCode: i.conditionTypeCode, description: i.description,
      ownerRoleCode: i.ownerRoleCode, sourceCode: 'generated', sourceRef: i.sourceRef, createdBy: LEAVER_CLOSURE_ACTOR,
    }))).onConflictDoNothing().returning({ id: statusCaseConditions.id }));
    return added.length;
  }

  async getCase(tenantId: string, statusCaseId: string): Promise<StatusCaseDto> {
    const row = await this.#row(tenantId, statusCaseId);
    if (!row) throw new NotFoundError('StudentStatusCase', statusCaseId);
    return this.#dto(tenantId, row);
  }

  async listForEnrolment(tenantId: string, enrolmentId: string): Promise<StatusCaseDto[]> {
    const rows = await withTenantContext(this.db, tenantId, (tx) => tx.select().from(studentStatusCases)
      .where(and(eq(studentStatusCases.tenantId, tenantId as Uuid), eq(studentStatusCases.enrolmentId, enrolmentId as Uuid)))
      .orderBy(desc(studentStatusCases.createdAt)));
    return Promise.all(rows.map((r) => this.#dto(tenantId, r)));
  }

  /**
   * What can be requested on an enrolment now (D-2): the case types its status
   * allows (only the student-requestable ones for a student), whether a case is
   * already open, the approved break a return would end (with its open
   * conditions), and whether the student is sponsored. The portal shows only
   * these, so the rules live here rather than in each client.
   */
  /**
   * The changes a student may ask for themselves: always withdrawal, and the
   * others the institution allows (statusCase.studentRequestTypes, SME-67).
   */
  async studentRequestableTypes(tenantId: string): Promise<StatusCaseType[]> {
    const allowed = (await readTenantSettings(this.db, tenantId)).value<StatusCaseType[]>('statusCase.studentRequestTypes');
    return STUDENT_REQUEST_ORDER.filter((t) => t === 'withdrawal' || allowed.includes(t));
  }

  async requestOptions(tenantId: string, enrolmentId: string, forStudent: boolean): Promise<StatusCaseRequestOptions> {
    const enrolment = await this.enrolments.getEnrolment(enrolmentId, tenantId);
    if (!enrolment) throw new NotFoundError('Enrolment', enrolmentId);
    const cases = await this.listForEnrolment(tenantId, enrolmentId);
    const open = cases.find((c) => c.statusCode === 'requested') ?? null;
    const lastBreak = await this.#latestApprovedBreak(tenantId, enrolmentId);
    const returnable = lastBreak && (!forStudent || lastBreak.caseTypeCode === 'interruption') ? lastBreak : null;
    const candidates = (forStudent ? await this.studentRequestableTypes(tenantId) : (Object.keys(STARTS_FROM) as StatusCaseType[]))
      .filter((t) => STARTS_FROM[t].includes(enrolment.statusCode))
      .filter((t) => t !== 'return' || returnable !== null);
    return {
      enrolmentStatusCode: enrolment.statusCode,
      requestableTypes: open ? [] : candidates,
      openCaseId: open?.statusCaseId ?? null,
      returnFrom: returnable ? {
        statusCaseId: returnable.id, caseTypeCode: returnable.caseTypeCode,
        approvedEffectiveDate: returnable.approvedEffectiveDate, approvedReturnDate: returnable.approvedReturnDate,
        outstandingConditions: (await this.#conditions(tenantId, returnable.id)).filter((c) => c.statusCode === 'open'),
      } : null,
      sponsored: await isSponsoredEnrolment(this.db, tenantId, enrolmentId),
    };
  }

  /** Who each enrolment's case is about, for worklist readers without student-record access. */
  async subjects(tenantId: string, enrolmentIds: string[]): Promise<Map<string, EnrolmentSubject>> {
    return withTenantContext(this.db, tenantId, (tx) => subjectsForEnrolments(tx, tenantId, enrolmentIds));
  }

  /** Worklist: cases awaiting a decision, oldest first. */
  async listOpen(tenantId: string): Promise<StatusCaseDto[]> {
    const rows = await withTenantContext(this.db, tenantId, (tx) => tx.select().from(studentStatusCases)
      .where(and(eq(studentStatusCases.tenantId, tenantId as Uuid), eq(studentStatusCases.statusCode, 'requested')))
      .orderBy(studentStatusCases.createdAt));
    return Promise.all(rows.map((r) => this.#dto(tenantId, r)));
  }

  async addAssessment(tenantId: string, statusCaseId: string, input: { assessorRoleCode: string; outcomeCode: string; note?: string }, actorId: string, actorRoles: readonly string[]): Promise<StatusCaseDto> {
    const row = await this.#requireOpen(tenantId, statusCaseId);
    await this.#code(tenantId, 'status_case_assessment', 'assessor_role_code', input.assessorRoleCode);
    // BL-220: advice under a bound assessor code needs that code's role.
    if (!canRecordStatusCaseAdvice(actorRoles, input.assessorRoleCode)) {
      throw new ForbiddenError(`Advice as '${input.assessorRoleCode}' is recorded by a ${STATUS_CASE_ASSESSOR_ROLES[input.assessorRoleCode]!.join(' or ')}`);
    }
    await this.#code(tenantId, 'status_case_assessment', 'outcome_code', input.outcomeCode);
    await withTenantContext(this.db, tenantId, (tx) => tx.insert(statusCaseAssessments).values({
      tenantId: tenantId as Uuid, statusCaseId: row.id, assessorRoleCode: input.assessorRoleCode,
      outcomeCode: input.outcomeCode, note: input.note ?? null, assessedBy: actorId,
    }));
    return this.getCase(tenantId, statusCaseId);
  }

  /** Conditions can be set while the case is open or as part of an approval (e.g. return conditions). */
  async addCondition(tenantId: string, statusCaseId: string, input: { conditionTypeCode: string; description: string; dueDate?: string; ownerRoleCode?: string }, actorId: string): Promise<StatusCaseDto> {
    const row = await this.#row(tenantId, statusCaseId);
    if (!row) throw new NotFoundError('StudentStatusCase', statusCaseId);
    if (!['requested', 'approved'].includes(row.statusCode)) {
      throw new ConflictError(`Conditions cannot be added to a ${row.statusCode} case`);
    }
    await this.#code(tenantId, 'status_case_condition', 'condition_type_code', input.conditionTypeCode);
    if (input.ownerRoleCode) await this.#code(tenantId, 'status_case_condition', 'owner_role_code', input.ownerRoleCode);
    await withTenantContext(this.db, tenantId, async (tx) => {
      const [condition] = await tx.insert(statusCaseConditions).values({
        tenantId: tenantId as Uuid, statusCaseId: row.id, conditionTypeCode: input.conditionTypeCode,
        description: input.description, dueDate: input.dueDate ?? null, createdBy: actorId, ownerRoleCode: input.ownerRoleCode ?? null,
      }).returning({ id: statusCaseConditions.id });
      // A dated condition is a deadline for the registry (ADR-039, BL-583).
      if (input.dueDate) {
        await this.#deadlines?.set(tx, {
          tenantId, subjectType: 'status_case_condition', subjectId: condition!.id, businessCaseId: row.businessCaseId,
          processId: PROCESS_ID[row.caseTypeCode as keyof typeof PROCESS_ID] ?? 'BP-02-008', deadlineTypeCode: 'status-case-condition',
          dueAt: new Date(`${input.dueDate}T23:59:59Z`), ownerRoleCode: 'registry-administrator', actorId,
        });
      }
    });
    return this.getCase(tenantId, statusCaseId);
  }

  async resolveCondition(tenantId: string, conditionId: string, input: { statusCode: 'met' | 'waived'; note?: string; evidenceRef?: string }, actorId: string): Promise<StatusCaseConditionDto> {
    const [condition] = await withTenantContext(this.db, tenantId, (tx) => tx.select().from(statusCaseConditions)
      .where(and(eq(statusCaseConditions.id, conditionId as Uuid), eq(statusCaseConditions.tenantId, tenantId as Uuid))).limit(1));
    if (!condition) throw new NotFoundError('StatusCaseCondition', conditionId);
    if (condition.statusCode !== 'open') throw new ConflictError(`This condition is already ${condition.statusCode}`);
    if (input.statusCode === 'waived' && !input.note) throw new ValidationError('Waiving a condition needs a reason');
    const [updated] = await withTenantContext(this.db, tenantId, async (tx) => {
      const rows = await tx.update(statusCaseConditions).set({
        statusCode: input.statusCode, resolvedBy: actorId, resolvedAt: clockNow(),
        resolutionNote: input.note ?? null, evidenceRef: input.evidenceRef ?? condition.evidenceRef,
      }).where(eq(statusCaseConditions.id, condition.id)).returning();
      // Met, the deadline is met; waived, it no longer applies.
      const open = await this.#deadlines?.findOpen(tx, tenantId, 'status_case_condition', condition.id, 'status-case-condition');
      if (open) await this.#deadlines!.close(tx, tenantId, open.id, input.statusCode === 'met' ? 'met' : 'cancelled', actorId);
      return rows;
    });
    return conditionDto(updated!);
  }

  /** The requester (or registry) withdraws an undecided case. */
  async withdrawCase(tenantId: string, statusCaseId: string, actorId: string): Promise<StatusCaseDto> {
    const row = await this.#requireOpen(tenantId, statusCaseId);
    await withTenantContext(this.db, tenantId, (tx) => tx.update(studentStatusCases)
      .set({ statusCode: 'withdrawn', updatedAt: clockNow() }).where(eq(studentStatusCases.id, row.id)));
    await this.businessCases.advanceCaseStatus(row.businessCaseId, tenantId, 'withdrawn', actorId);
    return this.getCase(tenantId, statusCaseId);
  }

  async decide(tenantId: string, statusCaseId: string, input: {
    decisionCode: 'approved' | 'rejected';
    reason: string;
    effectiveDate?: string;
    returnDate?: string;
    /** Needed when the date is further back than statusCase.retrospectiveLimitDays (BL-216). */
    retrospectiveReasonCode?: string;
    /**
     * SME-72: the reason written for the student, shown in their notice (the
     * staff reason never is). Required to refuse, to decide a case the
     * institution started, and to approve dates other than those requested.
     */
    studentReason?: string;
    /**
     * SME-80 (BL-732): the date the institution knew of, or agreed to, a
     * sponsored student's change. The UKVI report is due 10 working days
     * after it. Defaults to the date a student asked to withdraw, otherwise
     * the decision date; may be earlier, never later; required when the
     * effective date is before the case was opened.
     */
    sponsorAwareOn?: string;
    /** BL-215: the last date the student attended; required to approve a withdrawal, interruption or suspension. */
    lastAttendanceDate?: string;
    /** BL-218: the new expected end date; required to approve a return or transfer. */
    expectedEndDate?: string;
  }, actorId: string, options: { confirmingRetrospective?: boolean } = {}): Promise<StatusCaseDto> {
    const row = await this.#requireOpen(tenantId, statusCaseId);
    if (row.createdBy === actorId) {
      throw new ConflictError('The person who opened a status case cannot decide it');
    }
    const now = clockNow();
    const type = row.caseTypeCode as StatusCaseType;
    const studentReason = input.studentReason?.trim() || null;
    if (studentReason && studentReason.length > 2000) throw new ValidationError('The reason for the student may be at most 2000 characters');
    // A withdrawal for not registering has a fixed reason sentence instead (SME-72 (b)); a leaver closure sends no notice.
    if (!studentReason && type !== 'leaver-closure' && !nonRegistrationDecisionId(row)) {
      const datesChanged = input.decisionCode === 'approved' && (
        (input.effectiveDate ?? row.requestedEffectiveDate) !== row.requestedEffectiveDate
        || (input.returnDate ?? row.expectedReturnDate) !== row.expectedReturnDate);
      const why = input.decisionCode === 'rejected' ? 'a refusal'
        : row.initiatedByCode === 'institution' ? 'a decision the institution started'
        : datesChanged ? 'an approval with dates other than those the student asked for'
        : null;
      if (why) {
        throw new ValidationError(`Write a reason for the student: it is required for ${why}`, [
          { field: 'studentReason', message: 'The student sees this reason in their decision notice' },
        ]);
      }
    }

    if (input.decisionCode === 'rejected') {
      await withTenantContext(this.db, tenantId, (tx) => tx.update(studentStatusCases).set({
        statusCode: 'rejected', decidedBy: actorId, decidedAt: now, decisionReason: input.reason, studentReason, updatedAt: now,
      }).where(eq(studentStatusCases.id, row.id)));
      await this.#recordDecision(tenantId, row, 'rejected', input.reason, actorId, now);
      await this.#sendNotice(tenantId, statusCaseId, actorId);
      return this.getCase(tenantId, statusCaseId);
    }

    const effectiveDate = input.effectiveDate ?? row.requestedEffectiveDate;
    const returnDate = input.returnDate ?? row.expectedReturnDate;
    if (type === 'interruption' && !returnDate) throw new ValidationError('An approved interruption needs a return date');
    if (returnDate && returnDate <= effectiveDate) throw new ValidationError('The return date must be after the effective date');
    const { lastAttendanceDate, expectedEndDate } = this.#decisionDates(type, row, effectiveDate, input, options.confirmingRetrospective === true);

    if (type === 'return' && row.relatedCaseId) {
      const open = (await this.#conditions(tenantId, row.relatedCaseId)).filter((c) => c.statusCode === 'open');
      if (open.length > 0) {
        throw new ConflictError(`Return conditions are not yet met: ${open.map((c) => c.description).join('; ')}`);
      }
    }
    if (type === 'leaver-closure') {
      const open = (await this.#conditions(tenantId, row.id)).filter((c) => c.statusCode === 'open');
      if (open.length > 0) throw new ConflictError(`Closure items are still open: ${open.map((c) => c.description).join('; ')}`);
    }

    // Advice the decision depends on (BP-02-006 steps 3-4; Phase 1 decisions, risk 1).
    // BL-459 (BP-02 delegate review N2, R8): the decider's own advice never
    // satisfies a gate; it must come from someone else.
    const assessments = (await withTenantContext(this.db, tenantId, (tx) => tx.select().from(statusCaseAssessments)
      .where(eq(statusCaseAssessments.statusCaseId, row.id)))).filter((a) => a.assessedBy !== actorId);
    if (type === 'transfer' && row.destinationProgrammeId
      && !assessments.some((a) => a.assessorRoleCode === 'destination-academic' && a.outcomeCode === 'supports')) {
      throw new ConflictError('A transfer to another programme needs the destination programme\'s support before it is approved');
    }
    const sponsored = SPONSOR_REPORTABLE.includes(type) && await isSponsoredEnrolment(this.db, tenantId, row.enrolmentId);
    if (sponsored && !assessments.some((a) => a.assessorRoleCode === 'compliance')) {
      throw new ConflictError('This student is sponsored on a Student visa: record UKVI compliance advice before deciding (the change must be reported to UKVI)');
    }
    if (type === 'transfer') await this.#checkTransfer(tenantId, row, effectiveDate, sponsored, assessments);

    // ADR-037 item 4: the date starts at the institution's midnight, and may
    // be up to statusCase.futureLimitDays ahead (default 366); a later change
    // stays pending until the day and takes effect then.
    const timeZone = await tenantTimeZone(this.db, tenantId);
    const futureLimitDays = await this.#limitDays(tenantId, 'futureLimitDays');
    const today = dateInZone(now, timeZone);
    const latest = new Date(`${today}T00:00:00Z`); latest.setUTCDate(latest.getUTCDate() + futureLimitDays);
    if (type !== 'leaver-closure' && effectiveDate > latest.toISOString().slice(0, 10)) {
      throw new ValidationError(`The effective date may be at most ${futureLimitDays} days ahead (statusCase.futureLimitDays)`);
    }

    // SME-80 (BL-732): the UKVI clock runs from when the institution knew, never the effective date.
    let sponsorAwareOn: string | null = null;
    if (sponsored && UKVI_REPORT_TYPE[type]) {
      const opened = dateInZone(row.createdAt, timeZone);
      const fallback = defaultSponsorAwareOn(type, row.initiatedByCode, opened, today);
      const given = input.sponsorAwareOn ?? (options.confirmingRetrospective ? row.retrospectiveProposal?.sponsorAwareOn ?? undefined : undefined);
      if (given && given > fallback) {
        throw new ValidationError(`The date the institution knew of the change cannot be after ${fallback}`, [
          { field: 'sponsorAwareOn', message: 'The UKVI report clock may start earlier than the default, never later' },
        ]);
      }
      if (!given && effectiveDate < opened) {
        throw new ValidationError('The change took effect before this case was opened: record the date the institution knew of it, which starts the UKVI report clock', [
          { field: 'sponsorAwareOn', message: 'Required when the effective date is before the case was opened' },
        ]);
      }
      sponsorAwareOn = given ?? fallback;
    }

    // BL-216 (SME-30): further back than statusCase.retrospectiveLimitDays
    // (default 30) needs a reason code and a second status-case:decide
    // holder. The first approval is held as a proposal, with the funding
    // effect shown; the change is made only when someone else confirms it.
    let retrospectiveConfirmation: { by: string; at: Date } | null = null;
    if (type !== 'leaver-closure') {
      const check = await this.retrospectiveCheck(tenantId, statusCaseId, effectiveDate);
      if (check.beyondLimit) {
        if (!options.confirmingRetrospective) {
          if (!input.retrospectiveReasonCode) {
            throw new ValidationError(`The effective date is ${check.daysBack} days ago, beyond the ${check.limitDays}-day limit (statusCase.retrospectiveLimitDays): give a reason code, and a second person must confirm`, [
              { field: 'retrospectiveReasonCode', message: 'Required for a date beyond the retrospective limit' },
            ]);
          }
          await this.#code(tenantId, 'student_status_case', 'retrospective_reason_code', input.retrospectiveReasonCode);
          const proposal: RetrospectiveProposal = {
            decisionReason: input.reason, studentReason, effectiveDate, returnDate: returnDate ?? null, sponsorAwareOn, lastAttendanceDate, expectedEndDate,
            daysBack: check.daysBack, limitDays: check.limitDays, effect: check.effect,
          };
          await withTenantContext(this.db, tenantId, (tx) => tx.update(studentStatusCases).set({
            retrospectiveReasonCode: input.retrospectiveReasonCode, retrospectiveProposedBy: actorId, retrospectiveProposedAt: now,
            retrospectiveProposal: proposal, updatedAt: now,
          }).where(eq(studentStatusCases.id, row.id)));
          return this.getCase(tenantId, statusCaseId);
        }
        if (!row.retrospectiveProposedBy || !row.retrospectiveProposal) {
          throw new ConflictError('There is no retrospective approval to confirm');
        }
        if (row.retrospectiveProposedBy === actorId) {
          throw new ConflictError('You proposed this retrospective approval, so someone else must confirm it');
        }
        retrospectiveConfirmation = { by: actorId, at: now };
      }
    }

    // Apply the change first. If the enrolment refuses it, the case stays open.
    const transitionId = type === 'leaver-closure' ? null : deterministicUuid(`status-case:${row.id}`);
    if (transitionId && !(await this.#transitionExists(tenantId, transitionId))) {
      const validFrom = startOfDayInZone(effectiveDate, timeZone);
      const options = {
        transitionId, reasonCode: row.reasonCategoryCode ?? type, reasonText: `Status case ${row.id}`,
        // BL-215: the last date of attendance goes on the enrolment and to SLC; a return clears it. BL-218: the new end date.
        ...(LEAVING.includes(type) ? { lastAttendanceDate } : type === 'return' || type === 'reinstatement' ? { lastAttendanceDate: null } : {}),
        // F11 (BL-222): the only way out of withdrawn; the withdrawal stays in the history.
        ...(type === 'reinstatement' ? { reinstatement: true as const } : {}),
        ...(expectedEndDate ? { expectedEndDate } : {}),
      };
      if (type === 'transfer') {
        await this.enrolments.changeStudyArrangement(row.enrolmentId, tenantId, {
          programmeId: row.destinationProgrammeId, modeOfStudyCode: row.destinationModeOfStudyCode,
          studyIntensityPercent: row.destinationStudyIntensityPercent,
        }, validFrom, actorId, { ...options, reasonCode: 'transfer' });
      } else {
        await this.enrolments.transitionStatus(row.enrolmentId, tenantId, TARGET_STATUS[type]!, validFrom, actorId, options);
      }
    }

    await withTenantContext(this.db, tenantId, (tx) => tx.update(studentStatusCases).set({
      statusCode: 'approved', decidedBy: actorId, decidedAt: now, decisionReason: input.reason, studentReason,
      approvedEffectiveDate: effectiveDate, approvedReturnDate: returnDate ?? null,
      approvedLastAttendanceDate: lastAttendanceDate, approvedExpectedEndDate: expectedEndDate,
      enrolmentStatusTransitionId: transitionId, updatedAt: now,
      ...(retrospectiveConfirmation ? { retrospectiveConfirmedBy: retrospectiveConfirmation.by, retrospectiveConfirmedAt: retrospectiveConfirmation.at } : {}),
    }).where(eq(studentStatusCases.id, row.id)));
    if (sponsored && sponsorAwareOn) await this.#raiseUkviReport(tenantId, row, type, effectiveDate, returnDate ?? null, sponsorAwareOn, timeZone, now, actorId);
    await this.#recordDecision(tenantId, row, 'approved', input.reason, actorId, now);
    // A leaver closure makes no status transition, so what follows it (ending the account, D-19) is told here.
    if (type === 'leaver-closure') {
      for (const listener of this.#leaverClosureListeners) await listener(tenantId, { enrolmentId: row.enrolmentId, personId: row.personId, statusCaseId: row.id, decidedAt: now }, actorId);
    }
    // BL-219: a returning student is registered for the year they return in.
    if (type === 'return') {
      for (const listener of this.#returnListeners) await listener(tenantId, { enrolmentId: row.enrolmentId, statusCaseId: row.id, effectiveDate }, actorId);
    }
    if (type !== 'leaver-closure') await this.#sendNotice(tenantId, statusCaseId, actorId);
    return this.getCase(tenantId, statusCaseId);
  }

  /**
   * BL-215 and BL-218: the dates an approval records besides the effective
   * date. A withdrawal, interruption or suspension needs the last date of
   * attendance (on or before the effective date, which may be ahead for a
   * planned break), except one opened
   * by a non-registration decision, where the student did not attend the
   * year. A return or transfer needs the new expected end date, after the
   * effective date. Neither is accepted where it does not belong.
   */
  #decisionDates(type: StatusCaseType, row: { retrospectiveProposal: RetrospectiveProposal | null; requestedLastAttendanceDate: string | null } & Parameters<typeof nonRegistrationDecisionId>[0], effectiveDate: string, input: { lastAttendanceDate?: string; expectedEndDate?: string }, confirming: boolean): { lastAttendanceDate: string | null; expectedEndDate: string | null } {
    const proposed = confirming ? row.retrospectiveProposal : null;
    const lastAttendanceDate = input.lastAttendanceDate ?? proposed?.lastAttendanceDate ?? (LEAVING.includes(type) ? row.requestedLastAttendanceDate : null) ?? null;
    const expectedEndDate = input.expectedEndDate ?? proposed?.expectedEndDate ?? null;
    if (LEAVING.includes(type)) {
      if (!lastAttendanceDate && !nonRegistrationDecisionId(row)) {
        throw new ValidationError('Give the last date the student attended: SLC funding and the HESA engagement end date depend on it, not on the decision date', [
          { field: 'lastAttendanceDate', message: 'Required to approve a withdrawal, interruption or suspension' },
        ]);
      }
      if (lastAttendanceDate && lastAttendanceDate > effectiveDate) {
        throw new ValidationError('The last date of attendance cannot be after the effective date', [{ field: 'lastAttendanceDate', message: `On or before ${effectiveDate}` }]);
      }
    } else if (input.lastAttendanceDate) {
      throw new ValidationError('A last date of attendance is recorded only for a withdrawal, interruption or suspension', [{ field: 'lastAttendanceDate', message: 'Not for this kind of change' }]);
    }
    if (type === 'return' || type === 'transfer') {
      if (!expectedEndDate) {
        throw new ValidationError('Give the new expected end date: a return or transfer changes when the student will finish', [
          { field: 'expectedEndDate', message: 'Required to approve a return or transfer' },
        ]);
      }
      if (expectedEndDate <= effectiveDate) {
        throw new ValidationError('The expected end date must be after the effective date', [{ field: 'expectedEndDate', message: `After ${effectiveDate}` }]);
      }
    } else if (type === 'reinstatement') {
      // A reinstatement may set a new end date when the time away moved it; otherwise the original stands.
      if (expectedEndDate && expectedEndDate <= effectiveDate) {
        throw new ValidationError('The expected end date must be after the effective date', [{ field: 'expectedEndDate', message: `After ${effectiveDate}` }]);
      }
    } else if (input.expectedEndDate) {
      throw new ValidationError('A new expected end date is set only by a return, transfer or reinstatement', [{ field: 'expectedEndDate', message: 'Not for this kind of change' }]);
    }
    return { lastAttendanceDate, expectedEndDate };
  }

  /**
   * BL-213: the UKVI report a sponsored student's approved change needs, as a
   * compliance alert with a statutory deadline at the end of the 10th working
   * day after the awareness date (SME-80, BL-732), owned by the regulatory
   * officer. A due date already past stays as it is and is swept as missed. A short break needs no report:
   * the alert is written already closed as not-required, so the record shows
   * the question was asked. Idempotent on the case.
   */
  async #raiseUkviReport(
    tenantId: string, row: { id: string; enrolmentId: string }, type: StatusCaseType, effectiveDate: string, returnDate: string | null,
    sponsorAwareOn: string, timeZone: string, now: Date, actorId: string,
  ): Promise<void> {
    const alertTypeCode = UKVI_REPORT_TYPE[type];
    if (!alertTypeCode) return;
    const sourceRef = `student-status-case:${row.id}`;
    const needed = ukviReportNeeded(type, effectiveDate, returnDate);
    const dueAt = needed ? endOfDayInZone(await addWorkingDaysToDate(this.db, tenantId, sponsorAwareOn, UKVI_REPORT_WORKING_DAYS, 'statutory'), timeZone) : null;
    await withTenantContext(this.db, tenantId, async (tx) => {
      const [existing] = await tx.select({ id: ukviComplianceAlerts.id }).from(ukviComplianceAlerts).where(and(
        eq(ukviComplianceAlerts.tenantId, tenantId as Uuid), eq(ukviComplianceAlerts.sourceRef, sourceRef))).limit(1);
      if (existing) return;
      const [alert] = await tx.insert(ukviComplianceAlerts).values({
        tenantId: tenantId as Uuid, enrolmentId: row.enrolmentId as Uuid, alertTypeCode, triggeredAt: now, sourceRef, sponsorAwareOn,
        ...(needed ? {} : { resolvedAt: now, resolvedBy: actorId, resolutionCode: 'not-required' }),
      }).onConflictDoNothing().returning({ id: ukviComplianceAlerts.id });
      if (!alert || !dueAt) return;
      await this.#deadlines?.set(tx, {
        tenantId, subjectType: 'ukvi_compliance_alert', subjectId: alert.id, processId: PROCESS_ID[type],
        deadlineTypeCode: 'ukvi-status-report', dueAt, ownerRoleCode: 'regulatory-officer', actorId,
      });
    });
  }

  /**
   * BL-223 (SME-72): the student's notice of a decided status case, after the
   * decision has committed. It never holds the staff reason, assessment
   * advice, names or evidence. A notice that cannot be sent never undoes the
   * decision: it is logged (BL-702 adds the registry queue item).
   */
  async #sendNotice(tenantId: string, statusCaseId: string, actorId: string): Promise<void> {
    const notices = this.#notices;
    if (!notices) return;
    try {
      const c = await this.getCase(tenantId, statusCaseId);
      if (c.caseTypeCode === 'leaver-closure' || (c.statusCode !== 'approved' && c.statusCode !== 'rejected')) return;
      const approved = c.statusCode === 'approved';
      const subjects = await withTenantContext(this.db, tenantId, (tx) => subjectsForEnrolments(tx, tenantId, [c.enrolmentId]));
      const programmeTitle = subjects.get(c.enrolmentId)?.programmeTitle ?? null;
      const withdrawnGraceDays = (await readTenantSettings(this.db, tenantId)).value<number>('access.graceDays.withdrawn');
      const effectiveDate = approved ? c.approvedEffectiveDate : null;
      const effect = effectiveDate ? (await this.retrospectiveCheck(tenantId, statusCaseId, effectiveDate)).effect : { slcFunded: false, sponsored: false };
      const base = {
        personId: c.personId, subjectEntityType: 'student_status_case', subjectEntityId: c.statusCaseId,
        route: 'status' as const, linkPath: `/enrolments/${c.enrolmentId}`, actorId,
      };

      const nonRegistrationId = nonRegistrationDecisionId(c);
      if (nonRegistrationId) {
        if (!approved) return; // SME-72 (b): a refused withdrawal sends nothing
        const facts = await notices.nonRegistrationFacts(tenantId, nonRegistrationId);
        if (facts) {
          const n = nonRegistrationNotice({ ...facts, programmeTitle, effectiveDate, slcFunded: effect.slcFunded, sponsored: effect.sponsored, withdrawnGraceDays });
          await notices.service.notify(tenantId, {
            ...base, kind: 'non-registration-withdrawal', title: n.title, body: n.body,
            emailTemplateKey: 'student-decision.non-registration-withdrawal', emailPayload: { programme: n.programme },
          });
          return;
        }
      }

      const transfer = c.caseTypeCode === 'transfer' ? {
        programmeTitle: c.destinationProgrammeId ? await this.#programmeTitle(tenantId, c.destinationProgrammeId) : null,
        modeLabel: c.destinationModeOfStudyCode ? await this.#label(tenantId, 'mode-of-study-code', c.destinationModeOfStudyCode) : null,
        intensityPercent: c.destinationStudyIntensityPercent,
      } : null;
      const facts = {
        caseType: c.caseTypeCode as NoticeCaseType,
        outcome: approved ? 'approved' as const : 'rejected' as const,
        initiatedBy: c.initiatedByCode === 'institution' ? 'institution' as const : 'student' as const,
        programmeTitle,
        studentReason: c.studentReason,
        reasonCategoryLabel: c.initiatedByCode === 'institution' && c.reasonCategoryCode
          ? await this.#label(tenantId, 'student-status-reason-code', c.reasonCategoryCode) : null,
        effectiveDate,
        returnDate: approved ? c.approvedReturnDate : null,
        transfer,
        conditions: approved ? c.conditions.map((x) => ({ description: x.description, dueDate: x.dueDate })) : [],
        slcFunded: effect.slcFunded, sponsored: effect.sponsored, withdrawnGraceDays,
      };
      const n = statusCaseNotice(facts);
      await notices.service.notify(tenantId, {
        ...base, kind: 'status-case', title: n.title, body: n.body,
        emailTemplateKey: 'student-decision.status-case', emailPayload: { decisionKind: decisionKindPhrase(facts) },
      });
    } catch (err) {
      notices.warn({ err, statusCaseId }, 'The decision notice for a status case was not sent');
    }
  }

  async #programmeTitle(tenantId: string, programmeId: string): Promise<string | null> {
    const [p] = await withTenantContext(this.db, tenantId, (tx) => tx.select({ title: programmes.title }).from(programmes)
      .where(eq(programmes.id, programmeId as Uuid)).limit(1));
    return p?.title ?? null;
  }

  /** A value's display label in the institution's wording, or the code if the value is unknown. */
  async #label(tenantId: string, setCode: string, code: string): Promise<string> {
    const set = await this.valueSets.getValueSet(setCode, tenantId, { include: 'all' });
    return set?.members.find((m) => m.code === code)?.displayLabel ?? code;
  }

  /**
   * How far back a date is against statusCase.retrospectiveLimitDays, and
   * what dating the change back does to funding and reporting (BL-216,
   * SME-30), so the decider sees it before approving and the second person
   * before confirming.
   */
  async retrospectiveCheck(tenantId: string, statusCaseId: string, effectiveDate: string): Promise<{
    daysBack: number; limitDays: number; beyondLimit: boolean; effect: RetrospectiveEffect;
  }> {
    const row = await this.#row(tenantId, statusCaseId);
    if (!row) throw new NotFoundError('StudentStatusCase', statusCaseId);
    const timeZone = await tenantTimeZone(this.db, tenantId);
    const today = dateInZone(clockNow(), timeZone);
    const daysBack = Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${effectiveDate}T00:00:00Z`)) / 86_400_000);
    const limitDays = await this.#limitDays(tenantId, 'retrospectiveLimitDays');
    const enrolment = await this.enrolments.getEnrolment(row.enrolmentId, tenantId);
    const liabilities = await withTenantContext(this.db, tenantId, (tx) => tx.select({
      academicYear: feeLiabilities.academicYear, statusCode: feeLiabilities.statusCode, feeBandCode: feeLiabilities.feeBandCode,
    }).from(feeLiabilities).where(and(eq(feeLiabilities.tenantId, tenantId as Uuid), eq(feeLiabilities.enrolmentId, row.enrolmentId as Uuid))));
    const slcFunded = Boolean(enrolment?.slcReference) || enrolment?.fundingSourceCode === 'slc';
    const sponsored = SPONSOR_REPORTABLE.includes(row.caseTypeCode as StatusCaseType) && await isSponsoredEnrolment(this.db, tenantId, row.enrolmentId);
    const notes: string[] = [];
    if (daysBack > 0) {
      if (slcFunded) notes.push(`The Student Loans Company is told the change took effect ${daysBack} days ago; funding paid for the period since may be reclaimed from the student.`);
      for (const l of liabilities) notes.push(`The ${l.academicYear} fee liability (${l.statusCode}) may need adjusting from ${effectiveDate}.`);
      if (sponsored) notes.push('UKVI must be told; a report made late may be a breach of sponsor duties.');
    }
    return {
      daysBack, limitDays, beyondLimit: daysBack > limitDays,
      effect: { slcFunded, sponsored, feeLiabilities: liabilities, notes },
    };
  }

  /**
   * The second person confirms an approval dated beyond the retrospective
   * limit (BL-216): the decision the first person proposed is made, with the
   * date, return date and reason they recorded.
   */
  async confirmRetrospective(tenantId: string, statusCaseId: string, actor: { actorId: string; roles: readonly string[] }): Promise<StatusCaseDto> {
    const actorId = actor.actorId;
    const row = await this.#requireOpen(tenantId, statusCaseId);
    const proposal = row.retrospectiveProposal;
    if (!proposal || !row.retrospectiveProposedBy) throw new ConflictError('There is no retrospective approval to confirm');
    // Who may confirm is the institution's setting (statusCase.retrospectiveConfirmerRoles); that it is someone else is not.
    const confirmers = await this.retrospectiveConfirmerRoles(tenantId);
    if (!actor.roles.some((r) => confirmers.includes(r))) {
      throw new ForbiddenError(`A back-dated approval here is confirmed by: ${confirmers.join(', ')} (statusCase.retrospectiveConfirmerRoles)`);
    }
    return this.decide(tenantId, statusCaseId, {
      decisionCode: 'approved', reason: proposal.decisionReason, effectiveDate: proposal.effectiveDate,
      ...(proposal.studentReason ? { studentReason: proposal.studentReason } : {}),
      ...(proposal.returnDate ? { returnDate: proposal.returnDate } : {}),
      ...(proposal.lastAttendanceDate ? { lastAttendanceDate: proposal.lastAttendanceDate } : {}),
      ...(proposal.expectedEndDate ? { expectedEndDate: proposal.expectedEndDate } : {}),
      ...(row.retrospectiveReasonCode ? { retrospectiveReasonCode: row.retrospectiveReasonCode } : {}),
    }, actorId, { confirmingRetrospective: true });
  }

  /** The roles that may confirm a back-dated approval (BL-216), default registry-administrator. */
  async retrospectiveConfirmerRoles(tenantId: string): Promise<string[]> {
    return (await readTenantSettings(this.db, tenantId)).value<string[]>('statusCase.retrospectiveConfirmerRoles');
  }

  async #limitDays(tenantId: string, key: 'futureLimitDays' | 'retrospectiveLimitDays'): Promise<number> {
    const settings = await readTenantSettings(this.db, tenantId);
    return key === 'futureLimitDays' ? settings.value<number>('statusCase.futureLimitDays') : settings.value<number>('statusCase.retrospectiveLimitDays');
  }

  /**
   * Rescind an approved status, interruption, withdrawal or transfer before
   * it takes effect (ADR-037 item 6, BL-565): the enrolment's versions merge
   * back, the scheduled effect is cancelled, and the case records who
   * rescinded it and why. After the effective date it is an ordinary change
   * and needs a new case.
   */
  async rescind(tenantId: string, statusCaseId: string, reason: string, actorId: string): Promise<StatusCaseDto> {
    const [row] = await withTenantContext(this.db, tenantId, (tx) => tx.select().from(studentStatusCases)
      .where(and(eq(studentStatusCases.id, statusCaseId), eq(studentStatusCases.tenantId, tenantId))).limit(1));
    if (!row) throw new NotFoundError('Status case', statusCaseId);
    if (row.statusCode !== 'approved' || row.caseTypeCode === 'leaver-closure' || !row.approvedEffectiveDate) {
      throw new ConflictError('Only an approved status change that has not yet taken effect can be rescinded');
    }
    const timeZone = await tenantTimeZone(this.db, tenantId);
    const effectiveFrom = startOfDayInZone(row.approvedEffectiveDate, timeZone);
    await this.enrolments.rescindPendingChange(tenantId, row.enrolmentId, effectiveFrom, actorId, reason);
    const now = clockNow();
    await withTenantContext(this.db, tenantId, (tx) => tx.update(studentStatusCases).set({
      statusCode: 'rescinded', rescindedAt: now, rescindedBy: actorId, rescindReason: reason, updatedAt: now,
    }).where(eq(studentStatusCases.id, row.id)));
    return this.getCase(tenantId, statusCaseId);
  }


  #leaverClosureListeners: Array<(tenantId: string, closure: { enrolmentId: string; personId: string; statusCaseId: string; decidedAt: Date }, actorId: string) => Promise<unknown>> = [];

  /** Something that follows an approved leaver closure, such as ending the institutional account (D-19). */
  onLeaverClosure(listener: (tenantId: string, closure: { enrolmentId: string; personId: string; statusCaseId: string; decidedAt: Date }, actorId: string) => Promise<unknown>): void {
    this.#leaverClosureListeners.push(listener);
  }

  #returnListeners: Array<(tenantId: string, approved: { enrolmentId: string; statusCaseId: string; effectiveDate: string }, actorId: string) => Promise<unknown>> = [];

  /** Something that follows an approved return, such as the year's registration (BL-219). */
  onReturnApproved(listener: (tenantId: string, approved: { enrolmentId: string; statusCaseId: string; effectiveDate: string }, actorId: string) => Promise<unknown>): void {
    this.#returnListeners.push(listener);
  }

  // ── internals ──────────────────────────────────────────────────────────────

  /**
   * What a transfer needs before it is approved (D-31, D-32): no credit
   * mapping still proposed; a sponsored student moving away from full-time
   * study has compliance advice that supports it; and the student's
   * registrations after the effective date fit the new credit maximum.
   * Nothing is withdrawn automatically: the decider is told what to change.
   */
  async #checkTransfer(
    tenantId: string,
    row: StudentStatusCase,
    effectiveDate: string,
    sponsored: boolean,
    assessments: Array<{ assessorRoleCode: string; outcomeCode: string }>,
  ): Promise<void> {
    const pending = await withTenantContext(this.db, tenantId, (tx) => tx.select({ id: recognisedCredits.id }).from(recognisedCredits).where(and(
      eq(recognisedCredits.tenantId, tenantId as Uuid), eq(recognisedCredits.statusCaseId, row.id), eq(recognisedCredits.statusCode, 'proposed'),
    )));
    if (pending.length > 0) throw new ConflictError(`${pending.length} credit mapping(s) for this transfer are still awaiting a decision`);
    if (sponsored && row.destinationModeOfStudyCode && row.destinationModeOfStudyCode !== 'full-time'
      && !assessments.some((a) => a.assessorRoleCode === 'compliance' && a.outcomeCode === 'supports')) {
      throw new ConflictError('A sponsored Student-route student moving away from full-time study needs compliance advice that supports it');
    }
    if (!this.rules) return;
    const enrolment = await this.enrolments.getEnrolment(row.enrolmentId, tenantId);
    if (!enrolment) return;
    const mode = row.destinationModeOfStudyCode ?? enrolment.modeOfStudyCode;
    const intensity = row.destinationStudyIntensityPercent ?? enrolment.studyIntensityPercent;
    const load = await this.rules.getCreditLoadRequirement({ tenantId, programmeId: row.destinationProgrammeId ?? enrolment.programmeId ?? '' }, mode, intensity);
    if (!load?.maxCredits) return;
    const later = await withTenantContext(this.db, tenantId, (tx) => tx.select({ code: modules.code, credit: modules.creditValue, year: academicPeriods.academicYear })
      .from(moduleRegistrations)
      .innerJoin(moduleOfferings, eq(moduleOfferings.id, moduleRegistrations.moduleOfferingId))
      .innerJoin(academicPeriods, eq(academicPeriods.id, moduleOfferings.academicPeriodId))
      .innerJoin(modules, and(eq(modules.id, moduleOfferings.moduleId), isNull(modules.recordedUntil)))
      .where(and(
        eq(moduleRegistrations.tenantId, tenantId as Uuid), eq(moduleRegistrations.enrolmentId, row.enrolmentId), eq(moduleRegistrations.statusCode, 'registered'),
        isNull(moduleRegistrations.recordedUntil), sql`${academicPeriods.startDate} >= ${effectiveDate}`,
      )));
    const byYear = new Map<string, Array<{ code: string; credit: number }>>();
    for (const r of later) byYear.set(r.year, [...(byYear.get(r.year) ?? []), { code: r.code, credit: r.credit ?? 0 }]);
    for (const [year, regs] of byYear) {
      const total = regs.reduce((a, b) => a + b.credit, 0);
      if (total > load.maxCredits) {
        throw new ConflictError(`After the change the most this student may take in ${year} is ${load.maxCredits} credits, but ${total} are registered (${regs.map((r) => r.code).join(', ')}): withdraw modules through a change request first, or approve a rule exception`);
      }
    }
  }

  async #recordDecision(tenantId: string, row: StudentStatusCase, outcome: string, reason: string, actorId: string, at: Date) {
    await this.businessCases.recordDecision(row.businessCaseId, tenantId, {
      decisionTypeCode: `${row.caseTypeCode}-${outcome}`, authorityActorId: actorId, reasonText: reason, effectiveAt: at,
    });
    await this.businessCases.advanceCaseStatus(row.businessCaseId, tenantId, outcome === 'approved' ? 'decided' : 'closed', actorId);
  }

  async #transitionExists(tenantId: string, id: string): Promise<boolean> {
    const rows = await withTenantContext(this.db, tenantId, (tx) => tx.select({ id: enrolmentStatusTransitions.id })
      .from(enrolmentStatusTransitions).where(eq(enrolmentStatusTransitions.id, id as Uuid)).limit(1));
    return rows.length > 0;
  }

  async #requireOpen(tenantId: string, statusCaseId: string): Promise<StudentStatusCase> {
    const row = await this.#row(tenantId, statusCaseId);
    if (!row) throw new NotFoundError('StudentStatusCase', statusCaseId);
    if (row.statusCode !== 'requested') throw new ConflictError(`This case is already ${row.statusCode}`);
    return row;
  }

  async #row(tenantId: string, id: string): Promise<StudentStatusCase | null> {
    const rows = await withTenantContext(this.db, tenantId, (tx) => tx.select().from(studentStatusCases)
      .where(and(eq(studentStatusCases.id, id as Uuid), eq(studentStatusCases.tenantId, tenantId as Uuid))).limit(1));
    return rows[0] ?? null;
  }

  async #latestApprovedBreak(tenantId: string, enrolmentId: string): Promise<StudentStatusCase | null> {
    const rows = await withTenantContext(this.db, tenantId, (tx) => tx.select().from(studentStatusCases)
      .where(and(
        eq(studentStatusCases.tenantId, tenantId as Uuid),
        eq(studentStatusCases.enrolmentId, enrolmentId as Uuid),
        eq(studentStatusCases.statusCode, 'approved'),
      ))
      .orderBy(desc(studentStatusCases.decidedAt)));
    return rows.find((r) => r.caseTypeCode === 'interruption' || r.caseTypeCode === 'suspension') ?? null;
  }

  async #conditions(tenantId: string, statusCaseId: string): Promise<StatusCaseConditionDto[]> {
    const rows = await withTenantContext(this.db, tenantId, (tx) => tx.select().from(statusCaseConditions)
      .where(and(eq(statusCaseConditions.tenantId, tenantId as Uuid), eq(statusCaseConditions.statusCaseId, statusCaseId as Uuid)))
      .orderBy(statusCaseConditions.createdAt));
    return rows.map(conditionDto);
  }

  async #ukviAwareness(tenantId: string, row: StudentStatusCase): Promise<StatusCaseDto['ukviAwareness']> {
    const type = row.caseTypeCode as StatusCaseType;
    if (!UKVI_REPORT_TYPE[type] || row.statusCode !== 'requested') return null;
    const zone = await tenantTimeZone(this.db, tenantId);
    const openedOn = dateInZone(row.createdAt, zone);
    return { defaultDate: defaultSponsorAwareOn(type, row.initiatedByCode, openedOn, dateInZone(clockNow(), zone)), openedOn };
  }

  async #dto(tenantId: string, row: StudentStatusCase): Promise<StatusCaseDto> {
    const [assessments, conditions] = await Promise.all([
      withTenantContext(this.db, tenantId, (tx) => tx.select().from(statusCaseAssessments)
        .where(and(eq(statusCaseAssessments.tenantId, tenantId as Uuid), eq(statusCaseAssessments.statusCaseId, row.id)))
        .orderBy(statusCaseAssessments.assessedAt)),
      this.#conditions(tenantId, row.id),
    ]);
    const outstanding = row.caseTypeCode === 'return' && row.relatedCaseId
      ? (await this.#conditions(tenantId, row.relatedCaseId)).filter((c) => c.statusCode === 'open')
      : [];
    return {
      statusCaseId: row.id,
      businessCaseId: row.businessCaseId,
      enrolmentId: row.enrolmentId,
      personId: row.personId,
      caseTypeCode: row.caseTypeCode,
      initiatedByCode: row.initiatedByCode,
      reasonCategoryCode: row.reasonCategoryCode,
      requestedEffectiveDate: row.requestedEffectiveDate,
      requestedLastAttendanceDate: row.requestedLastAttendanceDate,
      expectedReturnDate: row.expectedReturnDate,
      destinationProgrammeId: row.destinationProgrammeId,
      destinationModeOfStudyCode: row.destinationModeOfStudyCode,
      destinationStudyIntensityPercent: row.destinationStudyIntensityPercent,
      transferKinds: row.caseTypeCode !== 'transfer' ? [] : [
        ...(row.destinationProgrammeId ? ['programme' as const] : []),
        ...(row.destinationModeOfStudyCode ? ['mode' as const] : []),
        ...(row.destinationStudyIntensityPercent != null ? ['intensity' as const] : []),
      ],
      warnings: await this.#warnings(tenantId, row),
      creditMappings: row.caseTypeCode !== 'transfer' ? [] : (await withTenantContext(this.db, tenantId, (tx) => tx.select().from(recognisedCredits)
        .where(and(eq(recognisedCredits.tenantId, tenantId as Uuid), eq(recognisedCredits.statusCaseId, row.id))))).map((c) => ({
        recognisedCreditId: c.id, moduleId: c.moduleId, creditValue: c.creditValue, statusCode: c.statusCode, sourceDescription: c.sourceDescription,
      })),
      relatedCaseId: row.relatedCaseId,
      institutionalOutcomeRef: row.institutionalOutcomeRef,
      statusCode: row.statusCode,
      decidedBy: row.decidedBy,
      decidedAt: row.decidedAt,
      decisionReason: row.decisionReason,
      studentReason: row.studentReason,
      approvedEffectiveDate: row.approvedEffectiveDate,
      approvedReturnDate: row.approvedReturnDate,
      approvedLastAttendanceDate: row.approvedLastAttendanceDate, approvedExpectedEndDate: row.approvedExpectedEndDate,
      rescindedAt: row.rescindedAt, rescindedBy: row.rescindedBy, rescindReason: row.rescindReason,
      retrospectiveReasonCode: row.retrospectiveReasonCode, retrospectiveProposedBy: row.retrospectiveProposedBy, retrospectiveProposedAt: row.retrospectiveProposedAt,
      retrospectiveProposal: row.retrospectiveProposal, retrospectiveConfirmedBy: row.retrospectiveConfirmedBy, retrospectiveConfirmedAt: row.retrospectiveConfirmedAt,
      retrospectiveConfirmerRoles: row.retrospectiveProposal ? await this.retrospectiveConfirmerRoles(tenantId) : [],
      ukviAwareness: await this.#ukviAwareness(tenantId, row),
      enrolmentStatusTransitionId: row.enrolmentStatusTransitionId,
      createdBy: row.createdBy,
      openedAutomatically: row.openedAutomatically,
      createdAt: row.createdAt,
      assessments: assessments.map(assessmentDto),
      conditions,
      outstandingReturnConditions: outstanding,
    };
  }

  /** The SLC does not fund part-time study below 25% intensity in England; the SLC decides, so this only warns (D-31). */
  async #warnings(tenantId: string, row: StudentStatusCase): Promise<string[]> {
    if (row.caseTypeCode !== 'transfer' || row.destinationStudyIntensityPercent == null || row.destinationStudyIntensityPercent >= 25) return [];
    const enrolment = await this.enrolments.getEnrolment(row.enrolmentId, tenantId);
    return enrolment?.slcReference
      ? [`At ${row.destinationStudyIntensityPercent}% intensity this SLC-funded student would fall below the 25% minimum for a part-time loan in England; the SLC decides eligibility`]
      : [];
  }

  async #requireProgramme(tenantId: string, programmeId: string): Promise<void> {
    const rows = await withTenantContext(this.db, tenantId, (tx) => tx.select({ id: programmes.id }).from(programmes)
      .where(and(eq(programmes.id, programmeId as Uuid), eq(programmes.tenantId, tenantId as Uuid))).limit(1));
    if (!rows[0]) throw new NotFoundError('Programme', programmeId);
  }

  async #code(tenantId: string, entity: string, field: string, value: string): Promise<void> {
    if ((await this.valueSets.validateFieldValue(entity, field, value, tenantId)) === false) {
      throw new ValidationError(`Invalid value '${value}' for ${entity}.${field}`, [{ field, message: 'Value is not active in the configured value set' }]);
    }
  }
}

function conditionDto(c: StatusCaseCondition): StatusCaseConditionDto {
  return {
    conditionId: c.id, statusCaseId: c.statusCaseId, conditionTypeCode: c.conditionTypeCode, description: c.description,
    dueDate: c.dueDate, statusCode: c.statusCode, evidenceRef: c.evidenceRef, resolvedBy: c.resolvedBy,
    resolvedAt: c.resolvedAt, resolutionNote: c.resolutionNote,
    ownerRoleCode: c.ownerRoleCode, sourceCode: c.sourceCode,
  };
}

function assessmentDto(a: StatusCaseAssessment): StatusCaseAssessmentDto {
  return { assessmentId: a.id, assessorRoleCode: a.assessorRoleCode, outcomeCode: a.outcomeCode, note: a.note, assessedBy: a.assessedBy, assessedAt: a.assessedAt };
}

function isUniqueViolation(error: unknown): boolean {
  for (let e: unknown = error; typeof e === 'object' && e !== null; e = (e as { cause?: unknown }).cause) {
    if ('code' in e && (e).code === '23505') return true;
  }
  return false;
}
