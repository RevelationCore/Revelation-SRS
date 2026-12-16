import { randomUUID } from 'node:crypto';

import { and, eq, isNull, sql } from 'drizzle-orm';
import {
  assessmentComponents,
  enrolments,
  marks,
  moduleRegistrations,
  moduleResults,
  reassessmentPlans,
  type Db,
  withTenantContext,
  enrolmentCurrent,
} from '@revelation-srs/db';
import {
  EVENT_TYPES,
  NotFoundError,
  RuleNotConfiguredError,
} from '@revelation-srs/domain';
import type { AssessmentModuleResultCalculatedV1Payload } from '@revelation-srs/domain';

import type { EventOutbox } from '../integration-bus/event-outbox.js';
import { RuleTrace, type RuleVersionCitation, type RulesEngine } from '../rules-engine/engine.js';
import { clockNow } from '../clock.js';
import type { AutomatedOutcomeGate } from '../privacy/automated-outcome-gate.js';

import { assertNotLocked } from './lock.js';

export interface ModuleResultDto {
  moduleResultId: string;
  moduleRegistrationId: string;
  aggregateMark: number;
  resultCode: string;
  locked: boolean;
  calculatedAt: Date;
  /** The rules this result used (D-35); empty for results calculated before that was recorded. */
  ruleVersions: RuleVersionCitation[];
  validFrom: Date;
  validTo: Date | null;
  recordedAt: Date;
  recordedUntil: Date | null;
}

interface RegistrationContext {
  moduleRegistrationId: string;
  personId: string;
  moduleOfferingId: string;
  programmeId: string | null;
}

interface ComponentMark {
  assessmentComponentId: string;
  weighting: number;
  passMarkOverride: number | null;
  adjustedMark: number | null;
}

type Tx = Parameters<Parameters<typeof withTenantContext>[2]>[0];

/**
 * BL-386: a caller that already holds a transaction (a mark insert or
 * correction) passes it, so the mark and the new result commit together; the
 * caller then publishes the event ids it is given.
 */
export interface InTransaction {
  tx: Tx;
  eventIds: string[];
}

export class ModuleResultService {
  constructor(
    private readonly db: Db,
    /** Domain events commit with the change (ADR-038). */
    private readonly events: EventOutbox,
    private readonly rules: RulesEngine,
  ) {}

  #gate: AutomatedOutcomeGate | null = null;

  /**
   * ADR-040 4.4 (BL-625): a module result is a calculation, so it is not
   * recalculated for a student whose processing is paused (site
   * 'assessment.module-result'). The marks are still recorded; the next
   * board pack after the restriction is lifted or rules:assessment released
   * recalculates the result (recalculateHeld).
   */
  useAutomatedOutcomeGate(gate: AutomatedOutcomeGate): void {
    this.#gate = gate;
  }

  /** Runs fn in the caller's transaction when there is one, else in a new one. */
  #within<T>(tenantId: string, inTx: InTransaction | undefined, fn: (tx: Tx) => Promise<T>): Promise<T> {
    return inTx ? fn(inTx.tx) : withTenantContext(this.db, tenantId, fn);
  }

  async recalculate(moduleRegistrationId: string, tenantId: string, inTx?: InTransaction): Promise<string | null> {
    const registration = await this.#getRegistrationContext(moduleRegistrationId, tenantId, inTx);
    if (await this.#gate?.calculationHeld(tenantId, registration.personId, 'assessment')) return null;
    const components = await this.#getComponentMarks(registration.moduleOfferingId, moduleRegistrationId, tenantId, inTx);

    if (components.every((component) => component.adjustedMark === null)) {
      return null;
    }

    const current = await this.#getCurrentResult(moduleRegistrationId, tenantId, inTx);
    if (current) assertNotLocked(current, 'ModuleResult', current.moduleResultId);

    const trace = new RuleTrace();
    const uncapped = roundMark(
      components.reduce(
        (total, component) => total + ((component.adjustedMark ?? 0) * component.weighting) / 100,
        0,
      ),
    );
    // A repeat registration's result is capped by its reassessment plan (D-43b).
    const plan = await this.#reassessmentCap(tenantId, moduleRegistrationId, inTx);
    let aggregateMark = uncapped;
    if (plan) {
      trace.cite({
        ruleTypeCode: 'resit-mark-cap', ruleKey: null, ruleId: null, versionId: null, programmeId: null, validFrom: null,
        source: 'reassessment-plan', planId: plan.id, value: { cap: plan.markCap, uncappedMark: uncapped },
      });
      aggregateMark = Math.min(uncapped, plan.markCap);
    }
    const resultCode = await this.#deriveResultCode(tenantId, registration, components, aggregateMark, trace);
    const moduleResultId = current?.moduleResultId ?? randomUUID();
    const now = clockNow();

    const eventIds: string[] = inTx?.eventIds ?? [];

    await this.#within(tenantId, inTx, async (tx) => {
      if (current) {
        await tx
          .update(moduleResults)
          .set({ recordedUntil: now, validTo: now })
          .where(
            and(
              eq(moduleResults.id, moduleResultId as `${string}-${string}-${string}-${string}-${string}`),
              eq(moduleResults.tenantId, tenantId as `${string}-${string}-${string}-${string}-${string}`),
              isNull(moduleResults.recordedUntil),
            ),
          );
      }

      await tx.insert(moduleResults).values({
        versionId: randomUUID(),
        id: moduleResultId as `${string}-${string}-${string}-${string}-${string}`,
        tenantId: tenantId as `${string}-${string}-${string}-${string}-${string}`,
        moduleRegistrationId: moduleRegistrationId as `${string}-${string}-${string}-${string}-${string}`,
        aggregateMark: aggregateMark.toFixed(2),
        resultCode,
        locked: current?.locked ?? false,
        calculatedAt: now,
        ruleVersions: trace.entries,
        validFrom: now,
        validTo: null,
        recordedAt: now,
        recordedUntil: null,
      });


      // Events commit with the change (ADR-038).
      const payload: AssessmentModuleResultCalculatedV1Payload = {
        moduleResultId,
        moduleRegistrationId,
        aggregateMark,
        resultCode,
      };
      eventIds.push(await this.events.enqueue(tx, { tenantId: tenantId, type: EVENT_TYPES.ASSESSMENT_MODULE_RESULT_CALCULATED, correlationId: moduleResultId, dataClassification: 'personal', payload: payload as unknown as Record<string, unknown> }));

    });

    // The caller publishes once its transaction commits.
    if (!inTx) await this.events.publishNow(tenantId, eventIds);

    return moduleResultId;
  }

  /**
   * The next natural run of a held module result (ADR-040 4.4, BL-625):
   * recalculates each of these registrations whose current marks are newer
   * than its result (or that has marks and no result), unless the result is
   * locked or the student's processing is still paused. Returns how many
   * were recalculated.
   */
  async recalculateHeld(tenantId: string, moduleRegistrationIds: string[]): Promise<number> {
    if (moduleRegistrationIds.length === 0) return 0;
    const ids = sql.join(moduleRegistrationIds.map((id) => sql`${id}::uuid`), sql`, `);
    const stale = await withTenantContext(this.db, tenantId, (tx) => tx.execute(sql`
      SELECT mr.id::text AS id
      FROM module_registration mr
      LEFT JOIN module_result r ON r.module_registration_id = mr.id AND r.tenant_id = mr.tenant_id AND r.recorded_until IS NULL
      WHERE mr.tenant_id = ${tenantId}::uuid AND mr.id IN (${ids}) AND mr.recorded_until IS NULL
        AND COALESCE(r.locked, false) = false
        AND EXISTS (
          SELECT 1 FROM mark m
          WHERE m.tenant_id = mr.tenant_id AND m.module_registration_id = mr.id AND m.recorded_until IS NULL
            AND (r.id IS NULL OR m.recorded_at > r.calculated_at)
        )`)) as unknown as Array<{ id: string }>;
    let recalculated = 0;
    for (const { id } of stale) {
      if (await this.recalculate(id, tenantId)) recalculated += 1;
    }
    return recalculated;
  }

  /**
   * Bypasses assertNotLocked to apply an authorised post-ratification amendment.
   * Only callable from CorrectionService.applyAmendment — not exposed via any route.
   * Returns the before-value snapshot for the amendment ledger.
   */
  async applyLockedAmendment(
    moduleResultId: string,
    tenantId: string,
    patch: { aggregateMark?: number; resultCode?: string },
    _actorId: string,
  ): Promise<ModuleResultDto> {
    const rows = await withTenantContext(this.db, tenantId, async (tx) =>
      tx.select().from(moduleResults).where(and(
        eq(moduleResults.id,       moduleResultId as `${string}-${string}-${string}-${string}-${string}`),
        eq(moduleResults.tenantId, tenantId       as `${string}-${string}-${string}-${string}-${string}`),
        isNull(moduleResults.recordedUntil),
      )).limit(1),
    );
    const current = rows[0] ? moduleResultToDto(rows[0]) : null;
    if (!current) throw new NotFoundError('ModuleResult', moduleResultId);

    const now = clockNow();
    const aggregateMark = patch.aggregateMark ?? current.aggregateMark;
    const resultCode    = patch.resultCode    ?? current.resultCode;

    await withTenantContext(this.db, tenantId, async (tx) => {
      await tx.update(moduleResults)
        .set({ recordedUntil: now })
        .where(and(
          eq(moduleResults.id,       moduleResultId as `${string}-${string}-${string}-${string}-${string}`),
          eq(moduleResults.tenantId, tenantId       as `${string}-${string}-${string}-${string}-${string}`),
          isNull(moduleResults.recordedUntil),
        ));

      await tx.insert(moduleResults).values({
        versionId:            randomUUID(),
        id:                   moduleResultId as `${string}-${string}-${string}-${string}-${string}`,
        tenantId:             tenantId as `${string}-${string}-${string}-${string}-${string}`,
        moduleRegistrationId: current.moduleRegistrationId as `${string}-${string}-${string}-${string}-${string}`,
        aggregateMark:        aggregateMark.toFixed(2),
        resultCode,
        locked:               true,
        calculatedAt:         now,
        validFrom:            current.validFrom,
        validTo:              current.validTo,
        recordedAt:           now,
        recordedUntil:        null,
      });
    });

    return current;
  }

  async getResult(moduleRegistrationId: string, tenantId: string): Promise<ModuleResultDto> {
    await this.#getRegistrationContext(moduleRegistrationId, tenantId);
    const current = await this.#getCurrentResult(moduleRegistrationId, tenantId);
    if (!current) throw new NotFoundError('ModuleResult', moduleRegistrationId);
    return current;
  }

  /**
   * Whether the registry has published this registration's result to the
   * student (BL-470). Ratification only locks a result and opens its
   * result_publication as 'locked'; the student may see it once that
   * publication is 'published'. The publication must come from a board whose
   * year and period cover the module, decided on a pack that held a profile for
   * the student's enrolment and did not hold them back (BL-625): an earlier
   * board's publication does not release a result a later board ratified.
   */
  async isPublishedToStudent(moduleRegistrationId: string, tenantId: string): Promise<boolean> {
    const rows = await withTenantContext(this.db, tenantId, (tx) => tx.execute(sql`
      SELECT 1
      FROM module_registration mr
      JOIN module_offering mo ON mo.id = mr.module_offering_id AND mo.tenant_id = mr.tenant_id
      JOIN academic_period ap ON ap.id = mo.academic_period_id AND ap.tenant_id = mr.tenant_id
      JOIN exam_board_candidate_profile cp ON cp.enrolment_id = mr.enrolment_id AND cp.tenant_id = mr.tenant_id
        AND (cp.profile_data -> 'held') IS NULL
      JOIN exam_board_decision d ON d.data_pack_id = cp.data_pack_id AND d.tenant_id = mr.tenant_id
      JOIN ratification_record rr ON rr.exam_board_decision_id = d.id AND rr.tenant_id = mr.tenant_id
      JOIN exam_board b ON b.id = rr.exam_board_id AND b.tenant_id = mr.tenant_id
      JOIN result_publication p ON p.ratification_record_id = rr.id AND p.tenant_id = mr.tenant_id
      WHERE mr.tenant_id = ${tenantId}::uuid AND mr.id = ${moduleRegistrationId}::uuid AND mr.recorded_until IS NULL
        AND p.status_code = 'published'
        AND b.academic_year = ap.academic_year
        AND (b.academic_period_id IS NULL OR b.academic_period_id = mo.academic_period_id)
      LIMIT 1`)) as unknown as unknown[];
    return rows.length > 0;
  }

  async getResultHistory(moduleRegistrationId: string, tenantId: string): Promise<ModuleResultDto[]> {
    await this.#getRegistrationContext(moduleRegistrationId, tenantId);
    const rows = await withTenantContext(this.db, tenantId, async (tx) =>
      tx
        .select()
        .from(moduleResults)
        .where(
          and(
            eq(moduleResults.moduleRegistrationId, moduleRegistrationId as `${string}-${string}-${string}-${string}-${string}`),
            eq(moduleResults.tenantId, tenantId as `${string}-${string}-${string}-${string}-${string}`),
          ),
        )
        .orderBy(moduleResults.recordedAt),
    );

    return rows.map(moduleResultToDto);
  }

  async #getRegistrationContext(
    moduleRegistrationId: string,
    tenantId: string,
    inTx?: InTransaction,
  ): Promise<RegistrationContext> {
    const rows = await this.#within(tenantId, inTx, async (tx) =>
      tx
        .select({
          moduleRegistrationId: moduleRegistrations.id,
          personId: enrolments.personId,
          moduleOfferingId: moduleRegistrations.moduleOfferingId,
          programmeId: enrolments.programmeId,
        })
        .from(moduleRegistrations)
        .innerJoin(enrolments, eq(moduleRegistrations.enrolmentId, enrolments.id))
        .where(
          and(
            eq(moduleRegistrations.id, moduleRegistrationId as `${string}-${string}-${string}-${string}-${string}`),
            eq(moduleRegistrations.tenantId, tenantId as `${string}-${string}-${string}-${string}-${string}`),
            eq(enrolments.tenantId, tenantId as `${string}-${string}-${string}-${string}-${string}`),
            isNull(moduleRegistrations.recordedUntil),
            enrolmentCurrent(),
          ),
        )
        .limit(1),
    );

    const row = rows[0];
    if (!row) throw new NotFoundError('ModuleRegistration', moduleRegistrationId);
    return row;
  }

  async #getComponentMarks(
    moduleOfferingId: string,
    moduleRegistrationId: string,
    tenantId: string,
    inTx?: InTransaction,
  ): Promise<ComponentMark[]> {
    const rows = await this.#within(tenantId, inTx, async (tx) =>
      tx
        .select({
          assessmentComponentId: assessmentComponents.id,
          weighting: assessmentComponents.weighting,
          passMarkOverride: assessmentComponents.passMarkOverride,
          adjustedMark: marks.adjustedMark,
          attemptNumber: marks.attemptNumber,
        })
        .from(assessmentComponents)
        .leftJoin(
          marks,
          and(
            eq(marks.assessmentComponentId, assessmentComponents.id),
            eq(marks.moduleRegistrationId, moduleRegistrationId as `${string}-${string}-${string}-${string}-${string}`),
            eq(marks.tenantId, tenantId as `${string}-${string}-${string}-${string}-${string}`),
            isNull(marks.recordedUntil),
          ),
        )
        .where(
          and(
            eq(assessmentComponents.moduleOfferingId, moduleOfferingId as `${string}-${string}-${string}-${string}-${string}`),
            eq(assessmentComponents.tenantId, tenantId as `${string}-${string}-${string}-${string}-${string}`),
          ),
        ),
    );

    const bestByComponent = new Map<string, ComponentMark & { attemptNumber: number }>();
    for (const row of rows) {
      const candidate = {
        assessmentComponentId: row.assessmentComponentId,
        weighting: row.weighting,
        passMarkOverride: row.passMarkOverride === null ? null : Number(row.passMarkOverride),
        adjustedMark: row.adjustedMark === null ? null : Number(row.adjustedMark),
        attemptNumber: row.attemptNumber ?? 0,
      };
      const current = bestByComponent.get(candidate.assessmentComponentId);
      if (!current || candidate.attemptNumber >= current.attemptNumber) {
        bestByComponent.set(candidate.assessmentComponentId, candidate);
      }
    }

    return [...bestByComponent.values()].map(({ attemptNumber: _attemptNumber, ...component }) => component);
  }

  async #getCurrentResult(moduleRegistrationId: string, tenantId: string, inTx?: InTransaction): Promise<ModuleResultDto | null> {
    const rows = await this.#within(tenantId, inTx, async (tx) =>
      tx
        .select()
        .from(moduleResults)
        .where(
          and(
            eq(moduleResults.moduleRegistrationId, moduleRegistrationId as `${string}-${string}-${string}-${string}-${string}`),
            eq(moduleResults.tenantId, tenantId as `${string}-${string}-${string}-${string}-${string}`),
            isNull(moduleResults.recordedUntil),
          ),
        )
        .limit(1),
    );

    return rows[0] ? moduleResultToDto(rows[0]) : null;
  }

  async #deriveResultCode(
    tenantId: string,
    registration: RegistrationContext,
    components: ComponentMark[],
    aggregateMark: number,
    trace: RuleTrace,
  ): Promise<string> {
    if (components.some((component) => component.adjustedMark === null)) {
      return 'deferred';
    }

    const defaultPassMark = await this.#getDefaultPassMark(tenantId, registration.programmeId, trace);
    for (const component of components) {
      if (component.passMarkOverride === null) continue;
      trace.cite({
        ruleTypeCode: 'pass-mark', ruleKey: null, ruleId: null, versionId: null, programmeId: null, validFrom: null,
        source: 'component-override', componentId: component.assessmentComponentId, value: { mark: component.passMarkOverride },
      });
    }
    const componentFailed = components.some((component) =>
      component.adjustedMark !== null
      && component.adjustedMark < (component.passMarkOverride ?? defaultPassMark),
    );

    if (componentFailed) return 'fail';
    return aggregateMark >= defaultPassMark ? 'pass' : 'fail';
  }

  async #getDefaultPassMark(tenantId: string, programmeId: string | null, trace: RuleTrace): Promise<number> {
    const ctx = { tenantId, programmeId: programmeId ?? '' };
    try {
      return await this.rules.getPassMark(ctx, trace);
    } catch (err) {
      if (!(err instanceof RuleNotConfiguredError)) throw err;
      return (await this.rules.builtInDefault(ctx, 'pass-mark', 'undergraduate-default', { mark: 40 }, trace)).mark;
    }
  }

  /** The cap of an open reassessment plan this registration repeats, if it has one. */
  async #reassessmentCap(tenantId: string, moduleRegistrationId: string, inTx?: InTransaction): Promise<{ id: string; markCap: number } | null> {
    const [plan] = await this.#within(tenantId, inTx, (tx) => tx.select({ id: reassessmentPlans.id, markCap: reassessmentPlans.markCap })
      .from(reassessmentPlans)
      .where(and(
        eq(reassessmentPlans.tenantId, tenantId as `${string}-${string}-${string}-${string}-${string}`),
        eq(reassessmentPlans.repeatModuleRegistrationId, moduleRegistrationId as `${string}-${string}-${string}-${string}-${string}`),
      ))
      .limit(1));
    return plan && plan.markCap !== null ? { id: plan.id, markCap: plan.markCap } : null;
  }

  /** How a result was calculated (D-35): the version's rule citations and the marks it aggregated. */
  async getEvidence(tenantId: string, moduleResultId: string): Promise<ModuleResultDto & { versionId: string }> {
    const [row] = await withTenantContext(this.db, tenantId, (tx) => tx.select().from(moduleResults).where(and(
      eq(moduleResults.id, moduleResultId as `${string}-${string}-${string}-${string}-${string}`),
      eq(moduleResults.tenantId, tenantId as `${string}-${string}-${string}-${string}-${string}`),
      isNull(moduleResults.recordedUntil),
    )).limit(1));
    if (!row) throw new NotFoundError('ModuleResult', moduleResultId);
    return { ...moduleResultToDto(row), versionId: row.versionId };
  }
}

function moduleResultToDto(row: typeof moduleResults.$inferSelect): ModuleResultDto {
  return {
    moduleResultId: row.id,
    moduleRegistrationId: row.moduleRegistrationId,
    aggregateMark: Number(row.aggregateMark),
    resultCode: row.resultCode,
    locked: row.locked,
    calculatedAt: row.calculatedAt,
    ruleVersions: (row.ruleVersions ?? []) as RuleVersionCitation[],
    validFrom: row.validFrom,
    validTo: row.validTo,
    recordedAt: row.recordedAt,
    recordedUntil: row.recordedUntil,
  };
}

function roundMark(value: number): number {
  return Math.round(value * 100) / 100;
}
