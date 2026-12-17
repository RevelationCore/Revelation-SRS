import {
  automatedOutcomes, withTenantContext, workflowDefinitions, workflowDefinitionVersions, workflowInstances, workflowTasks,
  type AutomatedOutcome, type Db, type TenantScopedDb,
} from '@revelation-srs/db';
import { ConflictError, ForbiddenError, NotFoundError, restrictionEffect, ValidationError, type OutcomeFamily, type RestrictionInForce } from '@revelation-srs/domain';
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';

import { clockNow } from '../clock.js';
import { GovernedReview } from '../platform-controls/governed-review.js';
import type { ReviewActivitiesService } from '../platform-controls/review-activities.js';
import type { ReviewExecutionService } from '../platform-controls/review-execution-service.js';
import type { WorkflowBridgeService } from '../platform-controls/workflow-bridge-service.js';

type Uuid = `${string}-${string}-${string}-${string}-${string}`;

export const AUTOMATED_OUTCOME_REVIEW = 'automated-outcome-review';
const DECISION_STEP = 'decide-automated-outcome';

export interface GateInput {
  tenantId:         string;
  personId:         string;
  /** The registered site (automated-outcome-register.ts). */
  siteCode:         string;
  family:           OutcomeFamily;
  /** Who decides it when a person must: the register's decisionRoleCode. */
  decisionRoleCode: string;
  subject:          { type: string; id: string };
  /** What would be applied, with its rule trace; what the site's applier needs. */
  proposed:         Record<string, unknown>;
}

export type GateDecision =
  | { kind: 'apply' }
  | { kind: 'refer'; outcomeId: string }
  | { kind: 'hold'; outcomeId: string };

/** Applies an outcome a reviewer approved, as that reviewer. */
export type OutcomeApplier = (input: { tenantId: string; outcome: AutomatedOutcome; actorId: string }) => Promise<void>;

/**
 * The one place an automated outcome meets a person's restrictions
 * (ADR-040 decision 4, BL-603). Each registered site calls decide in the
 * transaction that would apply the outcome, and applies it only on 'apply'.
 *
 *   hold   processing-paused, its family not released (rules:<family>):
 *          kept, not applied; on lift or release it becomes a review
 *   refer  no-automated-decision: a governed review to the site's role
 *   apply  no restriction stops it
 *
 * A held or referred outcome is never applied on its own: only a person
 * approving its review applies it, through the site's applier, as that
 * person.
 */
export class AutomatedOutcomeGate {
  readonly #appliers = new Map<string, OutcomeApplier>();
  readonly #reviews = new Map<string, GovernedReview>();

  constructor(
    private readonly db: Db,
    private readonly bridge: WorkflowBridgeService,
    private readonly reviewExecution?: ReviewExecutionService,
  ) {}

  /** A site registers how an approved outcome is applied. */
  registerSite(siteCode: string, applier: OutcomeApplier): void {
    this.#appliers.set(siteCode, applier);
  }

  /** In the transaction that would apply the outcome. */
  async decide(tx: TenantScopedDb, input: GateInput): Promise<GateDecision> {
    const restrictions = await this.#restrictionsIn(tx, input.tenantId, input.personId);
    const effect = restrictionEffect(restrictions.map((r) => r.inForce), input.family);
    if (effect === 'apply') return { kind: 'apply' };
    const pausedBy = effect === 'hold'
      ? restrictions.find((r) => r.inForce.restrictionTypeCode === 'processing-paused' && !r.inForce.releasedFlowCodes.includes(`rules:${input.family}`))!.id
      : restrictions.find((r) => r.inForce.restrictionTypeCode === 'no-automated-decision')!.id;
    const [row] = await tx.insert(automatedOutcomes).values({
      tenantId: input.tenantId as Uuid, personId: input.personId as Uuid, siteCode: input.siteCode, familyCode: input.family,
      subjectType: input.subject.type, subjectId: input.subject.id as Uuid, proposed: input.proposed,
      statusCode: effect === 'hold' ? 'held' : 'referred', restrictionId: pausedBy as Uuid, decisionRoleCode: input.decisionRoleCode,
    }).returning({ id: automatedOutcomes.id });
    return effect === 'hold' ? { kind: 'hold', outcomeId: row!.id } : { kind: 'refer', outcomeId: row!.id };
  }

  /**
   * Whether a calculation about the person is held (ADR-040 4.4): only a
   * processing-paused restriction not released for the family holds one. A
   * no-automated-decision restriction does not, because a person already
   * decides what the calculation informs.
   */
  async calculationHeld(tenantId: string, personId: string, family: OutcomeFamily): Promise<boolean> {
    const restrictions = await withTenantContext(this.db, tenantId, (tx) => this.#restrictionsIn(tx, tenantId, personId));
    return restrictionEffect(restrictions.map((r) => r.inForce), family) === 'hold';
  }

  /** After the commit: starts the review of each referred outcome. Never throws; the reconcile loop retries. */
  async startReviews(tenantId: string): Promise<number> {
    const waiting = await withTenantContext(this.db, tenantId, (tx) => tx.select().from(automatedOutcomes).where(and(
      eq(automatedOutcomes.tenantId, tenantId as Uuid), eq(automatedOutcomes.statusCode, 'referred'), isNull(automatedOutcomes.workflowInstanceId),
    )).orderBy(asc(automatedOutcomes.createdAt)));
    if (waiting.length === 0) return 0;
    const versionId = await this.#definitionVersionId();
    let started = 0;
    for (const o of waiting) {
      try {
        const review = await this.#review(o.decisionRoleCode).start(tenantId, {
          workflowDefinitionVersionId: versionId, subjectEntityId: o.id, startedBy: 'automated-outcome-gate',
          context: { outcomeId: o.id, siteCode: o.siteCode, familyCode: o.familyCode, subjectType: o.subjectType, subjectId: o.subjectId, proposed: o.proposed },
        });
        await withTenantContext(this.db, tenantId, (tx) => tx.update(automatedOutcomes)
          .set({ statusCode: 'in-review', workflowInstanceId: review.workflowInstanceId })
          .where(and(eq(automatedOutcomes.id, o.id), eq(automatedOutcomes.statusCode, 'referred'))));
        started += 1;
      } catch {
        // Left referred: the next reconcile run starts it.
      }
    }
    return started;
  }

  /**
   * RestrictionEnforcement (BL-285): a held outcome whose family is no
   * longer paused is not applied, because it may be stale: it becomes a
   * review ("this would have happened while processing was restricted").
   */
  async applyRestrictions(tx: TenantScopedDb, tenantId: string, personId: string): Promise<{ held: number; released: number }> {
    const held = await tx.select().from(automatedOutcomes).where(and(
      eq(automatedOutcomes.tenantId, tenantId as Uuid), eq(automatedOutcomes.personId, personId as Uuid), eq(automatedOutcomes.statusCode, 'held'),
    ));
    if (held.length === 0) return { held: 0, released: 0 };
    const restrictions = (await this.#restrictionsIn(tx, tenantId, personId)).map((r) => r.inForce);
    let released = 0;
    for (const o of held) {
      if (restrictionEffect(restrictions, o.familyCode as OutcomeFamily) === 'hold') continue;
      await tx.update(automatedOutcomes).set({ statusCode: 'referred' }).where(eq(automatedOutcomes.id, o.id));
      released += 1;
    }
    return { held: 0, released };
  }

  async dispatchTenant(tenantId: string): Promise<number> {
    return this.startReviews(tenantId);
  }

  /**
   * A reviewer decides: 'approved' applies the proposed outcome through the
   * site's applier, as the reviewer; 'rejected' applies nothing. Only a
   * holder of the site's decision role may decide.
   */
  async decideReview(tenantId: string, outcomeId: string, decisionCode: 'approved' | 'rejected', actor: { sub: string; roles: readonly string[] }): Promise<AutomatedOutcome> {
    const outcome = await this.#get(tenantId, outcomeId);
    if (outcome.statusCode !== 'in-review' || !outcome.workflowInstanceId) throw new ConflictError(`This outcome is ${outcome.statusCode}, not in review`);
    if (!actor.roles.includes(outcome.decisionRoleCode)) throw new ForbiddenError(`Only a ${outcome.decisionRoleCode} decides this outcome`);
    const applier = this.#appliers.get(outcome.siteCode);
    if (!applier) throw new ValidationError(`No site applies '${outcome.siteCode}'`);
    const [instance] = await withTenantContext(this.db, tenantId, (tx) => tx.select().from(workflowInstances)
      .where(and(eq(workflowInstances.id, outcome.workflowInstanceId!), eq(workflowInstances.tenantId, tenantId as Uuid))).limit(1));
    if (!instance) throw new NotFoundError('WorkflowInstance', outcome.workflowInstanceId);
    const [task] = await withTenantContext(this.db, tenantId, (tx) => tx.select({ id: workflowTasks.id }).from(workflowTasks)
      .where(and(eq(workflowTasks.workflowInstanceId, instance.id), eq(workflowTasks.stepKey, DECISION_STEP))).limit(1));
    await this.#review(outcome.decisionRoleCode).decide(tenantId, {
      instance, legacyTaskId: task?.id ?? null, decisionCode, actorId: actor.sub,
      effect: async () => { await applier({ tenantId, outcome, actorId: actor.sub }); return { outcomeId }; },
    });
    await withTenantContext(this.db, tenantId, (tx) => tx.update(automatedOutcomes)
      .set({ statusCode: decisionCode === 'approved' ? 'applied' : 'rejected', decidedBy: actor.sub, decidedAt: clockNow() })
      .where(and(eq(automatedOutcomes.id, outcomeId as Uuid), eq(automatedOutcomes.statusCode, 'in-review'))));
    return this.#get(tenantId, outcomeId);
  }

  /** Outcomes waiting for a person, for the caller's roles (or all, for an administrator's view). */
  async list(tenantId: string, opts: { roles?: readonly string[]; personId?: string } = {}): Promise<AutomatedOutcome[]> {
    return withTenantContext(this.db, tenantId, (tx) => tx.select().from(automatedOutcomes).where(and(
      eq(automatedOutcomes.tenantId, tenantId as Uuid),
      ...(opts.roles ? [inArray(automatedOutcomes.decisionRoleCode, [...opts.roles])] : []),
      ...(opts.personId ? [eq(automatedOutcomes.personId, opts.personId as Uuid)] : []),
    )).orderBy(asc(automatedOutcomes.createdAt)));
  }

  /** The worker applies a Temporal-run decision through the same appliers. */
  registerWorkflowEffects(activities: ReviewActivitiesService): void {
    this.#review('registry-administrator').register(activities, async (input) => {
      const outcomeId = String(input.context['outcomeId']);
      const outcome = await this.#get(input.tenantId, outcomeId);
      if (outcome.statusCode === 'applied') return { outcomeId };
      await this.#appliers.get(outcome.siteCode)?.({ tenantId: input.tenantId, outcome, actorId: input.actorId });
      await withTenantContext(this.db, input.tenantId, (tx) => tx.update(automatedOutcomes)
        .set({ statusCode: 'applied', decidedBy: input.actorId, decidedAt: clockNow() }).where(eq(automatedOutcomes.id, outcomeId as Uuid)));
      return { outcomeId };
    });
  }

  async #get(tenantId: string, outcomeId: string): Promise<AutomatedOutcome> {
    const [row] = await withTenantContext(this.db, tenantId, (tx) => tx.select().from(automatedOutcomes)
      .where(and(eq(automatedOutcomes.id, outcomeId as Uuid), eq(automatedOutcomes.tenantId, tenantId as Uuid))).limit(1));
    if (!row) throw new NotFoundError('AutomatedOutcome', outcomeId);
    return row;
  }

  async #restrictionsIn(tx: TenantScopedDb, tenantId: string, personId: string): Promise<Array<{ id: string; inForce: RestrictionInForce }>> {
    const rows = await tx.execute(sql`
      SELECT r.id::text AS id, r.restriction_type_code AS type,
             COALESCE(array_agg(x.flow_code) FILTER (WHERE x.id IS NOT NULL), '{}') AS released
      FROM processing_restriction r
      LEFT JOIN processing_restriction_release x ON x.restriction_id = r.id AND x.withdrawn_at IS NULL
      WHERE r.tenant_id = ${tenantId}::uuid AND r.person_id = ${personId}::uuid AND r.lifted_at IS NULL
      GROUP BY r.id, r.restriction_type_code, r.applied_at ORDER BY r.applied_at`) as unknown as Array<{ id: string; type: string; released: string[] }>;
    return rows.map((r) => ({ id: r.id, inForce: { restrictionTypeCode: r.type, releasedFlowCodes: r.released } }));
  }

  #review(decisionRoleCode: string): GovernedReview {
    let review = this.#reviews.get(decisionRoleCode);
    if (!review) {
      review = new GovernedReview(this.bridge, this.reviewExecution, {
        workflowCode: AUTOMATED_OUTCOME_REVIEW, stepKey: DECISION_STEP, gatewayKey: 'G01', outcomeStepKey: 'review-closed',
        assigneeRoleCode: decisionRoleCode, subjectEntityType: 'automated_outcome', effectDecisionCodes: ['approved'],
      });
      this.#reviews.set(decisionRoleCode, review);
    }
    return review;
  }

  async #definitionVersionId(): Promise<string> {
    const [row] = await this.db.select({ id: workflowDefinitionVersions.id }).from(workflowDefinitions)
      .innerJoin(workflowDefinitionVersions, and(eq(workflowDefinitionVersions.workflowDefinitionId, workflowDefinitions.id), eq(workflowDefinitionVersions.versionNumber, workflowDefinitions.currentVersionNumber)))
      .where(eq(workflowDefinitions.definitionCode, AUTOMATED_OUTCOME_REVIEW)).limit(1);
    if (!row) throw new Error('The automated-outcome-review workflow is not seeded');
    return row.id;
  }
}
