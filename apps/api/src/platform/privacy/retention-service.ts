/**
 * Retention Enforcement Service — NFR-PRIV-003
 *
 * Finds what has passed its retention period, per record class (BL-478; see
 * record-classes.ts). Each class's period is the institution's schedule for
 * it, else the product default, else none (kept: adoption checklist A-38).
 *
 * - A person's identity is anonymised only when every class held about them
 *   is due: the student record, and their finance, research degree, award
 *   and rights-request records where they have any. With no award-record
 *   schedule, award holders are flagged for the DPO.
 * - A class with its own disposal is disposed of on its own when it falls
 *   due (BL-551): a closed rights-request case is deleted after its period.
 *
 * Open work about the person stops both: a record hold (on the person, an
 * enrolment or the case: including appeal, complaint, ombudsman and ICO
 * complaint holds), a processing restriction, an open rights request, any
 * open business case about the person or their enrolments (an appeal,
 * complaint, status case or leaver closure), or an open post-ratification
 * appeal (BL-284, BL-464).
 *
 * Disposal takes two people (BL-327):
 *   dry run:  identify what is due, make no changes (runRetentionSweep).
 *   prepare:  a DPO stores the dry run's disposals as a plan.
 *   approve:  a different person holding retention:approve approves it.
 *   execute:  only an approved plan is applied, only if every item in it
 *             is still due, and each disposal gets a certificate.
 *
 * Retention policy source: docs/requirements/data-subject-register.md
 */

import { createHash, randomUUID } from 'node:crypto';

import { and, asc, eq, sql } from 'drizzle-orm';
import {
  persons,
  recordDispositions,
  retentionAssignments,
  retentionDisposalPlanItems,
  retentionDisposalPlans,
  retentionSchedules,
  withTenantContext,
  type Db,
  type RetentionDisposalPlan,
  type TenantScopedDb,
  enrolmentCurrentSql,
} from '@revelation-srs/db';
import { ConflictError, EVENT_TYPES, ForbiddenError, NotFoundError, ValidationError, type PrivacyPersonAnonymisedV1Payload } from '@revelation-srs/domain';

import { clockNow } from '../clock.js';
import type { AuditService } from '../audit/service.js';
import type { DeliveryService } from '../delivery/delivery-service.js';
import { requestDisposalNotices } from '../delivery/producers/disposal-notices.js';
import type { EventOutbox } from '../integration-bus/event-outbox.js';

import { applyDisposalInventory, type DisposalTarget } from './disposal.js';
import { classVerdict, longestPeriod, monthsBefore, resolvePeriods, type ClassPeriod } from './record-classes.js';

export { longestPeriod, monthsBefore, type RetentionPeriod } from './record-classes.js';

export type RetentionAction =
  | 'anonymised' | 'flagged-for-dpo' | 'skipped-award-hold'
  // BL-284: anonymisation is irreversible, so anything that says the record
  // must be kept, or is in use for the person's own rights, stops it.
  | 'skipped-hold' | 'skipped-restriction' | 'skipped-open-request' | 'skipped-schedule'
  // BL-464: an appeal, complaint, status case or leaver closure still open.
  | 'skipped-open-case';

/** A record class disposed of on its own (BL-551). */
export type ClassDisposalAction = 'deleted' | 'skipped-hold' | 'skipped-restriction' | 'skipped-open-request';

export interface ClassDisposalDetail {
  recordClass: string;
  entityType:  'individual_rights_request';
  entityId:    string;
  personId:    string;
  action:      ClassDisposalAction;
  reason?:     string;
}

export interface RetentionSweepResult {
  tenantId:   string;
  dryRun:     boolean;
  checkedAt:  string;
  /** Each record class's period and where it came from (BL-478). */
  periods:    ClassPeriod[];
  eligible:   number;
  anonymised: number;
  flagged:    number;
  skipped:    number;
  /** People whose student record is past its period, and what happens to each. */
  details:    Array<{ personId: string; action: RetentionAction; reason?: string }>;
  /** Records past their own class's period, disposed of on their own (BL-551). */
  classDisposals: ClassDisposalDetail[];
}

type PersonRow = {
  person_id:           string;
  end_of_study:        string;
  last_award_date:     string | null;
  has_finance:         boolean;
  has_research:        boolean;
  last_request_closed: string | null;
  has_hold:            boolean;
  has_restriction:     boolean;
  has_open_request:    boolean;
  open_case_processes: string | null;
  has_open_appeal:     boolean;
  schedule_not_due:    boolean;
};

type RequestRow = {
  request_id:       string;
  person_id:        string;
  closed_at:        string;
  has_hold:         boolean;
  has_restriction:  boolean;
  has_open_request: boolean;
};

interface PlanItem {
  recordClass: string;
  entityType:  'person' | 'individual_rights_request';
  entityId:    string;
  personId:    string;
  action:      'anonymised' | 'deleted';
}

/** The ISO date `months` calendar months after `isoDate`. */
const monthsAfter = (isoDate: string, months: number) => monthsBefore(isoDate, -months);

const flag = (v: unknown) => v === true || String(v) === 't';
const iso = (v: unknown) => (v instanceof Date ? v.toISOString() : String(v)).slice(0, 10);

export class RetentionEnforcementService {
  constructor(
    private readonly db: Db,
    private readonly audit: AuditService,
  ) {}

  #delivery: DeliveryService | null = null;
  #events: EventOutbox | null = null;

  /**
   * BL-291: who outside core is told of an anonymisation, in its transaction:
   * each delivery flow that received the person's data (a ledger item, with
   * its acknowledgement), and the modules (srs.privacy.person-anonymised).
   */
  useNotices(delivery: DeliveryService, events: EventOutbox): void {
    this.#delivery = delivery;
    this.#events = events;
  }

  /**
   * Dry run: what the sweep would dispose of, flag for the DPO or skip, and
   * why. Makes no changes. Disposal itself goes through an approved plan
   * (preparePlan, approvePlan, executePlan); dryRun=false is refused.
   */
  async runRetentionSweep(tenantId: string, dryRun = true): Promise<RetentionSweepResult> {
    if (!dryRun) {
      throw new ConflictError('Retention disposal needs an approved plan (BL-327): prepare one with POST /admin/retention/plans, have a second person approve it, then execute it');
    }
    const { checkedAt, periods, details, classDisposals } = await this.#evaluate(tenantId);
    return {
      tenantId,
      dryRun: true,
      checkedAt: checkedAt.toISOString(),
      periods,
      eligible:   details.length,
      anonymised: details.filter((d) => d.action === 'anonymised').length,
      flagged:    details.filter((d) => d.action === 'flagged-for-dpo').length,
      skipped:    details.filter((d) => d.action.startsWith('skipped')).length,
      details,
      classDisposals,
    };
  }

  /** Stores the dry run's disposals as a plan for a second person to approve. */
  async preparePlan(tenantId: string, actorId: string): Promise<RetentionPlanDto> {
    const { periods, details, classDisposals } = await this.#evaluate(tenantId);
    const items = planItems(details, classDisposals);
    if (items.length === 0) {
      const student = periods.find((p) => p.recordClass === 'student-record');
      throw new ValidationError(student?.period === null && classDisposals.length === 0
        ? 'No student-record retention schedule is set, so no one is due for disposal (A-38)'
        : 'Nothing is due for disposal, so there is nothing to plan');
    }
    const id = randomUUID();
    await withTenantContext(this.db, tenantId, async (tx) => {
      await tx.insert(retentionDisposalPlans).values({
        id, tenantId: tenantId as Uuid, statusCode: 'prepared', preparedBy: actorId, preparedAt: clockNow(), planHash: planHash(items),
      });
      await tx.insert(retentionDisposalPlanItems).values(items.map((i) => ({
        tenantId: tenantId as Uuid, planId: id, personId: i.personId as Uuid, actionCode: i.action,
        recordClassCode: i.recordClass, entityType: i.entityType, entityId: i.entityId as Uuid,
      })));
    });
    for (const d of details.filter((x) => x.action === 'flagged-for-dpo')) {
      await this.audit.record({
        tenantId, entityType: 'person', entityId: d.personId, actionType: 'update', actorType: 'user', actorId,
        reasonCode: 'retention-dpo-flag',
        reasonText: 'Person has award record with no award-record retention schedule; flagged for DPO review rather than auto-anonymised.',
      });
    }
    await this.#auditPlan(tenantId, id, actorId, 'retention-plan-prepared', `Disposal plan prepared for ${items.length} item(s)`);
    return this.getPlan(tenantId, id);
  }

  async getPlan(tenantId: string, planId: string): Promise<RetentionPlanDto> {
    const { plan, items } = await this.#loadPlan(tenantId, planId);
    return toPlanDto(plan, items);
  }

  async listPlans(tenantId: string): Promise<RetentionPlanDto[]> {
    const rows = await withTenantContext(this.db, tenantId, (tx) =>
      tx.select().from(retentionDisposalPlans).where(eq(retentionDisposalPlans.tenantId, tenantId as Uuid)).orderBy(asc(retentionDisposalPlans.preparedAt)));
    return Promise.all(rows.map((p) => this.getPlan(tenantId, p.id)));
  }

  /** A second person approves; the preparer never can. */
  async approvePlan(tenantId: string, planId: string, actorId: string): Promise<RetentionPlanDto> {
    const { plan } = await this.#loadPlan(tenantId, planId);
    if (plan.preparedBy === actorId) throw new ForbiddenError('A disposal plan is approved by someone other than the person who prepared it');
    const updated = await withTenantContext(this.db, tenantId, (tx) => tx.update(retentionDisposalPlans)
      .set({ statusCode: 'approved', approvedBy: actorId, approvedAt: clockNow() })
      .where(and(eq(retentionDisposalPlans.id, planId as Uuid), eq(retentionDisposalPlans.statusCode, 'prepared')))
      .returning({ id: retentionDisposalPlans.id }));
    if (updated.length === 0) throw new ConflictError(`Only a prepared plan can be approved; this one is ${plan.statusCode}`);
    await this.#auditPlan(tenantId, planId, actorId, 'retention-plan-approved', 'Disposal plan approved');
    return this.getPlan(tenantId, planId);
  }

  async rejectPlan(tenantId: string, planId: string, actorId: string, reason: string): Promise<RetentionPlanDto> {
    const { plan } = await this.#loadPlan(tenantId, planId);
    if (plan.preparedBy === actorId) throw new ForbiddenError('A disposal plan is rejected by someone other than the person who prepared it');
    const updated = await withTenantContext(this.db, tenantId, (tx) => tx.update(retentionDisposalPlans)
      .set({ statusCode: 'rejected', rejectedBy: actorId, rejectedAt: clockNow(), rejectionReason: reason })
      .where(and(eq(retentionDisposalPlans.id, planId as Uuid), eq(retentionDisposalPlans.statusCode, 'prepared')))
      .returning({ id: retentionDisposalPlans.id }));
    if (updated.length === 0) throw new ConflictError(`Only a prepared plan can be rejected; this one is ${plan.statusCode}`);
    // The rejection reason stays on the plan (rejection_reason), never in the audit trail (BL-489).
    await this.#auditPlan(tenantId, planId, actorId, 'retention-plan-rejected', 'Disposal plan rejected');
    return this.getPlan(tenantId, planId);
  }

  /**
   * Applies an approved plan, all or nothing: refused if anything in it is no
   * longer due (a hold, restriction, request, open case or new enrolment
   * since it was prepared). Each disposal gets a record_disposition with a
   * certificate reference. A plan executes once.
   */
  async executePlan(tenantId: string, planId: string, actorId: string): Promise<RetentionExecutionResult> {
    const { plan, items } = await this.#loadPlan(tenantId, planId);
    if (plan.statusCode !== 'approved') throw new ConflictError(`Only an approved plan can be executed; this one is ${plan.statusCode}`);
    if (planHash(items) !== plan.planHash) throw new ConflictError('The plan\'s contents no longer match what was approved');

    const personIds = items.filter((i) => i.entityType === 'person').map((i) => i.entityId);
    const requestIds = items.filter((i) => i.entityType === 'individual_rights_request').map((i) => i.entityId);
    const { details, classDisposals } = await this.#evaluate(tenantId, { personIds, requestIds });
    const stillDue = new Set(planItems(details, classDisposals).map(itemKey));
    const changed = items.filter((i) => !stillDue.has(itemKey(i))).map((i) => {
      const why = i.entityType === 'person'
        ? details.find((d) => d.personId === i.entityId)?.reason
        : classDisposals.find((d) => d.entityId === i.entityId)?.reason;
      return `${i.entityType} ${i.entityId} (${why ?? 'no longer past retention'})`;
    });
    if (changed.length > 0) {
      throw new ConflictError(`Eligibility changed since the plan was prepared, so nothing was disposed of; prepare a new plan. Changed: ${changed.join(', ')}`);
    }

    const executedAt = clockNow();
    const certificates: Array<{ personId: string; recordClass: string; entityType: string; entityId: string; certificateRef: string }> = [];
    const eventIds: string[] = [];
    await withTenantContext(this.db, tenantId, async (tx) => {
      // Claim the plan first, so two executions cannot both run it.
      const claimed = await tx.update(retentionDisposalPlans)
        .set({ statusCode: 'executed', executedBy: actorId, executedAt })
        .where(and(eq(retentionDisposalPlans.id, planId as Uuid), eq(retentionDisposalPlans.statusCode, 'approved')))
        .returning({ id: retentionDisposalPlans.id });
      if (claimed.length === 0) throw new ConflictError('The plan was executed or changed by someone else');
      // Class disposals first, so a person anonymised in the same plan has
      // no case left pointing at a name.
      const ordered = [...items].sort((a, b) => (a.entityType === b.entityType ? 0 : a.entityType === 'person' ? 1 : -1));
      for (const [i, item] of ordered.entries()) {
        const certificateRef = `RDC-${planId.slice(0, 8).toUpperCase()}-${String(i + 1).padStart(4, '0')}`;
        let targets: unknown[];
        let notified: Record<string, unknown> | null = null;
        if (item.entityType === 'person') {
          // BL-291: every core store, by DISPOSAL_INVENTORY; then who outside core is told.
          targets = await applyDisposalInventory(tx, tenantId, item.entityId);
          await tx.update(persons).set({ retentionAnonymisedAt: executedAt })
            .where(and(eq(persons.tenantId, tenantId as Uuid), eq(persons.id, item.entityId as Uuid)));
          const flows = this.#delivery
            ? await requestDisposalNotices(this.#delivery, tx, tenantId, { personId: item.entityId, certificateRef, planId, effectiveAt: executedAt })
            : [];
          const eventId = this.#events ? await this.#events.enqueue(tx, {
            tenantId, type: EVENT_TYPES.PRIVACY_PERSON_ANONYMISED, correlationId: planId,
            payload: { personId: item.entityId, certificateRef, planId, anonymisedAt: executedAt.toISOString() } satisfies PrivacyPersonAnonymisedV1Payload,
          }) : null;
          if (eventId) eventIds.push(eventId);
          notified = { deliveryFlows: flows, moduleEvent: eventId ? { type: EVENT_TYPES.PRIVACY_PERSON_ANONYMISED, eventId } : null };
        } else {
          targets = await deleteRightsRequest(tx, tenantId, item.entityId);
        }
        await tx.insert(recordDispositions).values({
          tenantId: tenantId as Uuid, personId: item.personId as Uuid, disposalPlanId: planId as Uuid, certificateRef,
          dispositionTypeCode: item.action, executedAt, executedBy: actorId,
          recordClassCode: item.recordClass, entityType: item.entityType, entityId: item.entityId as Uuid,
          evidenceRef: `retention-disposal-plan:${planId}`, targets, notified,
        });
        certificates.push({ personId: item.personId, recordClass: item.recordClass, entityType: item.entityType, entityId: item.entityId, certificateRef });
      }
    });

    for (const c of certificates) {
      await this.audit.record({
        tenantId, entityType: c.entityType, entityId: c.entityId, actionType: 'update', actorType: 'user', actorId,
        reasonCode: c.entityType === 'person' ? 'retention-anonymised' : 'retention-deleted',
        reasonText: `${c.entityType === 'person' ? 'Personal data anonymised' : `Record class ${c.recordClass} deleted`} under disposal plan ${planId} (certificate ${c.certificateRef}), prepared by ${plan.preparedBy} and approved by ${plan.approvedBy ?? ''}; every applicable retention period had expired.`,
      });
    }
    await this.#auditPlan(tenantId, planId, actorId, 'retention-plan-executed', `Disposal plan executed for ${certificates.length} item(s)`);
    if (this.#events) await this.#events.publishNow(tenantId, eventIds);
    return {
      planId, executedAt: executedAt.toISOString(),
      anonymised: certificates.filter((c) => c.entityType === 'person').length,
      deleted:    certificates.filter((c) => c.entityType !== 'person').length,
      certificates,
    };
  }

  /**
   * BL-186 (BP-02-012 step 8): an approved leaver closure assigns the
   * institution's student-record schedule to the person, and its award-record
   * schedule to an award holder, with the date each falls due. Re-running it
   * (a later closure, a later award) only ever moves a date later. With no
   * schedule for a class nothing is assigned for it: the class is then kept
   * (A-38). Returns what was assigned.
   */
  async assignLeaverRetention(tenantId: string, personId: string, actorId: string): Promise<Array<{ recordClass: string; retentionScheduleId: string; scheduledDisposalDate: string | null }>> {
    const assigned = await withTenantContext(this.db, tenantId, async (tx) => {
      const schedules = await tx.select().from(retentionSchedules).where(eq(retentionSchedules.tenantId, tenantId as Uuid));
      const [dates] = await tx.execute(sql`
        SELECT (SELECT max(e.actual_end_date)::text FROM enrolment e
                WHERE e.tenant_id = ${tenantId}::uuid AND e.person_id = ${personId}::uuid AND ${enrolmentCurrentSql('e')}) AS end_of_study,
               (SELECT max(a.award_date)::text FROM award a
                WHERE a.tenant_id = ${tenantId}::uuid AND a.person_id = ${personId}::uuid AND a.recorded_until IS NULL) AS last_award`) as unknown as Array<{ end_of_study: string | null; last_award: string | null }>;
      const out: Array<{ recordClass: string; retentionScheduleId: string; scheduledDisposalDate: string | null }> = [];
      for (const [recordClass, trigger, from] of [
        ['student-record', 'end-of-study', dates?.end_of_study ?? null],
        ['award-record', 'award-conferred', dates?.last_award ?? null],
      ] as const) {
        if (!from) continue;
        const own = schedules.filter((x) => x.entityType === recordClass && x.triggerEventCode === trigger);
        const period = longestPeriod(own.map((x) => x.retentionPeriodMonths));
        if (period === null) continue;
        // The schedule that sets the period: a permanent one, else the longest.
        const chosen = own.find((x) => (period === 'permanent' ? !/^\d+$/.test(x.retentionPeriodMonths.trim()) : Number(x.retentionPeriodMonths.trim()) === period))!;
        const due = period === 'permanent' ? null : monthsAfter(from.slice(0, 10), period);
        const [existing] = await tx.select().from(retentionAssignments).where(and(
          eq(retentionAssignments.tenantId, tenantId as Uuid), eq(retentionAssignments.entityType, 'person'),
          eq(retentionAssignments.entityId, personId as Uuid), eq(retentionAssignments.retentionScheduleId, chosen.id),
        ));
        let finalDate = due;
        if (!existing) {
          await tx.insert(retentionAssignments).values({
            tenantId: tenantId as Uuid, retentionScheduleId: chosen.id, entityType: 'person', entityId: personId as Uuid,
            assignedAt: clockNow(), scheduledDisposalDate: due,
          });
        } else if (existing.scheduledDisposalDate === null || (due !== null && due <= existing.scheduledDisposalDate)) {
          finalDate = existing.scheduledDisposalDate; // never earlier than already assigned
        } else {
          await tx.update(retentionAssignments).set({ scheduledDisposalDate: due }).where(eq(retentionAssignments.id, existing.id));
        }
        out.push({ recordClass, retentionScheduleId: chosen.id, scheduledDisposalDate: finalDate });
      }
      return out;
    });
    for (const a of assigned) {
      await this.audit.record({
        tenantId, entityType: 'person', entityId: personId, actionType: 'update', actorType: 'user', actorId,
        reasonCode: 'retention-assigned-at-closure',
        reasonText: `Retention schedule for ${a.recordClass} assigned at leaver closure; due ${a.scheduledDisposalDate ?? 'never (kept permanently)'}`,
      });
    }
    return assigned;
  }

  async #loadPlan(tenantId: string, planId: string): Promise<{ plan: RetentionDisposalPlan; items: PlanItem[] }> {
    return withTenantContext(this.db, tenantId, async (tx) => {
      const [plan] = await tx.select().from(retentionDisposalPlans)
        .where(and(eq(retentionDisposalPlans.id, planId as Uuid), eq(retentionDisposalPlans.tenantId, tenantId as Uuid)));
      if (!plan) throw new NotFoundError('Retention disposal plan', planId);
      const rows = await tx.select().from(retentionDisposalPlanItems).where(eq(retentionDisposalPlanItems.planId, planId as Uuid));
      const items = rows.map((r): PlanItem => ({
        recordClass: r.recordClassCode, entityType: r.entityType as PlanItem['entityType'], entityId: r.entityId,
        personId: r.personId, action: r.actionCode as PlanItem['action'],
      })).sort((a, b) => itemKey(a).localeCompare(itemKey(b)));
      return { plan, items };
    });
  }

  async #auditPlan(tenantId: string, planId: string, actorId: string, reasonCode: string, reasonText: string): Promise<void> {
    await this.audit.record({
      tenantId, entityType: 'retention_disposal_plan', entityId: planId, actionType: 'update', actorType: 'user', actorId, reasonCode, reasonText,
    });
  }

  /** Each record class's period, from the institution's schedules or the product default. */
  async #periods(tenantId: string): Promise<ClassPeriod[]> {
    const rows = await withTenantContext(this.db, tenantId, (tx) => tx
      .select({ entityType: retentionSchedules.entityType, trigger: retentionSchedules.triggerEventCode, period: retentionSchedules.retentionPeriodMonths })
      .from(retentionSchedules)
      .where(eq(retentionSchedules.tenantId, tenantId as Uuid)));
    return resolvePeriods(rows);
  }

  /** What is past retention, and what the sweep may do with each (no changes). */
  async #evaluate(tenantId: string, only?: { personIds: string[]; requestIds: string[] }): Promise<{
    checkedAt: Date; periods: ClassPeriod[]; details: RetentionSweepResult['details']; classDisposals: ClassDisposalDetail[];
  }> {
    const checkedAt = clockNow();
    const today     = checkedAt.toISOString().slice(0, 10);
    const periods   = await this.#periods(tenantId);
    const period    = (code: string) => periods.find((p) => p.recordClass === code)!;
    const student   = period('student-record');

    const details: RetentionSweepResult['details'] = [];
    // No student-record period, or a permanent one: nobody is past it (A-38).
    if (typeof student.period === 'number' && (!only || only.personIds.length > 0)) {
      const rows = await this.#personRows(tenantId, today, only?.personIds);
      for (const row of rows) {
        const personId = row.person_id;
        if (classVerdict(student, iso(row.end_of_study), today).due === false) continue;
        const skip = blocker(row);
        if (skip) { details.push({ personId, ...skip }); continue; }
        if (flag(row.schedule_not_due)) { details.push({ personId, action: 'skipped-schedule', reason: 'retention-schedule-not-due' }); continue; }
        // Every other class held about the person must be due too (BL-478).
        const held: Array<[ClassPeriod, string]> = [];
        if (flag(row.has_finance)) held.push([period('finance-record'), iso(row.end_of_study)]);
        if (flag(row.has_research)) held.push([period('research-record'), iso(row.end_of_study)]);
        if (row.last_request_closed) held.push([period('rights-request'), iso(row.last_request_closed)]);
        const notDue = held.map(([p, d]) => classVerdict(p, d, today)).find((v) => !v.due);
        if (notDue && !notDue.due) { details.push({ personId, action: 'skipped-schedule', reason: notDue.reason }); continue; }
        if (row.last_award_date) {
          const award = period('award-record');
          // No award-record schedule: award and transcript data may be kept
          // permanently, so the DPO decides.
          if (award.period === null) { details.push({ personId, action: 'flagged-for-dpo', reason: 'has-award-record' }); continue; }
          const v = classVerdict(award, iso(row.last_award_date), today);
          if (!v.due) { details.push({ personId, action: 'skipped-schedule', reason: v.reason }); continue; }
        }
        details.push({ personId, action: 'anonymised' });
      }
    }

    const classDisposals: ClassDisposalDetail[] = [];
    const requests = period('rights-request');
    if (typeof requests.period === 'number' && (!only || only.requestIds.length > 0)) {
      for (const row of await this.#requestRows(tenantId, only?.requestIds)) {
        if (!classVerdict(requests, iso(row.closed_at), today).due) continue;
        const base = { recordClass: 'rights-request', entityType: 'individual_rights_request' as const, entityId: row.request_id, personId: row.person_id };
        if (flag(row.has_hold)) classDisposals.push({ ...base, action: 'skipped-hold', reason: 'active-record-hold' });
        else if (flag(row.has_restriction)) classDisposals.push({ ...base, action: 'skipped-restriction', reason: 'active-processing-restriction' });
        else if (flag(row.has_open_request)) classDisposals.push({ ...base, action: 'skipped-open-request', reason: 'open-rights-request' });
        else classDisposals.push({ ...base, action: 'deleted' });
      }
    }
    return { checkedAt, periods, details, classDisposals };
  }

  /**
   * People whose enrolments have all ended (withdrawn or graduated, each
   * with an end date), with their end of study, the other classes held about
   * them, and anything that holds the record.
   */
  async #personRows(tenantId: string, today: string, personIds?: string[]): Promise<PersonRow[]> {
    return withTenantContext(this.db, tenantId, (tx) => tx.execute<PersonRow>(sql`
      WITH ended AS (
        SELECT e.person_id, e.tenant_id, max(e.actual_end_date) AS end_of_study
        FROM enrolment e
        WHERE e.tenant_id = ${tenantId}::uuid AND ${enrolmentCurrentSql('e')}
        GROUP BY e.person_id, e.tenant_id
        -- Every current enrolment has ended, with a known end date.
        HAVING bool_and(e.status_code IN ('withdrawn', 'graduated') AND e.actual_end_date IS NOT NULL)
      )
      SELECT
        x.person_id::text,
        x.end_of_study::text,
        -- A legal hold on the person or any of their enrolments.
        EXISTS (
          SELECT 1 FROM record_hold h
          JOIN retention_assignment ra ON ra.id = h.retention_assignment_id
          WHERE ra.tenant_id = x.tenant_id AND h.lifted_at IS NULL
            AND (ra.entity_id = x.person_id
                 OR ra.entity_id IN (SELECT e3.id FROM enrolment e3 WHERE e3.person_id = x.person_id AND e3.tenant_id = x.tenant_id))
        ) AS has_hold,
        -- A processing restriction (UK GDPR art. 18): the data may only be stored.
        EXISTS (
          SELECT 1 FROM processing_restriction r
          WHERE r.tenant_id = x.tenant_id AND r.person_id = x.person_id AND r.lifted_at IS NULL
        ) AS has_restriction,
        -- A rights request still being handled: destroying the data could be an
        -- offence (DPA 2018 s.173).
        EXISTS (
          SELECT 1 FROM individual_rights_request q
          JOIN business_case bc ON bc.id = q.business_case_id AND bc.tenant_id = q.tenant_id AND bc.recorded_until IS NULL
          WHERE q.tenant_id = x.tenant_id AND q.person_id = x.person_id
            AND bc.status_code NOT IN ('closed', 'withdrawn')
        ) AS has_open_request,
        -- BL-464: any other case still open about the person or their
        -- enrolments: an appeal, a complaint, a status case, a leaver closure.
        (
          SELECT string_agg(DISTINCT bc.process_id, ',' ORDER BY bc.process_id) FROM business_case bc
          WHERE bc.tenant_id = x.tenant_id AND bc.recorded_until IS NULL
            AND bc.status_code NOT IN ('closed', 'withdrawn')
            AND ((bc.subject_type = 'person' AND bc.subject_id = x.person_id)
                 OR (bc.subject_type = 'enrolment'
                     AND bc.subject_id IN (SELECT e4.id FROM enrolment e4 WHERE e4.person_id = x.person_id AND e4.tenant_id = x.tenant_id)))
        ) AS open_case_processes,
        -- BL-464: an academic appeal against a ratified result, not yet decided.
        EXISTS (
          SELECT 1 FROM post_ratification_case pc
          WHERE pc.tenant_id = x.tenant_id AND pc.recorded_until IS NULL
            AND pc.case_type_code = 'appeal' AND pc.status_code NOT IN ('upheld', 'not-upheld', 'withdrawn', 'dismissed', 'not-eligible')
            AND pc.enrolment_id IN (SELECT e5.id FROM enrolment e5 WHERE e5.person_id = x.person_id AND e5.tenant_id = x.tenant_id)
        ) AS has_open_appeal,
        -- A schedule assigned to this person that is not yet due overrides the period.
        EXISTS (
          SELECT 1 FROM retention_assignment ra
          WHERE ra.tenant_id = x.tenant_id AND ra.entity_id = x.person_id
            AND ra.scheduled_disposal_date > ${today}::date
        ) AS schedule_not_due,
        -- BL-478: the other record classes held about the person.
        EXISTS (SELECT 1 FROM fee_liability f WHERE f.tenant_id = x.tenant_id AND f.person_id = x.person_id)
          OR EXISTS (SELECT 1 FROM support_award s WHERE s.tenant_id = x.tenant_id AND s.person_id = x.person_id) AS has_finance,
        EXISTS (
          SELECT 1 FROM pgr_supervision_case p
          WHERE p.tenant_id = x.tenant_id
            AND p.enrolment_id IN (SELECT e6.id FROM enrolment e6 WHERE e6.person_id = x.person_id AND e6.tenant_id = x.tenant_id)
        ) AS has_research,
        (
          SELECT max(bc.valid_from)::date::text FROM individual_rights_request q
          JOIN business_case bc ON bc.id = q.business_case_id AND bc.tenant_id = q.tenant_id AND bc.recorded_until IS NULL
          WHERE q.tenant_id = x.tenant_id AND q.person_id = x.person_id
        ) AS last_request_closed,
        (
          SELECT max(a.award_date)::text FROM award a
          WHERE a.person_id = x.person_id AND a.tenant_id = x.tenant_id AND a.recorded_until IS NULL
        ) AS last_award_date
      FROM ended x
      WHERE NOT EXISTS (
          SELECT 1 FROM person p2
          WHERE p2.id = x.person_id AND p2.tenant_id = x.tenant_id AND p2.retention_anonymised_at IS NOT NULL
        )
        ${personIds ? sql`AND x.person_id IN (${sql.join(personIds.map((id) => sql`${id}::uuid`), sql`, `)})` : sql``}
    `));
  }

  /** Closed or withdrawn rights requests not yet disposed of, with what holds each (BL-551). */
  async #requestRows(tenantId: string, requestIds?: string[]): Promise<RequestRow[]> {
    return withTenantContext(this.db, tenantId, (tx) => tx.execute<RequestRow>(sql`
      SELECT
        q.id::text AS request_id,
        q.person_id::text,
        bc.valid_from::date::text AS closed_at,
        -- A hold on the case or the person: an ICO complaint, a claim, litigation.
        EXISTS (
          SELECT 1 FROM record_hold h
          JOIN retention_assignment ra ON ra.id = h.retention_assignment_id
          WHERE ra.tenant_id = q.tenant_id AND h.lifted_at IS NULL AND ra.entity_id IN (q.id, q.person_id, q.business_case_id)
        ) AS has_hold,
        EXISTS (
          SELECT 1 FROM processing_restriction r
          WHERE r.tenant_id = q.tenant_id AND r.person_id = q.person_id AND r.lifted_at IS NULL
        ) AS has_restriction,
        -- Another request still open for the person, such as a complaint about
        -- how this one was handled.
        EXISTS (
          SELECT 1 FROM individual_rights_request q2
          JOIN business_case bc2 ON bc2.id = q2.business_case_id AND bc2.tenant_id = q2.tenant_id AND bc2.recorded_until IS NULL
          WHERE q2.tenant_id = q.tenant_id AND q2.person_id = q.person_id AND q2.id <> q.id
            AND bc2.status_code NOT IN ('closed', 'withdrawn')
        ) AS has_open_request
      FROM individual_rights_request q
      JOIN business_case bc ON bc.id = q.business_case_id AND bc.tenant_id = q.tenant_id AND bc.recorded_until IS NULL
      WHERE q.tenant_id = ${tenantId}::uuid
        AND bc.status_code IN ('closed', 'withdrawn')
        ${requestIds ? sql`AND q.id IN (${sql.join(requestIds.map((id) => sql`${id}::uuid`), sql`, `)})` : sql``}
    `));
  }
}

/** What stops a person's disposal outright, in order of precedence. */
function blocker(row: PersonRow): { action: RetentionAction; reason: string } | null {
  if (flag(row.has_hold)) return { action: 'skipped-hold', reason: 'active-record-hold' };
  if (flag(row.has_restriction)) return { action: 'skipped-restriction', reason: 'active-processing-restriction' };
  if (flag(row.has_open_request)) return { action: 'skipped-open-request', reason: 'open-rights-request' };
  if (row.open_case_processes) return { action: 'skipped-open-case', reason: `open-case:${row.open_case_processes}` };
  if (flag(row.has_open_appeal)) return { action: 'skipped-open-case', reason: 'open-appeal' };
  return null;
}

function planItems(details: RetentionSweepResult['details'], classDisposals: ClassDisposalDetail[]): PlanItem[] {
  return [
    ...details.filter((d) => d.action === 'anonymised').map((d): PlanItem => ({
      recordClass: 'student-record', entityType: 'person', entityId: d.personId, personId: d.personId, action: 'anonymised',
    })),
    ...classDisposals.filter((d) => d.action === 'deleted').map((d): PlanItem => ({
      recordClass: d.recordClass, entityType: d.entityType, entityId: d.entityId, personId: d.personId, action: 'deleted',
    })),
  ].sort((a, b) => itemKey(a).localeCompare(itemKey(b)));
}

const itemKey = (i: Pick<PlanItem, 'entityType' | 'entityId' | 'action'>) => `${i.entityType}:${i.entityId}:${i.action}`;

type Uuid = `${string}-${string}-${string}-${string}-${string}`;

export interface RetentionPlanItemDto {
  recordClass: string;
  entityType:  string;
  entityId:    string;
  personId:    string;
  action:      string;
}

export interface RetentionPlanDto {
  planId:          string;
  statusCode:      string;
  preparedBy:      string;
  preparedAt:      string;
  approvedBy:      string | null;
  approvedAt:      string | null;
  rejectedBy:      string | null;
  rejectionReason: string | null;
  executedBy:      string | null;
  executedAt:      string | null;
  /** People whose identity the plan anonymises. */
  personIds:       string[];
  /** Everything the plan disposes of (BL-551). */
  items:           RetentionPlanItemDto[];
}

export interface RetentionExecutionResult {
  planId:       string;
  executedAt:   string;
  anonymised:   number;
  deleted:      number;
  certificates: Array<{ personId: string; recordClass: string; entityType: string; entityId: string; certificateRef: string }>;
}

/**
 * The plan's fingerprint. A plan of people only hashes as it did before
 * BL-551 (person ids), so plans approved before then still execute.
 */
function planHash(items: readonly PlanItem[]): string {
  const onlyPeople = items.every((i) => i.entityType === 'person');
  const lines = onlyPeople ? items.map((i) => i.entityId) : items.map(itemKey);
  return createHash('sha256').update([...lines].sort().join('\n')).digest('hex');
}

function toPlanDto(p: RetentionDisposalPlan, items: PlanItem[]): RetentionPlanDto {
  return {
    planId: p.id, statusCode: p.statusCode, preparedBy: p.preparedBy, preparedAt: p.preparedAt.toISOString(),
    approvedBy: p.approvedBy, approvedAt: p.approvedAt?.toISOString() ?? null,
    rejectedBy: p.rejectedBy, rejectionReason: p.rejectionReason,
    executedBy: p.executedBy, executedAt: p.executedAt?.toISOString() ?? null,
    personIds: items.filter((i) => i.entityType === 'person').map((i) => i.entityId).sort(),
    items: items.map((i) => ({ ...i })),
  };
}

/**
 * Delete a rights-request case (BL-551, SME-35): the request, its scope,
 * search manifest and decision, and the business case with its versions,
 * decisions and evidence references. Its deadlines stay (dates only). A lifted restriction that a
 * decision applied keeps its own history; only its link to the decision goes.
 * The audit trail keeps what was done, never the content (BL-489).
 */
async function deleteRightsRequest(tx: TenantScopedDb, tenantId: string, requestId: string): Promise<DisposalTarget[]> {
  const targets: DisposalTarget[] = [];
  const count = (store: string, rows: unknown) => { const n = (rows as unknown[]).length; if (n > 0) targets.push({ recordClass: 'rights-request', store, action: 'deleted', rows: n }); };
  await tx.execute(sql`
    WITH q AS (
      SELECT id, business_case_id FROM individual_rights_request WHERE id = ${requestId}::uuid AND tenant_id = ${tenantId}::uuid
    ),
    unlink AS (
      UPDATE processing_restriction SET rights_decision_id = NULL
      WHERE tenant_id = ${tenantId}::uuid AND rights_decision_id IN (SELECT d.id FROM rights_decision d JOIN q ON d.individual_rights_request_id = q.id)
      RETURNING 1
    )
    SELECT count(*) FROM unlink`);
  for (const table of ['rights_decision', 'rights_search_manifest', 'rights_request_scope'] as const) {
    count(`public.${table}`, await tx.execute(sql`DELETE FROM ${sql.identifier(table)} WHERE tenant_id = ${tenantId}::uuid AND individual_rights_request_id = ${requestId}::uuid RETURNING 1`));
  }
  const [row] = await tx.execute(sql`
    DELETE FROM individual_rights_request WHERE id = ${requestId}::uuid AND tenant_id = ${tenantId}::uuid RETURNING business_case_id::text`) as unknown as Array<{ business_case_id: string }>;
  if (!row) throw new ConflictError(`Rights request ${requestId} no longer exists`);
  count('public.individual_rights_request', [row]);
  // case_deadline rows stay: a deadline is closed, never deleted (migration
  // 0027), and holds only dates, the process and the owning role.
  for (const table of ['case_decision', 'case_evidence_reference'] as const) {
    count(`public.${table}`, await tx.execute(sql`DELETE FROM ${sql.identifier(table)} WHERE tenant_id = ${tenantId}::uuid AND business_case_id = ${row.business_case_id}::uuid RETURNING 1`));
  }
  count('public.business_case', await tx.execute(sql`DELETE FROM business_case WHERE tenant_id = ${tenantId}::uuid AND id = ${row.business_case_id}::uuid RETURNING 1`));
  return targets;
}
