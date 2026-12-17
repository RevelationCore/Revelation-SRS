import { randomUUID } from 'node:crypto';

import { and, eq, isNull, sql } from 'drizzle-orm';
import {
  academicPeriods,
  enrolments,
  moduleOfferings,
  moduleRegistrations,
  moduleResults,
  modules,
  progressionDecisions,
  type Db,
  withTenantContext,
  enrolmentCurrent,
} from '@revelation-srs/db';
import { EVENT_TYPES, NotFoundError, RuleNotConfiguredError, CalculationHeldError, ValidationError } from '@revelation-srs/domain';
import type { ProgressionDecidedV1Payload } from '@revelation-srs/domain';

import { assertNotLocked } from '../assessment/lock.js';
import type { EventOutbox } from '../integration-bus/event-outbox.js';
import { approvedCreditForYearFor } from '../curriculum/academic-exception-service.js';
import { RuleTrace, type AppliedRuleException, type RuleVersionCitation, type RulesEngine } from '../rules-engine/engine.js';
import { clockNow } from '../clock.js';
import type { AutomatedOutcomeGate } from '../privacy/automated-outcome-gate.js';
import type { DeliveryService } from '../delivery/delivery-service.js';
import { onEnrolmentChanged } from '../delivery/producers/enrolment-flows.js';

type Uuid = `${string}-${string}-${string}-${string}-${string}`;

export interface EvaluateProgressionInput {
  academicYear: string;
}

export interface ProgressionDiscretionDto {
  typeCode: string;
  reason: string;
  decidedBy: string;
  decidedAt: Date;
}

/** The kind of discretion recorded when a ratified decision is changed through a post-ratification case. */
export const POST_RATIFICATION_DISCRETION = 'post-ratification-correction';

/**
 * BL-278 (G2): the decided outcome with the calculated one and, when they
 * differ, the discretion that explains it; the database refuses a difference
 * without one.
 */
export function discretionColumns(
  decisionCode: string,
  calculatedDecisionCode: string,
  discretion: { typeCode: string; reason: string; by: string; at: Date } | null,
) {
  const differs = decisionCode !== calculatedDecisionCode;
  return {
    decisionCode,
    calculatedDecisionCode,
    discretionTypeCode: differs ? discretion?.typeCode ?? null : null,
    discretionReason: differs ? discretion?.reason ?? null : null,
    discretionBy: differs ? discretion?.by ?? null : null,
    discretionAt: differs ? discretion?.at ?? null : null,
  };
}

export interface ProgressionDecisionDto {
  progressionDecisionId: string;
  enrolmentId: string;
  academicYear: string;
  yearOfStudy: string;
  /** The decided outcome, which everything downstream reads. */
  decisionCode: string;
  /** BL-278: what the rules produced; differs from decisionCode only with a recorded discretion. */
  calculatedDecisionCode: string;
  discretion: ProgressionDiscretionDto | null;
  examBoardId: string | null;
  locked: boolean;
  actorId: string;
  validFrom: Date;
  validTo: Date | null;
  recordedAt: Date;
  recordedUntil: Date | null;
}

interface EnrolmentContext {
  enrolmentId: string;
  personId: string;
  programmeId: string | null;
  academicYearOfEntry: string;
}

interface ModuleOutcome {
  moduleRegistrationId: string;
  aggregateMark: number;
  resultCode: string;
  creditValue: number;
}

interface ProgressionRules {
  requiredCredits: number;
  compensationThreshold: number | null;
  compensationCreditLimit: number;
  condonementThreshold: number | null;
  /** Approved recognised credit for this year (BPR-D05), counted as earned. */
  recognisedCredits: number;
  recognisedCreditIds: string[];
  /** Approved rule exceptions that changed a rule for this student. */
  appliedExceptions: AppliedRuleException[];
  /** Minimum modules passed for the year (progression-pass-requirement), or null. */
  minimumModulePasses: number | null;
  /** Every rule the decision used (D-35). */
  trace: RuleTrace;
}

interface DecisionEvidence {
  modulesPassed: number;
  earnedCredits: number;
  compensationCredits: number;
  unresolvedCredits: number;
  decisionCode: string;
}

export interface ProgressionEvidenceDto {
  requiredCredits: number;
  earnedCredits: number;
  compensationCredits: number;
  unresolvedCredits: number;
  compensationThreshold: number | null;
  compensationCreditLimit: number;
  condonementThreshold: number | null;
  decisionCode: string;
  recognisedCredits: number;
  recognisedCreditIds: string[];
  appliedExceptions: AppliedRuleException[];
  minimumModulePasses: number | null;
  modulesPassed: number | null;
  /** The rule versions the decision used (D-35); empty for evidence recorded before that. */
  ruleVersions: RuleVersionCitation[];
  calculatedAt: Date;
}

export class ProgressionService {
  constructor(
    private readonly db: Db,
    /** Domain events commit with the change (ADR-038). */
    private readonly events: EventOutbox,
    private readonly rules: RulesEngine,
    /** F-SIS-CRM-01 carries the latest progression decision. */
    private readonly delivery?: DeliveryService,
  ) {}

  #gate: AutomatedOutcomeGate | null = null;

  /** ADR-040 4.4 (BL-615): no progression calculation for a student whose processing is paused (site progression.evaluation). */
  useAutomatedOutcomeGate(gate: AutomatedOutcomeGate): void {
    this.#gate = gate;
  }

  async evaluateProgression(
    enrolmentId: string,
    tenantId: string,
    academicYear: string,
    actorId: string,
  ): Promise<string> {
    const enrolment = await this.#getEnrolment(enrolmentId, tenantId);
    // A paused student's progression is held, not calculated (site 'progression.evaluation').
    if (await this.#gate?.calculationHeld(tenantId, enrolment.personId, 'progression')) throw new CalculationHeldError('The progression calculation');
    const outcomes = await this.#getModuleOutcomes(enrolmentId, tenantId, academicYear);
    const rules = await this.#getProgressionRules(tenantId, enrolmentId, enrolment.programmeId, academicYear, outcomes);
    const missingResults = await this.#countMissingResults(enrolmentId, tenantId, academicYear);
    const evidence = this.#decide(outcomes, rules, missingResults);
    const calculatedDecisionCode = evidence.decisionCode;
    const current = await this.#getCurrentDecision(enrolmentId, tenantId, academicYear);
    // BL-435 (N06-1): a ratified `defer` is provisional. When the deferred
    // results arrive, it is decided again, unlocked, for a later board to
    // ratify; only a final decision needs a correction case to change.
    const reopensDeferral = current?.locked === true && current.decisionCode === 'defer';
    if (current && !reopensDeferral) assertNotLocked(current, 'ProgressionDecision', current.progressionDecisionId);
    // BL-278: the board's discretion stands when the calculation is run again;
    // only the calculated outcome is refreshed beside it.
    const kept = current && !reopensDeferral ? current.discretion : null;
    const columns = discretionColumns(kept ? current!.decisionCode : calculatedDecisionCode, calculatedDecisionCode,
      kept ? { typeCode: kept.typeCode, reason: kept.reason, by: kept.decidedBy, at: kept.decidedAt } : null);
    const { decisionCode } = columns;

    const now = clockNow();
    const progressionDecisionId = current?.progressionDecisionId ?? randomUUID();
    const yearOfStudy = inferYearOfStudy(enrolment.academicYearOfEntry, academicYear);

    const eventIds: string[] = [];
    await withTenantContext(this.db, tenantId, async (tx) => {
      if (current) {
        await tx.update(progressionDecisions)
          .set({ validTo: now, recordedUntil: now })
          .where(and(
            eq(progressionDecisions.id, progressionDecisionId as `${string}-${string}-${string}-${string}-${string}`),
            eq(progressionDecisions.tenantId, tenantId as `${string}-${string}-${string}-${string}-${string}`),
            isNull(progressionDecisions.recordedUntil),
          ));
      }

      await tx.insert(progressionDecisions).values({
        versionId: randomUUID(),
        id: progressionDecisionId as `${string}-${string}-${string}-${string}-${string}`,
        tenantId: tenantId as `${string}-${string}-${string}-${string}-${string}`,
        enrolmentId: enrolmentId as `${string}-${string}-${string}-${string}-${string}`,
        academicYear,
        yearOfStudy,
        ...columns,
        // A reopened deferral is no longer the earlier board's decision: the next board ratifies it.
        examBoardId: reopensDeferral ? null : current?.examBoardId as `${string}-${string}-${string}-${string}-${string}` | null | undefined ?? null,
        locked: reopensDeferral ? false : current?.locked ?? false,
        actorId,
        validFrom: now,
        validTo: null,
        recordedAt: now,
        recordedUntil: null,
      });
      // In the decision's transaction: an evidence failure fails the decision (D-35).
      await this.#writeProgressionEvidence(tx, tenantId, progressionDecisionId, academicYear, rules, evidence);
      // The event commits with the decision (ADR-038).
      const payload: ProgressionDecidedV1Payload = {
        progressionDecisionId, enrolmentId, personId: enrolment.personId, academicYear, yearOfStudy, decisionCode,
        ...(current?.examBoardId && !reopensDeferral ? { examBoardId: current.examBoardId } : {}),
      };
      eventIds.push(await this.events.enqueue(tx, { tenantId, type: EVENT_TYPES.PROGRESSION_DECIDED, partitionKey: enrolment.personId, correlationId: actorId, dataClassification: 'personal', payload: payload as unknown as Record<string, unknown> }));
    });
    await this.events.publishNow(tenantId, eventIds);

    if (this.delivery) {
      await onEnrolmentChanged(this.delivery, this.db, tenantId, {
        enrolmentId,
        changeKey: `progression:${progressionDecisionId}:${academicYear}:${decisionCode}:${now.toISOString()}`,
      }, { library: false, crm: true, accommodation: false, cms: true, itsm: false });
    }

    return progressionDecisionId;
  }

  /**
   * BP-06 pre-review G2 (BL-278): the board decides an outcome other than the
   * calculated one, with the kind of discretion and its reason, before it
   * ratifies. The calculated outcome is kept beside it. Deciding the
   * calculated outcome again removes the discretion. A ratified decision is
   * changed only through a post-ratification case.
   */
  async recordDiscretion(
    progressionDecisionId: string,
    tenantId: string,
    input: { decisionCode: string; discretionTypeCode?: string; reason?: string },
    actorId: string,
  ): Promise<ProgressionDecisionDto> {
    const [row] = await withTenantContext(this.db, tenantId, (tx) => tx.select().from(progressionDecisions).where(and(
      eq(progressionDecisions.id, progressionDecisionId as Uuid),
      eq(progressionDecisions.tenantId, tenantId as Uuid),
      isNull(progressionDecisions.recordedUntil),
    )).limit(1));
    if (!row) throw new NotFoundError('ProgressionDecision', progressionDecisionId);
    const current = decisionToDto(row);
    assertNotLocked(current, 'ProgressionDecision', progressionDecisionId);

    const returning = input.decisionCode === current.calculatedDecisionCode;
    const reason = input.reason?.trim() ?? '';
    if (!(await this.#isCode(tenantId, 'progression_decision', 'decision_code', input.decisionCode))) {
      throw new ValidationError(`Not a progression decision: '${input.decisionCode}'`, [{ field: 'decisionCode', message: 'Not a progression decision' }]);
    }
    if (!returning) {
      if (!input.discretionTypeCode || input.discretionTypeCode === POST_RATIFICATION_DISCRETION
        || !(await this.#isCode(tenantId, 'progression_decision', 'discretion_type_code', input.discretionTypeCode))) {
        throw new ValidationError('A decision other than the calculated one needs the kind of discretion the board used', [{ field: 'discretionTypeCode', message: 'Choose the kind of discretion' }]);
      }
      if (reason === '') {
        throw new ValidationError('A decision other than the calculated one needs the board\'s reason', [{ field: 'reason', message: 'Give the board\'s reason' }]);
      }
    }

    const now = clockNow();
    const enrolment = await this.#getEnrolment(current.enrolmentId, tenantId);
    const columns = discretionColumns(input.decisionCode, current.calculatedDecisionCode,
      returning ? null : { typeCode: input.discretionTypeCode!, reason, by: actorId, at: now });
    const eventIds: string[] = [];
    await withTenantContext(this.db, tenantId, async (tx) => {
      await tx.update(progressionDecisions).set({ validTo: now, recordedUntil: now }).where(and(
        eq(progressionDecisions.id, progressionDecisionId as Uuid), isNull(progressionDecisions.recordedUntil),
      ));
      await tx.insert(progressionDecisions).values({
        versionId: randomUUID(), id: progressionDecisionId as Uuid, tenantId: tenantId as Uuid, enrolmentId: current.enrolmentId as Uuid,
        academicYear: current.academicYear, yearOfStudy: current.yearOfStudy, ...columns,
        examBoardId: current.examBoardId as Uuid | null, locked: false, actorId,
        validFrom: now, validTo: null, recordedAt: now, recordedUntil: null,
      });
      const payload: ProgressionDecidedV1Payload = {
        progressionDecisionId, enrolmentId: current.enrolmentId, personId: enrolment.personId, academicYear: current.academicYear,
        yearOfStudy: current.yearOfStudy, decisionCode: input.decisionCode,
        ...(current.examBoardId ? { examBoardId: current.examBoardId } : {}),
      };
      eventIds.push(await this.events.enqueue(tx, { tenantId, type: EVENT_TYPES.PROGRESSION_DECIDED, partitionKey: enrolment.personId, correlationId: actorId, dataClassification: 'personal', payload: payload as unknown as Record<string, unknown> }));
    });
    await this.events.publishNow(tenantId, eventIds);
    if (this.delivery) {
      await onEnrolmentChanged(this.delivery, this.db, tenantId, {
        enrolmentId: current.enrolmentId,
        changeKey: `progression:${progressionDecisionId}:${current.academicYear}:${input.decisionCode}:${now.toISOString()}`,
      }, { library: false, crm: true, accommodation: false, cms: true, itsm: false });
    }
    return this.getProgressionDecision(current.enrolmentId, tenantId, current.academicYear);
  }

  async #isCode(tenantId: string, entity: string, field: string, code: string): Promise<boolean> {
    const rows = await withTenantContext(this.db, tenantId, (tx) => tx.execute(sql`
      SELECT 1 FROM field_value_set f
      JOIN value_set vs ON vs.set_code = f.value_set_code
      JOIN value_set_member m ON m.value_set_id = vs.id AND m.code = ${code} AND (m.tenant_id IS NULL OR m.tenant_id = ${tenantId}::uuid)
      WHERE f.entity_name = ${entity} AND f.field_name = ${field} LIMIT 1`)) as unknown as unknown[];
    return rows.length > 0;
  }

  /**
   * Bypasses assertNotLocked to apply an authorised post-ratification amendment.
   * Only callable from CorrectionService.applyAmendment — not exposed via any route.
   * Returns the before-value snapshot for the amendment ledger.
   */
  async applyLockedAmendment(
    progressionDecisionId: string,
    tenantId: string,
    patch: { decisionCode?: string },
    actorId: string,
  ): Promise<ProgressionDecisionDto> {
    const rows = await withTenantContext(this.db, tenantId, async (tx) =>
      tx.select().from(progressionDecisions).where(and(
        eq(progressionDecisions.id,       progressionDecisionId as `${string}-${string}-${string}-${string}-${string}`),
        eq(progressionDecisions.tenantId, tenantId              as `${string}-${string}-${string}-${string}-${string}`),
        isNull(progressionDecisions.recordedUntil),
      )).limit(1),
    );
    const current = rows[0] ? decisionToDto(rows[0]) : null;
    if (!current) throw new NotFoundError('ProgressionDecision', progressionDecisionId);

    const now         = clockNow();
    const decisionCode = patch.decisionCode ?? current.decisionCode;
    const columns = discretionColumns(decisionCode, current.calculatedDecisionCode, current.discretion && decisionCode === current.decisionCode
      ? { typeCode: current.discretion.typeCode, reason: current.discretion.reason, by: current.discretion.decidedBy, at: current.discretion.decidedAt }
      : { typeCode: POST_RATIFICATION_DISCRETION, reason: 'Changed after ratification through a post-ratification case', by: actorId, at: now });

    await withTenantContext(this.db, tenantId, async (tx) => {
      await tx.update(progressionDecisions)
        .set({ recordedUntil: now })
        .where(and(
          eq(progressionDecisions.id,       progressionDecisionId as `${string}-${string}-${string}-${string}-${string}`),
          eq(progressionDecisions.tenantId, tenantId              as `${string}-${string}-${string}-${string}-${string}`),
          isNull(progressionDecisions.recordedUntil),
        ));

      await tx.insert(progressionDecisions).values({
        versionId:    randomUUID(),
        id:           progressionDecisionId as `${string}-${string}-${string}-${string}-${string}`,
        tenantId:     tenantId as `${string}-${string}-${string}-${string}-${string}`,
        enrolmentId:  current.enrolmentId as `${string}-${string}-${string}-${string}-${string}`,
        academicYear: current.academicYear,
        yearOfStudy:  current.yearOfStudy,
        ...columns,
        examBoardId:  current.examBoardId as `${string}-${string}-${string}-${string}-${string}` | null | undefined ?? null,
        locked:       true,
        actorId,
        validFrom:    current.validFrom,
        validTo:      current.validTo,
        recordedAt:   now,
        recordedUntil: null,
      });
    });

    return current;
  }

  async getProgressionDecision(enrolmentId: string, tenantId: string, academicYear: string): Promise<ProgressionDecisionDto> {
    await this.#getEnrolment(enrolmentId, tenantId);
    const current = await this.#getCurrentDecision(enrolmentId, tenantId, academicYear);
    if (!current) throw new NotFoundError('ProgressionDecision', `${enrolmentId}:${academicYear}`);
    return current;
  }

  /**
   * How the latest evaluation of a decision was reached (D-3): the credits
   * required and earned, compensation and condonement applied, and the
   * recognised credit and rule exceptions that changed the rules.
   */
  async getCalculationEvidence(tenantId: string, progressionDecisionId: string): Promise<ProgressionEvidenceDto> {
    const rows = (await withTenantContext(this.db, tenantId, (tx) => tx.execute(sql`
      SELECT required_credits::float AS required_credits, earned_credits::float AS earned_credits,
             compensation_credits::float AS compensation_credits, unresolved_credits::float AS unresolved_credits,
             compensation_threshold::float AS compensation_threshold, compensation_credit_limit::float AS compensation_credit_limit,
             condonement_threshold::float AS condonement_threshold, decision_code, rule_snapshot, rule_versions, calculated_at
      FROM progression_calculation_evidence
      WHERE tenant_id = ${tenantId}::uuid AND progression_decision_id = ${progressionDecisionId}::uuid
      ORDER BY calculated_at DESC LIMIT 1
    `))) as unknown as Array<Record<string, unknown>>;
    const row = rows[0];
    if (!row) throw new NotFoundError('ProgressionCalculationEvidence', progressionDecisionId);
    const snapshot = (row['rule_snapshot'] ?? {}) as {
      recognisedCredits?: number; recognisedCreditIds?: string[]; appliedExceptions?: AppliedRuleException[];
      minimumModulePasses?: number | null; modulesPassed?: number;
    };
    return {
      requiredCredits: row['required_credits'] as number,
      earnedCredits: row['earned_credits'] as number,
      compensationCredits: row['compensation_credits'] as number,
      unresolvedCredits: row['unresolved_credits'] as number,
      compensationThreshold: (row['compensation_threshold'] as number | null) ?? null,
      compensationCreditLimit: row['compensation_credit_limit'] as number,
      condonementThreshold: (row['condonement_threshold'] as number | null) ?? null,
      decisionCode: row['decision_code'] as string,
      recognisedCredits: snapshot.recognisedCredits ?? 0,
      recognisedCreditIds: snapshot.recognisedCreditIds ?? [],
      appliedExceptions: snapshot.appliedExceptions ?? [],
      minimumModulePasses: snapshot.minimumModulePasses ?? null,
      modulesPassed: snapshot.modulesPassed ?? null,
      ruleVersions: (row['rule_versions'] ?? []) as RuleVersionCitation[],
      calculatedAt: new Date(row['calculated_at'] as string),
    };
  }

  async getProgressionHistory(enrolmentId: string, tenantId: string): Promise<ProgressionDecisionDto[]> {
    await this.#getEnrolment(enrolmentId, tenantId);
    const rows = await withTenantContext(this.db, tenantId, async (tx) =>
      tx.select().from(progressionDecisions).where(and(
        eq(progressionDecisions.enrolmentId, enrolmentId as `${string}-${string}-${string}-${string}-${string}`),
        eq(progressionDecisions.tenantId, tenantId as `${string}-${string}-${string}-${string}-${string}`),
      )).orderBy(progressionDecisions.academicYear, progressionDecisions.recordedAt),
    );
    return rows.map(decisionToDto);
  }

  async #getEnrolment(enrolmentId: string, tenantId: string): Promise<EnrolmentContext> {
    const rows = await withTenantContext(this.db, tenantId, async (tx) =>
      tx.select({
        enrolmentId: enrolments.id,
        personId: enrolments.personId,
        programmeId: enrolments.programmeId,
        academicYearOfEntry: enrolments.academicYearOfEntry,
      }).from(enrolments).where(and(
        eq(enrolments.id, enrolmentId as `${string}-${string}-${string}-${string}-${string}`),
        eq(enrolments.tenantId, tenantId as `${string}-${string}-${string}-${string}-${string}`),
        enrolmentCurrent(),
      )).limit(1),
    );
    if (!rows[0]) throw new NotFoundError('Enrolment', enrolmentId);
    return rows[0];
  }

  /** Module registrations of the year still active that have no current result (G1). */
  async #countMissingResults(enrolmentId: string, tenantId: string, academicYear: string): Promise<number> {
    const rows = await withTenantContext(this.db, tenantId, (tx) => tx.execute(sql`
      SELECT count(*)::int AS n FROM module_registration r
      JOIN module_offering o ON o.id = r.module_offering_id AND o.tenant_id = r.tenant_id
      JOIN academic_period p ON p.id = o.academic_period_id AND p.tenant_id = r.tenant_id
      WHERE r.tenant_id = ${tenantId}::uuid AND r.enrolment_id = ${enrolmentId}::uuid AND r.recorded_until IS NULL
        AND r.status_code <> 'withdrawn' AND p.academic_year = ${academicYear}
        AND NOT EXISTS (SELECT 1 FROM module_result mr WHERE mr.tenant_id = r.tenant_id AND mr.module_registration_id = r.id AND mr.recorded_until IS NULL)`)) as unknown as Array<{ n: number }>;
    return rows[0]?.n ?? 0;
  }

  async #getModuleOutcomes(enrolmentId: string, tenantId: string, academicYear: string): Promise<ModuleOutcome[]> {
    const rows = await withTenantContext(this.db, tenantId, async (tx) =>
      tx.select({
        moduleRegistrationId: moduleRegistrations.id,
        aggregateMark: moduleResults.aggregateMark,
        resultCode: moduleResults.resultCode,
        creditValue: modules.creditValue,
      })
        .from(moduleResults)
        .innerJoin(moduleRegistrations, eq(moduleResults.moduleRegistrationId, moduleRegistrations.id))
        .innerJoin(moduleOfferings, eq(moduleRegistrations.moduleOfferingId, moduleOfferings.id))
        .innerJoin(academicPeriods, eq(moduleOfferings.academicPeriodId, academicPeriods.id))
        .innerJoin(modules, eq(moduleOfferings.moduleId, modules.id))
        .where(and(
          eq(moduleResults.tenantId, tenantId as `${string}-${string}-${string}-${string}-${string}`),
          eq(moduleRegistrations.tenantId, tenantId as `${string}-${string}-${string}-${string}-${string}`),
          eq(moduleRegistrations.enrolmentId, enrolmentId as `${string}-${string}-${string}-${string}-${string}`),
          eq(moduleOfferings.tenantId, tenantId as `${string}-${string}-${string}-${string}-${string}`),
          eq(academicPeriods.tenantId, tenantId as `${string}-${string}-${string}-${string}-${string}`),
          eq(modules.tenantId, tenantId as `${string}-${string}-${string}-${string}-${string}`),
          eq(academicPeriods.academicYear, academicYear),
          isNull(moduleResults.recordedUntil),
          isNull(moduleRegistrations.recordedUntil),
          isNull(modules.recordedUntil),
        )),
    );
    return rows.map((row) => ({
      moduleRegistrationId: row.moduleRegistrationId,
      aggregateMark: Number(row.aggregateMark),
      resultCode: row.resultCode,
      creditValue: row.creditValue ?? 0,
    }));
  }

  async #getCurrentDecision(enrolmentId: string, tenantId: string, academicYear: string): Promise<ProgressionDecisionDto | null> {
    const rows = await withTenantContext(this.db, tenantId, async (tx) =>
      tx.select().from(progressionDecisions).where(and(
        eq(progressionDecisions.enrolmentId, enrolmentId as `${string}-${string}-${string}-${string}-${string}`),
        eq(progressionDecisions.tenantId, tenantId as `${string}-${string}-${string}-${string}-${string}`),
        eq(progressionDecisions.academicYear, academicYear),
        isNull(progressionDecisions.recordedUntil),
      )).limit(1),
    );
    return rows[0] ? decisionToDto(rows[0]) : null;
  }

  async #getProgressionRules(
    tenantId: string,
    enrolmentId: string,
    programmeId: string | null,
    academicYear: string,
    outcomes: ModuleOutcome[],
  ): Promise<ProgressionRules> {
    const ctx = { tenantId, programmeId: programmeId ?? '', asOfDate: academicYearEndDate(academicYear) };
    const credit = await approvedCreditForYearFor(this.db, tenantId, enrolmentId, academicYear);
    const recognisedCredits = credit.reduce((sum, c) => sum + c.creditValue, 0);
    const totalCredits = outcomes.reduce((sum, outcome) => sum + outcome.creditValue, 0) + recognisedCredits;
    const appliedExceptions: AppliedRuleException[] = [];
    const trace = new RuleTrace();

    // A waiver of the credit requirement removes it; a waiver of the compensation limit lets any
    // eligible credit be compensated. A variation replaces the named fields.
    const required = await this.rules.resolveForEnrolment(ctx, 'progression-credit-requirement', enrolmentId,
      () => this.#getRawRule(ctx, 'progression-credit-requirement', 'default', trace), trace);
    if (required.exception) appliedExceptions.push(required.exception);
    const compensation = await this.rules.resolveForEnrolment(ctx, 'compensation-credit-limit', enrolmentId,
      () => this.#getRawRule(ctx, 'compensation-credit-limit', 'default', trace), trace);
    if (compensation.exception) appliedExceptions.push(compensation.exception);

    const waived = (r: { value: unknown; exception: AppliedRuleException | null }) => r.exception?.exceptionTypeCode === 'waiver';
    // Unconfigured, every credit attempted is required and none may be compensated: recorded as built-in defaults.
    const requiredCredits = waived(required) ? 0
      : required.value ? numberFromRule(required.value, ['requiredCredits', 'credits', 'minimumCredits'], totalCredits)
      : (await this.rules.builtInDefault(ctx, 'progression-credit-requirement', 'default', { requiredCredits: totalCredits }, trace)).requiredCredits;
    const compensationCreditLimit = waived(compensation) ? totalCredits
      : compensation.value ? numberFromRule(compensation.value, ['maxCredits', 'creditLimit', 'credits'], 0)
      : (await this.rules.builtInDefault(ctx, 'compensation-credit-limit', 'default', { maxCredits: 0 }, trace)).maxCredits;
    const passRule = await this.#getRawRule(ctx, 'progression-pass-requirement', 'default', trace);
    return {
      requiredCredits,
      compensationThreshold: await this.#getOptionalNumericRule(ctx, 'compensation-threshold', 'default', ['minimumMark', 'threshold', 'mark'], trace),
      compensationCreditLimit,
      condonementThreshold: await this.#getOptionalNumericRule(ctx, 'condonement-threshold', 'default', ['minimumMark', 'threshold', 'mark'], trace),
      recognisedCredits,
      recognisedCreditIds: credit.map((c) => c.id),
      appliedExceptions,
      minimumModulePasses: passRule ? numberFromRule(passRule, ['minimumModulePasses', 'minimumPasses', 'modules'], 0) : null,
      trace,
    };
  }

  async #getRawRule(
    ctx: { tenantId: string; programmeId: string; asOfDate: Date },
    ruleType: Parameters<RulesEngine['getRule']>[1],
    ruleKey: string,
    trace: RuleTrace,
  ): Promise<Record<string, unknown> | null> {
    try {
      return await this.rules.getRule<Record<string, unknown>>(ctx, ruleType, ruleKey, trace);
    } catch (err) {
      if (err instanceof RuleNotConfiguredError) return null;
      throw err;
    }
  }

  async #getOptionalNumericRule(
    ctx: { tenantId: string; programmeId: string; asOfDate: Date },
    ruleType: Parameters<RulesEngine['getRule']>[1],
    ruleKey: string,
    fields: string[],
    trace: RuleTrace,
  ): Promise<number | null> {
    try {
      const rule = await this.rules.getRule<Record<string, unknown>>(ctx, ruleType, ruleKey, trace);
      return numberFromRule(rule, fields, 0);
    } catch (err) {
      if (err instanceof RuleNotConfiguredError) return null;
      throw err;
    }
  }

  #decide(outcomes: ModuleOutcome[], rules: ProgressionRules, missingResults = 0): DecisionEvidence {
    let earnedCredits = rules.recognisedCredits;
    let compensationCredits = 0;
    let unresolvedCredits = 0;
    const modulesPassed = outcomes.filter((o) => o.resultCode === 'pass').length;

    for (const outcome of outcomes) {
      if (['pass', 'compensated', 'condoned'].includes(outcome.resultCode)) {
        earnedCredits += outcome.creditValue;
        continue;
      }

      if (
        rules.compensationThreshold !== null
        && outcome.aggregateMark >= rules.compensationThreshold
        && compensationCredits + outcome.creditValue <= rules.compensationCreditLimit
      ) {
        earnedCredits += outcome.creditValue;
        compensationCredits += outcome.creditValue;
        continue;
      }

      if (rules.condonementThreshold !== null && outcome.aggregateMark >= rules.condonementThreshold) {
        earnedCredits += outcome.creditValue;
        continue;
      }

      unresolvedCredits += outcome.creditValue;
    }

    // Progression needs the credit and, where configured, a minimum number of modules passed outright.
    const passesMet = rules.minimumModulePasses === null || modulesPassed >= rules.minimumModulePasses;
    let decisionCode: string;
    // G1 (BL-277): missing or uncertain results defer the decision (E1.1), and
    // no results at all is never a repeat year.
    if (missingResults > 0 || outcomes.some((o) => o.resultCode === 'deferred')) decisionCode = 'defer';
    // Recognised prior credit alone can meet the requirement.
    else if (earnedCredits >= rules.requiredCredits && passesMet) decisionCode = 'progress';
    // Nothing to judge: never a repeat year on no results.
    else if (outcomes.length === 0) decisionCode = 'defer';
    else decisionCode = 'resit';

    return { modulesPassed, earnedCredits, compensationCredits, unresolvedCredits, decisionCode };
  }

  async #writeProgressionEvidence(
    tx: Pick<Db, 'execute'>,
    tenantId: string,
    progressionDecisionId: string,
    academicYear: string,
    rules: ProgressionRules,
    evidence: DecisionEvidence,
  ): Promise<void> {
    await tx.execute(sql`
      INSERT INTO progression_calculation_evidence (
        tenant_id, progression_decision_id, academic_year,
        required_credits, compensation_threshold, compensation_credit_limit, condonement_threshold,
        earned_credits, compensation_credits, unresolved_credits,
        decision_code, rule_snapshot, rule_versions
      ) VALUES (
        ${tenantId}::uuid, ${progressionDecisionId}::uuid, ${academicYear},
        ${rules.requiredCredits}, ${rules.compensationThreshold}, ${rules.compensationCreditLimit}, ${rules.condonementThreshold},
        ${evidence.earnedCredits}, ${evidence.compensationCredits}, ${evidence.unresolvedCredits},
        ${evidence.decisionCode}, ${JSON.stringify({
          recognisedCredits: rules.recognisedCredits,
          recognisedCreditIds: rules.recognisedCreditIds,
          appliedExceptions: rules.appliedExceptions,
          minimumModulePasses: rules.minimumModulePasses,
          modulesPassed: evidence.modulesPassed,
        })}::jsonb, ${JSON.stringify(rules.trace.entries)}::jsonb
      )
    `);
  }
}

function decisionToDto(row: typeof progressionDecisions.$inferSelect): ProgressionDecisionDto {
  return {
    progressionDecisionId: row.id,
    enrolmentId: row.enrolmentId,
    academicYear: row.academicYear,
    yearOfStudy: row.yearOfStudy,
    decisionCode: row.decisionCode,
    calculatedDecisionCode: row.calculatedDecisionCode,
    discretion: row.discretionTypeCode
      ? { typeCode: row.discretionTypeCode, reason: row.discretionReason ?? '', decidedBy: row.discretionBy ?? '', decidedAt: row.discretionAt ?? row.recordedAt }
      : null,
    examBoardId: row.examBoardId,
    locked: row.locked,
    actorId: row.actorId,
    validFrom: row.validFrom,
    validTo: row.validTo,
    recordedAt: row.recordedAt,
    recordedUntil: row.recordedUntil,
  };
}

function numberFromRule(rule: Record<string, unknown> | null, fields: string[], fallback: number): number {
  if (!rule) return fallback;
  for (const field of fields) {
    if (rule[field] === null || rule[field] === undefined) continue;
    const value = Number(rule[field]);
    if (Number.isFinite(value)) return value;
  }
  return fallback;
}

function inferYearOfStudy(entryAcademicYear: string, academicYear: string): string {
  const entryStart = Number(entryAcademicYear.slice(0, 4));
  const targetStart = Number(academicYear.slice(0, 4));
  if (!Number.isFinite(entryStart) || !Number.isFinite(targetStart)) return '1';
  return String(Math.max(1, targetStart - entryStart + 1));
}

function academicYearEndDate(academicYear: string): Date {
  const endYearSuffix = Number(academicYear.slice(5, 7));
  const startYear = Number(academicYear.slice(0, 4));
  const century = Math.floor(startYear / 100) * 100;
  const endYear = Number.isFinite(endYearSuffix) ? century + endYearSuffix : startYear + 1;
  return new Date(Date.UTC(endYear, 6, 31, 23, 59, 59));
}
