import {
  ecDeterminations,
  exceptionalCircumstances,
  moduleOfferings,
  modules,
  workflowDefinitionVersions,
  workflowDefinitions,
  workflowInstances,
  workflowTasks,
  type Db,
  type EcDetermination,
  withTenantContext,
} from '@revelation-srs/db';
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '@revelation-srs/domain';
import { and, asc, eq, isNull } from 'drizzle-orm';

import { clockNow } from '../clock.js';
import { GovernedReview } from '../platform-controls/governed-review.js';
import type { ReviewActivitiesService } from '../platform-controls/review-activities.js';
import type { ReviewExecutionService } from '../platform-controls/review-execution-service.js';
import type { WorkflowBridgeService } from '../platform-controls/workflow-bridge-service.js';
import type { DecisionNoticeService } from '../decision-notices/decision-notice-service.js';
import { isSponsoredEnrolment } from '../status-cases/status-case-service.js';
import type { ValueSetService } from '../value-sets/service.js';

import type { ExceptionalCircumstancesService } from './ec-service.js';
import { ecOutcomeNotice } from './ec-outcome-notice.js';

type Uuid = `${string}-${string}-${string}-${string}-${string}`;

export const EC_DETERMINATION_WORKFLOW_CODE = 'ec-determination';
const DECISION_STEP_KEY = 'decide-ec-outcome';

/**
 * Exceptional-circumstances determinations (Phase 5 D-41, BP-04-005). An
 * outcome is proposed with a reason and decided, through a governed review,
 * by someone who neither proposed it nor recorded the claim. Until it is
 * upheld the EC keeps its outcome, so a board pack never reads a proposal.
 */
export class EcDeterminationService {
  constructor(
    private readonly db: Db,
    private readonly ecs: ExceptionalCircumstancesService,
    private readonly valueSets: ValueSetService,
    private readonly workflowBridge: WorkflowBridgeService,
    private readonly reviewExecution?: ReviewExecutionService,
  ) {}

  #notices: { service: Pick<DecisionNoticeService, 'notify'>; warn: (context: Record<string, unknown>, message: string) => void } | null = null;

  /** BL-252 (SME-72): tell the student when an outcome is upheld and applied. */
  useDecisionNotices(notices: { service: Pick<DecisionNoticeService, 'notify'>; warn: (context: Record<string, unknown>, message: string) => void }): void {
    this.#notices = notices;
  }

  readonly #review = (): GovernedReview => new GovernedReview(this.workflowBridge, this.reviewExecution, {
    workflowCode: EC_DETERMINATION_WORKFLOW_CODE,
    stepKey: DECISION_STEP_KEY,
    gatewayKey: 'G01',
    outcomeStepKey: 'determination-closed',
    assigneeRoleCode: 'registry-administrator',
    subjectEntityType: 'exceptional_circumstances',
    effectDecisionCodes: ['upheld', 'not-upheld'],
  });

  registerWorkflowEffects(activities: ReviewActivitiesService): void {
    this.#review().register(activities, async (input) => {
      const determinationId = input.context['determinationId'] as string;
      await this.#apply(input.tenantId, determinationId, input.decisionCode as 'upheld' | 'not-upheld', input.actorId, input.reason);
      return { determinationId };
    });
  }

  /**
   * `reasonCode` (BL-742) says why, as a code; an optional `reasonNote` carries
   * an ADR-017 classification (most restrictive when none is given) and holds
   * no diagnosis, allegation or third-party detail: the rationale stays in the
   * EC case system (ADR-028). Both are internal. `studentReason` (SME-72) is
   * written for the student and appears in their notice if the outcome is
   * upheld. Every proposal needs a reason code and a student reason, including
   * no-action, where the student reason says why the claim was not upheld.
   */
  async propose(tenantId: string, ecId: string, input: EcDeterminationProposal, actorId: string): Promise<EcDetermination> {
    const ec = await this.ecs.getCurrent(ecId, tenantId);
    if (!(await this.valueSets.validateFieldValue('exceptional_circumstances', 'outcome_code', input.outcomeCode, tenantId))) {
      throw new ValidationError(`Unknown EC outcome '${input.outcomeCode}'`);
    }
    if (input.outcomeCode === ec.outcomeCode) throw new ConflictError(`This EC's outcome is already '${ec.outcomeCode}'`);
    if (!(await this.valueSets.validateFieldValue('ec_determination', 'reason_code', input.reasonCode, tenantId))) {
      throw new ValidationError(`Unknown EC determination reason '${input.reasonCode}'`, [{ field: 'reasonCode', message: 'Choose a reason from the list' }]);
    }
    const reasonNote = input.reasonNote?.trim() || null;
    const classification = reasonNote ? (input.reasonNoteClassificationCode ?? DEFAULT_NOTE_CLASSIFICATION) : null;
    if (input.reasonNoteClassificationCode && !reasonNote) {
      throw new ValidationError('A classification goes with a note: write the note or leave the classification out', [{ field: 'reasonNoteClassificationCode', message: 'Only with a note' }]);
    }
    if (classification && !(await this.valueSets.validateFieldValue('ec_determination', 'reason_note_classification_code', classification, tenantId))) {
      throw new ValidationError(`Unknown classification '${classification}'`, [{ field: 'reasonNoteClassificationCode', message: 'Choose a classification from the list' }]);
    }
    if (input.reasonCode === 'other' && !reasonNote) {
      throw new ValidationError('A reason of Other needs a note saying why', [{ field: 'reasonNote', message: 'Required when the reason is Other' }]);
    }
    const studentReason = checkStudentReason(input.studentReason, true)!;
    // Whoever recorded the claim: the actor on its first version.
    const [first] = await withTenantContext(this.db, tenantId, (tx) => tx.select({ actorId: exceptionalCircumstances.actorId }).from(exceptionalCircumstances)
      .where(and(eq(exceptionalCircumstances.tenantId, tenantId as Uuid), eq(exceptionalCircumstances.id, ecId as Uuid)))
      .orderBy(asc(exceptionalCircumstances.recordedAt)).limit(1));

    let created: EcDetermination;
    try {
      [created] = await withTenantContext(this.db, tenantId, (tx) => tx.insert(ecDeterminations).values({
        tenantId: tenantId as Uuid, exceptionalCircumstancesId: ecId as Uuid, proposedOutcomeCode: input.outcomeCode,
        reasonCode: input.reasonCode, reasonNote, reasonNoteClassificationCode: classification, studentReason, proposedBy: actorId, recordedBy: first?.actorId ?? ec.actorId,
      }).returning()) as [EcDetermination];
    } catch (err) {
      if (isUniqueViolation(err)) throw new ConflictError('This EC already has a determination awaiting a decision');
      throw err;
    }
    const started = await this.#review().start(tenantId, {
      workflowDefinitionVersionId: await this.#activeVersionId(tenantId),
      subjectEntityId: ecId,
      startedBy: actorId,
      context: { determinationId: created.id, exceptionalCircumstancesId: ecId, proposedOutcomeCode: input.outcomeCode, proposedBy: actorId, recordedBy: created.recordedBy },
    });
    const [row] = await withTenantContext(this.db, tenantId, (tx) => tx.update(ecDeterminations)
      .set({ workflowInstanceId: started.workflowInstanceId }).where(eq(ecDeterminations.id, created.id)).returning());
    return row!;
  }

  /**
   * SME-72 lets the decider reword the reason for the student, but only with
   * the proposer's text kept beside it (ADR-028 item 4, amended); until the
   * decision has its own column for it (BL-710) a rewording is refused, so a
   * decision never overwrites what the proposer wrote.
   */
  async decide(tenantId: string, determinationId: string, decision: 'upheld' | 'not-upheld', actorId: string, reason?: string, studentReason?: string): Promise<EcDetermination & { decisionStatus: 'applied' | 'pending' }> {
    const det = await this.#get(tenantId, determinationId);
    if (det.statusCode !== 'proposed') throw new ConflictError(`This determination is already ${det.statusCode}`);
    this.#assertIndependent(det, actorId);
    if (studentReason !== undefined) {
      throw new ValidationError('The reason for the student cannot be reworded when deciding yet: do not uphold, and propose the outcome again with the new wording', [
        { field: 'studentReason', message: 'Not accepted on a decision' },
      ]);
    }
    if (!det.workflowInstanceId) throw new ConflictError('This determination has no review');
    const [instance] = await withTenantContext(this.db, tenantId, (tx) => tx.select().from(workflowInstances).where(and(
      eq(workflowInstances.tenantId, tenantId as Uuid), eq(workflowInstances.id, det.workflowInstanceId!), eq(workflowInstances.workflowCode, EC_DETERMINATION_WORKFLOW_CODE),
    )).limit(1));
    if (!instance) throw new NotFoundError('WorkflowInstance', det.workflowInstanceId);
    const [task] = await withTenantContext(this.db, tenantId, (tx) => tx.select({ id: workflowTasks.id }).from(workflowTasks).where(and(
      eq(workflowTasks.tenantId, tenantId as Uuid), eq(workflowTasks.workflowInstanceId, instance.id), eq(workflowTasks.stepKey, DECISION_STEP_KEY),
    )).limit(1));
    const result = await this.#review().decide(tenantId, {
      instance, legacyTaskId: task?.id ?? null, decisionCode: decision, actorId, ...(reason ? { reason } : {}),
      metadata: { determinationId },
      effect: async (input) => {
        await this.#apply(tenantId, determinationId, decision, input.actorId, reason);
        return { determinationId };
      },
    });
    return { ...(await this.#get(tenantId, determinationId)), decisionStatus: result.status };
  }

  async list(tenantId: string, filter: { statusCode?: string; ecId?: string } = {}): Promise<EcDetermination[]> {
    return withTenantContext(this.db, tenantId, (tx) => tx.select().from(ecDeterminations).where(and(
      eq(ecDeterminations.tenantId, tenantId as Uuid),
      ...(filter.statusCode ? [eq(ecDeterminations.statusCode, filter.statusCode)] : []),
      ...(filter.ecId ? [eq(ecDeterminations.exceptionalCircumstancesId, filter.ecId as Uuid)] : []),
    )).orderBy(asc(ecDeterminations.proposedAt)));
  }

  /** Applies a decision; safe to repeat for one decision, as a retried activity does. */
  async #apply(tenantId: string, determinationId: string, decision: 'upheld' | 'not-upheld', actorId: string, reason?: string): Promise<void> {
    const det = await this.#get(tenantId, determinationId);
    if (det.statusCode === decision) return;
    if (det.statusCode !== 'proposed') throw new ConflictError(`This determination is already ${det.statusCode}`);
    try { this.#assertIndependent(det, actorId); } catch (err) { throw new ConflictError((err as Error).message); }
    if (decision === 'upheld') await this.ecs.applyDeterminedOutcome(det.exceptionalCircumstancesId, tenantId, det.proposedOutcomeCode, actorId);
    const changed = await withTenantContext(this.db, tenantId, (tx) => tx.update(ecDeterminations).set({
      statusCode: decision, decidedBy: actorId, decidedAt: clockNow(), decisionReason: reason ?? null,
    }).where(and(eq(ecDeterminations.id, det.id), eq(ecDeterminations.statusCode, 'proposed'))).returning({ id: ecDeterminations.id }));
    // SME-72 (c): an upheld outcome is told to the student once; one not upheld is an internal step, and the claim stays pending.
    if (decision === 'upheld' && changed.length > 0) await this.#sendNotice(tenantId, det.id, actorId);
  }

  /**
   * The student's notice of an upheld EC outcome. It never holds the internal
   * reason, the decision reason, the wellbeing rationale, evidence or names
   * (ADR-028 item 9); a notice that cannot be sent never undoes the decision.
   */
  async #sendNotice(tenantId: string, determinationId: string, actorId: string): Promise<void> {
    const notices = this.#notices;
    if (!notices) return;
    try {
      const det = await this.#get(tenantId, determinationId);
      const ec = await this.ecs.getCurrent(det.exceptionalCircumstancesId, tenantId);
      const outcomes = await this.valueSets.getValueSet('ec-outcome-code', tenantId, { include: 'all' });
      const outcomeLabel = outcomes?.members.find((m) => m.code === det.proposedOutcomeCode)?.displayLabel ?? det.proposedOutcomeCode;
      const covers = ec.moduleOfferingId ? await this.#moduleName(tenantId, ec.moduleOfferingId) : null;
      const sponsored = det.proposedOutcomeCode === 'defer' && await isSponsoredEnrolment(this.db, tenantId, ec.enrolmentId);
      const n = ecOutcomeNotice({ outcomeCode: det.proposedOutcomeCode, outcomeLabel, covers, studentReason: det.studentReason, sponsored });
      await notices.service.notify(tenantId, {
        personId: ec.personId, kind: 'ec-outcome', subjectEntityType: 'ec_determination', subjectEntityId: det.id,
        route: 'ec', title: n.title, body: n.body, linkPath: '/circumstances', emailTemplateKey: 'student-decision.ec-outcome', actorId,
      });
    } catch (err) {
      notices.warn({ err, determinationId }, 'The decision notice for an EC outcome was not sent');
    }
  }

  async #moduleName(tenantId: string, moduleOfferingId: string): Promise<string | null> {
    const [row] = await withTenantContext(this.db, tenantId, (tx) => tx.select({ code: modules.code, title: modules.title })
      .from(moduleOfferings).innerJoin(modules, eq(modules.id, moduleOfferings.moduleId))
      .where(and(eq(moduleOfferings.tenantId, tenantId as Uuid), eq(moduleOfferings.id, moduleOfferingId as Uuid), isNull(modules.recordedUntil))).limit(1));
    return row ? `${row.code} ${row.title}` : null;
  }

  #assertIndependent(det: EcDetermination, actorId: string): void {
    if (det.proposedBy === actorId) throw new ForbiddenError('The person who proposed an EC outcome cannot decide it');
    if (det.recordedBy === actorId) throw new ForbiddenError('The person who recorded the claim cannot decide its outcome');
  }

  async #get(tenantId: string, id: string): Promise<EcDetermination> {
    const [row] = await withTenantContext(this.db, tenantId, (tx) => tx.select().from(ecDeterminations)
      .where(and(eq(ecDeterminations.tenantId, tenantId as Uuid), eq(ecDeterminations.id, id as Uuid))).limit(1));
    if (!row) throw new NotFoundError('EcDetermination', id);
    return row;
  }

  async #activeVersionId(tenantId: string): Promise<string> {
    const [row] = await withTenantContext(this.db, tenantId, (tx) => tx.select({ versionId: workflowDefinitionVersions.id })
      .from(workflowDefinitions)
      .innerJoin(workflowDefinitionVersions, and(
        eq(workflowDefinitionVersions.workflowDefinitionId, workflowDefinitions.id),
        eq(workflowDefinitionVersions.versionNumber, workflowDefinitions.currentVersionNumber),
      ))
      .where(and(eq(workflowDefinitions.definitionCode, EC_DETERMINATION_WORKFLOW_CODE), eq(workflowDefinitions.statusCode, 'active'), eq(workflowDefinitionVersions.statusCode, 'active')))
      .limit(1));
    if (!row) throw new NotFoundError('WorkflowDefinition', EC_DETERMINATION_WORKFLOW_CODE);
    return row.versionId;
  }
}

export interface EcDeterminationProposal {
  outcomeCode: string;
  reasonCode: string;
  reasonNote?: string;
  reasonNoteClassificationCode?: string;
  studentReason?: string;
}

/** ADR-017: a note given without a classification is treated as restricted case material. */
const DEFAULT_NOTE_CLASSIFICATION = 'restricted-case';

/** SME-72: the reason for the student, at most 2000 characters; required on a proposal. */
function checkStudentReason(value: string | undefined, required: boolean): string | null {
  const text = value?.trim() || null;
  if (!text && required) {
    throw new ValidationError('Write a reason for the student: every proposed outcome needs one, including no action, where it says why the claim was not upheld', [
      { field: 'studentReason', message: 'The student sees this reason in their decision notice if the outcome is upheld' },
    ]);
  }
  if (text && text.length > 2000) throw new ValidationError('The reason for the student may be at most 2000 characters');
  return text;
}

function isUniqueViolation(error: unknown): boolean {
  let current: unknown = error;
  while (current && typeof current === 'object') {
    if ((current as { code?: string }).code === '23505') return true;
    current = (current as { cause?: unknown }).cause;
  }
  return false;
}
