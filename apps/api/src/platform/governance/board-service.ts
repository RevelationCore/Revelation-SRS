import { randomUUID } from 'node:crypto';

import { and, desc, eq, gt, inArray, isNull, lte, or, sql } from 'drizzle-orm';
import {
  academicPeriods,
  adjustmentDistributions,
  assessmentComponents,
  enrolments,
  examBoardCandidateProfiles,
  examBoardDataPacks,
  examBoardDecisions,
  examBoardMemberAttendance,
  examBoards,
  exceptionalCircumstances,
  externalExaminerSignoffs,
  marks,
  misconductCaseReferences,
  misconductOutcomes,
  misconductPenaltyEffects,
  moduleOfferings,
  moduleRegistrations,
  modules,
  moduleResults,
  personIdentities,
  programmes,
  persons,
  progressionDecisions,
  reasonableAdjustments,
  type Db,
  withTenantContext,
  enrolmentCurrent,
  pointInTimeWhere,
} from '@revelation-srs/db';
import { ConflictError, EVENT_TYPES, ForbiddenError, NotFoundError, RuleNotConfiguredError, ValidationError } from '@revelation-srs/domain';
import type {
  AssessmentModuleResultRatifiedV1Payload,
  GovernanceExamBoardDataPackReadyV1Payload,
  GovernanceExamBoardRatifiedV1Payload,
  GovernanceRecordLockedV1Payload,
} from '@revelation-srs/domain';

import type { AwardService } from '../progression/award-service.js';
import type { EventOutbox } from '../integration-bus/event-outbox.js';
import type { FeatureFlagService } from '../platform-controls/feature-flag-service.js';
import type { ValueSetService } from '../value-sets/service.js';
import type { RulesEngine } from '../rules-engine/engine.js';
import {
  type ModulePlanType, type ReassessmentCaps, type ReassessmentRuleType,
  hasLivePlan, planReassessmentsAtRatification, priorPlans, reassessmentCalls,
} from '../progression/reassessment-at-ratification.js';
import { clockNow } from '../clock.js';
import type { AutomatedOutcomeGate } from '../privacy/automated-outcome-gate.js';
import type { ModuleResultService } from '../assessment/module-result-service.js';
import type { RuleVersionCitation } from '../rules-engine/engine.js';
import { flagEnabled } from '../platform-controls/flag-evaluation.js';
import { readTenantSettings } from '../settings/tenant-settings.js';

import { BoardAuthorityService } from './board-authority-service.js';
import { buildRuleManifest, citedInProfiles, packHash, storeRuleManifest } from './pack-evidence.js';

export interface DeferBoardInput {
  reason?: string;
}

export interface RecordQuorumInput {
  memberCount: number;
}

export interface CreateExamBoardInput {
  boardTypeCode: string;
  academicYear: string;
  academicPeriodId?: string;
  meetingDate?: string;
}

export interface ExamBoardDto {
  examBoardId:      string;
  boardTypeCode:    string;
  academicYear:     string;
  academicPeriodId: string | null;
  periodCode:       string | null;
  meetingDate:      string | null;
  ratifiedAt:       Date | null;
  deferredAt:       Date | null;
  deferralReason:   string | null;
  quorumCount:      number | null;
  quorumRecordedAt: Date | null;
  actorId:          string;
  createdAt:        Date;
}

export interface DataPackDto {
  dataPackId: string;
  examBoardId: string;
  packVersion: number;
  supersededById: string | null;
  sourceTransactionTime: Date;
  candidateCount: number;
  generatedAt: Date;
  generatedBy: string;
  /** sha256 of the pack's canonical content (D-36); null for packs generated before hashing. */
  packHash: string | null;
  /** The hash of the rule manifest the pack was generated under (D-36). */
  ruleManifestRef: string | null;
}

export interface CandidateProfileDto {
  candidateProfileId: string;
  dataPackId: string;
  enrolmentId: string;
  personId: string;
  profileData: Record<string, unknown>;
  createdAt: Date;
}

export interface AttendanceDto {
  attendanceId: string;
  examBoardId: string;
  actorId: string;
  roleCode: string;
  attendedAt: Date;
}

export interface SignoffDto {
  signoffId: string;
  examBoardId: string;
  actorId: string;
  commentary: string | null;
  signedOffAt: Date;
}

interface BoardRow {
  id:               string;
  tenantId:         string;
  boardTypeCode:    string;
  academicYear:     string;
  academicPeriodId: string | null;
  periodCode:       string | null;
  meetingDate:      string | null;
  ratifiedAt:       Date | null;
  deferredAt:       Date | null;
  deferralReason:   string | null;
  quorumCount:      number | null;
  quorumRecordedAt: Date | null;
  actorId:          string;
  createdAt:        Date;
}

interface CandidateRegistration {
  enrolmentId: string;
  personId: string;
  studentNumber: string;
  legalFirstName: string;
  legalFamilyName: string;
  moduleRegistrationId: string;
  moduleOfferingId: string;
  academicPeriodId: string;
  registrationStatusCode: string;
  programmeId: string | null;
}

interface CoveredModuleResult {
  moduleResultId: string;
  moduleRegistrationId: string;
  aggregateMark: number;
  resultCode: string;
}

/**
 * A ratified decision left without a reassessment plan for a module (or the
 * stage): a cap or limit rule is not set (SME-59, SME-21), or the plan would
 * go past the attempt or repeat limit (D-12, BL-181).
 */
export interface ReassessmentException {
  progressionDecisionId: string;
  enrolmentId:           string;
  decisionCode:          'resit' | 'repeat-year';
  studentName:           string | null;
  studentNumber:         string | null;
  /** The module, or null for a repeated stage. */
  moduleRegistrationId:  string | null;
  moduleCode:            string | null;
  /** The rule the plan needs, or whose limit it reaches. */
  ruleTypeCode:          ReassessmentRuleType;
  /** Whether the rules now allow the plan (registry can create it). */
  ruleSet:               boolean;
  /** The plan would go past the limit: the board decides what happens instead. */
  limitReached:          boolean;
  reason:                string;
}

const RULE_LABEL: Record<ReassessmentRuleType, string> = {
  'resit-mark-cap': 'Resit mark cap',
  'repeat-stage-mark-cap': 'Repeat-stage mark cap',
  'reassessment-attempt-limit': 'Attempt limit',
  'repeat-stage-limit': 'Repeat limit',
};

export class BoardService {
  constructor(
    private readonly db:             Db,
    /** Domain events commit with the change (ADR-038). */
    private readonly events: EventOutbox,
    private readonly valueSets:      ValueSetService,
    private readonly awardService?:  AwardService,
    private readonly featureFlags?:  FeatureFlagService,
    /** For the resit mark cap applied to reassessment plans created at ratification (D-12). */
    private readonly rules?:         RulesEngine,
  ) {}

  #gate: AutomatedOutcomeGate | null = null;
  #moduleResults: ModuleResultService | null = null;

  /** The pack recalculates module results held while a student's processing was paused (ADR-040 4.4, BL-625). */
  useModuleResults(moduleResults: ModuleResultService): void {
    this.#moduleResults = moduleResults;
  }

  /** ADR-040 4.4 (BL-615): a paused student's figures are held out of the board pack (site assessment.board-pack). */
  useAutomatedOutcomeGate(gate: AutomatedOutcomeGate): void {
    this.#gate = gate;
  }

  #onRatified?: (tenantId: string, moduleRegistrationIds: string[]) => Promise<void>;

  /** Called after results are ratified, with their registrations: the VLE's result snapshot (ADR-040, BL-595). Never fails a ratification. */
  useRatificationHook(hook: (tenantId: string, moduleRegistrationIds: string[]) => Promise<void>): void {
    this.#onRatified = hook;
  }

  async createExamBoard(tenantId: string, input: CreateExamBoardInput, actorId: string): Promise<string> {
    await this.#validateBoardType(tenantId, input.boardTypeCode);
    if (input.academicPeriodId) {
      const academicPeriodYear = await this.#ensureAcademicPeriod(input.academicPeriodId, tenantId);
      if (academicPeriodYear !== input.academicYear) {
        throw new ValidationError(
          `Academic period '${input.academicPeriodId}' belongs to '${academicPeriodYear}', not '${input.academicYear}'`,
          [{ field: 'academicPeriodId', message: 'Academic period must belong to the board academic year' }],
        );
      }
    }

    const rows = await withTenantContext(this.db, tenantId, async (tx) =>
      tx.insert(examBoards).values({
        id: randomUUID(),
        tenantId: tenantId as `${string}-${string}-${string}-${string}-${string}`,
        boardTypeCode: input.boardTypeCode,
        academicYear: input.academicYear,
        academicPeriodId: (input.academicPeriodId ?? null) as `${string}-${string}-${string}-${string}-${string}` | null,
        meetingDate: input.meetingDate ?? null,
        ratifiedAt: null,
        actorId,
        createdAt: clockNow(),
      }).returning({ id: examBoards.id }),
    );

    return rows[0]!.id;
  }

  async listExamBoards(
    tenantId: string,
    opts: { academicYear?: string } = {},
  ): Promise<ExamBoardDto[]> {
    const rows = await withTenantContext(this.db, tenantId, async (tx) =>
      tx
        .select({
          id:               examBoards.id,
          tenantId:         examBoards.tenantId,
          boardTypeCode:    examBoards.boardTypeCode,
          academicYear:     examBoards.academicYear,
          academicPeriodId: examBoards.academicPeriodId,
          periodCode:       academicPeriods.periodCode,
          meetingDate:      examBoards.meetingDate,
          ratifiedAt:       examBoards.ratifiedAt,
          deferredAt:       examBoards.deferredAt,
          deferralReason:   examBoards.deferralReason,
          quorumCount:      examBoards.quorumCount,
          quorumRecordedAt: examBoards.quorumRecordedAt,
          actorId:          examBoards.actorId,
          createdAt:        examBoards.createdAt,
        })
        .from(examBoards)
        .leftJoin(academicPeriods, eq(examBoards.academicPeriodId, academicPeriods.id))
        .where(and(
          eq(examBoards.tenantId, tenantId as `${string}-${string}-${string}-${string}-${string}`),
          ...(opts.academicYear ? [eq(examBoards.academicYear, opts.academicYear)] : []),
        ))
        .orderBy(examBoards.createdAt),
    );
    return rows.map(r => boardToDto(r));
  }

  async getExamBoard(examBoardId: string, tenantId: string): Promise<ExamBoardDto> {
    const board = await this.#getBoard(examBoardId, tenantId);
    return boardToDto(board);
  }

  async generateDataPack(examBoardId: string, tenantId: string, actorId: string): Promise<string> {
    const board = await this.#getBoard(examBoardId, tenantId);

    if (board.ratifiedAt) {
      throw new ValidationError(
        `Exam board '${examBoardId}' has already been ratified; data packs cannot be regenerated after ratification`,
        [{ field: 'examBoardId', message: 'Board is already ratified' }],
      );
    }

    // The next natural run of a module result held while the student's processing
    // was paused: recalculated before the pack's snapshot, so the pack shows it.
    if (this.#moduleResults) {
      await this.#moduleResults.recalculateHeld(tenantId, (await this.#getBoardRegistrations(board, tenantId)).map((r) => r.moduleRegistrationId));
    }
    const sourceTransactionTime = clockNow();
    const dataPackId = randomUUID();
    const candidates = await this.#buildCandidateProfiles(board, tenantId, sourceTransactionTime);
    const registrations = await this.#getBoardRegistrations(board, tenantId, sourceTransactionTime);
    const programmeIds = [...new Set(registrations.map((r) => r.programmeId).filter((p): p is string => p !== null))];
    const cited = [...citedInProfiles(candidates), ...await this.#progressionCitations(board, tenantId)];
    let packVersion = 1;

    const eventIds: string[] = [];

    await withTenantContext(this.db, tenantId, async (tx) => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`${tenantId}:${examBoardId}:data-pack`}))`);

      const previousRows = await tx.select().from(examBoardDataPacks).where(and(
        eq(examBoardDataPacks.examBoardId, examBoardId as `${string}-${string}-${string}-${string}-${string}`),
        eq(examBoardDataPacks.tenantId, tenantId as `${string}-${string}-${string}-${string}-${string}`),
        isNull(examBoardDataPacks.supersededById),
      )).limit(1);
      const previousPack = previousRows[0] ? dataPackToDto(previousRows[0]) : null;
      packVersion = previousPack ? previousPack.packVersion + 1 : 1;

      // The rule manifest and the pack hash are written with the pack (D-36).
      const manifest = await buildRuleManifest(tx, tenantId, {
        asOf: sourceTransactionTime, programmeIds, enrolmentIds: candidates.map((c) => c.enrolmentId), cited,
      });
      const ruleManifestRef = await storeRuleManifest(tx, tenantId, manifest);
      const hash = packHash({ tenantId, examBoardId, dataPackId, packVersion, sourceTransactionTime, ruleManifestRef, candidates });

      await tx.insert(examBoardDataPacks).values({
        id: dataPackId,
        tenantId: tenantId as `${string}-${string}-${string}-${string}-${string}`,
        examBoardId: examBoardId as `${string}-${string}-${string}-${string}-${string}`,
        packVersion,
        supersededById: previousPack
          ? previousPack.dataPackId as `${string}-${string}-${string}-${string}-${string}`
          : null,
        sourceTransactionTime,
        candidateCount: candidates.length,
        generatedAt: sourceTransactionTime,
        generatedBy: actorId,
        packHash: hash,
        ruleManifestRef,
      });

      if (previousPack) {
        await tx.update(examBoardDataPacks)
          .set({ supersededById: dataPackId })
          .where(and(
            eq(examBoardDataPacks.id, previousPack.dataPackId as `${string}-${string}-${string}-${string}-${string}`),
            eq(examBoardDataPacks.tenantId, tenantId as `${string}-${string}-${string}-${string}-${string}`),
          ));

        await tx.update(examBoardDataPacks)
          .set({ supersededById: null })
          .where(and(
            eq(examBoardDataPacks.id, dataPackId),
            eq(examBoardDataPacks.tenantId, tenantId as `${string}-${string}-${string}-${string}-${string}`),
          ));
      }

      if (candidates.length > 0) {
        await tx.insert(examBoardCandidateProfiles).values(candidates.map((candidate) => ({
          id: randomUUID(),
          tenantId: tenantId as `${string}-${string}-${string}-${string}-${string}`,
          dataPackId,
          enrolmentId: candidate.enrolmentId as `${string}-${string}-${string}-${string}-${string}`,
          personId: candidate.personId as `${string}-${string}-${string}-${string}-${string}`,
          profileData: candidate.profileData,
          createdAt: sourceTransactionTime,
        })));
      }


      // Events commit with the change (ADR-038).
      const payload: GovernanceExamBoardDataPackReadyV1Payload = {
        examBoardId,
        dataPackId,
        boardTypeCode: board.boardTypeCode,
        academicYear: board.academicYear,
        candidateCount: candidates.length,
        packVersion,
      };
      eventIds.push(await this.events.enqueue(tx, { tenantId: tenantId, type: EVENT_TYPES.GOVERNANCE_EXAM_BOARD_DATA_PACK_READY, correlationId: actorId, dataClassification: 'standard', payload: payload as unknown as Record<string, unknown> }));

    });

    await this.events.publishNow(tenantId, eventIds);

    return dataPackId;
  }

  async getDataPack(examBoardId: string, tenantId: string): Promise<DataPackDto> {
    await this.#getBoard(examBoardId, tenantId);
    const pack = await this.#getCurrentDataPack(examBoardId, tenantId);
    if (!pack) throw new NotFoundError('ExamBoardDataPack', examBoardId);
    return pack;
  }

  /** Returns the candidate profile for a specific data pack. */
  async getCandidateProfileByPack(dataPackId: string, enrolmentId: string, tenantId: string): Promise<CandidateProfileDto> {
    const rows = await withTenantContext(this.db, tenantId, async (tx) =>
      tx.select().from(examBoardCandidateProfiles).where(and(
        eq(examBoardCandidateProfiles.dataPackId, dataPackId as `${string}-${string}-${string}-${string}-${string}`),
        eq(examBoardCandidateProfiles.enrolmentId, enrolmentId as `${string}-${string}-${string}-${string}-${string}`),
        eq(examBoardCandidateProfiles.tenantId, tenantId as `${string}-${string}-${string}-${string}-${string}`),
      )).limit(1),
    );

    const row = rows[0];
    if (!row) throw new NotFoundError('ExamBoardCandidateProfile', enrolmentId);
    return profileRowToDto(row);
  }

  /** BL-556: every candidate profile in the board's current pack, by student number. */
  async listCandidateProfiles(examBoardId: string, tenantId: string): Promise<CandidateProfileDto[]> {
    const pack = await this.getDataPack(examBoardId, tenantId);
    const rows = await withTenantContext(this.db, tenantId, async (tx) =>
      tx.select().from(examBoardCandidateProfiles).where(and(
        eq(examBoardCandidateProfiles.dataPackId, pack.dataPackId as `${string}-${string}-${string}-${string}-${string}`),
        eq(examBoardCandidateProfiles.tenantId, tenantId as `${string}-${string}-${string}-${string}-${string}`),
      )),
    );
    const number = (r: CandidateProfileDto) => {
      const value = (r.profileData['candidate'] as Record<string, unknown> | undefined)?.['studentNumber'];
      return typeof value === 'string' ? value : '';
    };
    return rows.map(profileRowToDto).sort((a, b) => number(a).localeCompare(number(b)));
  }

  /** A pack read by id is read through its own board: one board's reader never reaches another's pack. */
  async assertPackOfBoard(examBoardId: string, dataPackId: string, tenantId: string): Promise<void> {
    const rows = await withTenantContext(this.db, tenantId, async (tx) =>
      tx.select({ id: examBoardDataPacks.id }).from(examBoardDataPacks).where(and(
        eq(examBoardDataPacks.id, dataPackId as `${string}-${string}-${string}-${string}-${string}`),
        eq(examBoardDataPacks.examBoardId, examBoardId as `${string}-${string}-${string}-${string}-${string}`),
        eq(examBoardDataPacks.tenantId, tenantId as `${string}-${string}-${string}-${string}-${string}`),
      )).limit(1),
    );
    if (!rows[0]) throw new NotFoundError('ExamBoardDataPack', dataPackId);
  }

  /** Returns the candidate profile from the current (non-superseded) data pack. */
  async getCandidateProfile(examBoardId: string, enrolmentId: string, tenantId: string): Promise<CandidateProfileDto> {
    const pack = await this.getDataPack(examBoardId, tenantId);
    return this.getCandidateProfileByPack(pack.dataPackId, enrolmentId, tenantId);
  }

  async recordMemberAttendance(examBoardId: string, tenantId: string, actorId: string, roleCode: string): Promise<string> {
    await this.#getBoard(examBoardId, tenantId);
    const rows = await withTenantContext(this.db, tenantId, async (tx) =>
      tx.insert(examBoardMemberAttendance).values({
        id: randomUUID(),
        tenantId: tenantId as `${string}-${string}-${string}-${string}-${string}`,
        examBoardId: examBoardId as `${string}-${string}-${string}-${string}-${string}`,
        actorId,
        roleCode,
        attendedAt: clockNow(),
      }).returning({ id: examBoardMemberAttendance.id }),
    );
    return rows[0]!.id;
  }

  async deferBoard(examBoardId: string, tenantId: string, actorId: string, input: DeferBoardInput): Promise<void> {
    const deferralEnabled = await flagEnabled(this.featureFlags, tenantId, 'exam-board.deferral.enabled');
    if (!deferralEnabled) {
      throw new ValidationError(
        'Board deferral is not enabled for this tenant',
        [{ field: 'examBoardId', message: 'Set exam-board.deferral.enabled flag to on to allow deferrals' }],
      );
    }

    const board = await this.#getBoard(examBoardId, tenantId);
    if (board.ratifiedAt) {
      throw new ValidationError('A ratified board cannot be deferred', [
        { field: 'examBoardId', message: 'Board is already ratified' },
      ]);
    }
    if (board.deferredAt) {
      throw new ValidationError('Board is already deferred', [
        { field: 'examBoardId', message: 'Board has already been deferred; reopen it first' },
      ]);
    }

    await withTenantContext(this.db, tenantId, async (tx) => {
      await tx.update(examBoards)
        .set({ deferredAt: clockNow(), deferralReason: input.reason ?? null })
        .where(and(
          eq(examBoards.id, examBoardId as `${string}-${string}-${string}-${string}-${string}`),
          eq(examBoards.tenantId, tenantId as `${string}-${string}-${string}-${string}-${string}`),
        ));
    });
  }

  async reopenBoard(examBoardId: string, tenantId: string, _actorId: string): Promise<void> {
    const board = await this.#getBoard(examBoardId, tenantId);
    if (board.ratifiedAt) {
      throw new ValidationError('A ratified board cannot be re-opened', [
        { field: 'examBoardId', message: 'Board is already ratified' },
      ]);
    }
    if (!board.deferredAt) {
      throw new ValidationError('Board is not deferred', [
        { field: 'examBoardId', message: 'Only a deferred board can be re-opened' },
      ]);
    }

    await withTenantContext(this.db, tenantId, async (tx) => {
      await tx.update(examBoards)
        .set({ deferredAt: null, deferralReason: null })
        .where(and(
          eq(examBoards.id, examBoardId as `${string}-${string}-${string}-${string}-${string}`),
          eq(examBoards.tenantId, tenantId as `${string}-${string}-${string}-${string}-${string}`),
        ));
    });
  }

  async recordQuorum(examBoardId: string, tenantId: string, memberCount: number, _actorId: string): Promise<void> {
    const board = await this.#getBoard(examBoardId, tenantId);
    if (board.ratifiedAt) {
      throw new ValidationError('Quorum cannot be recorded on a ratified board', [
        { field: 'examBoardId', message: 'Board is already ratified' },
      ]);
    }
    if (memberCount < 1) {
      throw new ValidationError('Member count must be at least 1', [
        { field: 'memberCount', message: 'Quorum count must be a positive integer' },
      ]);
    }

    await withTenantContext(this.db, tenantId, async (tx) => {
      await tx.update(examBoards)
        .set({ quorumCount: memberCount, quorumRecordedAt: clockNow() })
        .where(and(
          eq(examBoards.id, examBoardId as `${string}-${string}-${string}-${string}-${string}`),
          eq(examBoards.tenantId, tenantId as `${string}-${string}-${string}-${string}-${string}`),
        ));
    });
  }

  /**
   * Ratifies and locks a board (ADR-020, D-36). Ratification names the hash
   * of the current data pack, and the board's latest decision on that pack
   * must be to ratify: a pack regenerated after the decision makes it stale.
   */
  async ratifyBoard(examBoardId: string, tenantId: string, actorId: string, expectedPackHash: string): Promise<void> {
    const board = await this.#getBoard(examBoardId, tenantId);
    const pack = await this.#getCurrentDataPack(examBoardId, tenantId);
    if (!pack?.packHash) throw new ConflictError('Generate the board\'s data pack and record its decision before ratifying');
    if (pack.packHash !== expectedPackHash) {
      throw new ConflictError('The data pack has changed since it was shown; reload it and record the decision again');
    }
    const [latest] = await withTenantContext(this.db, tenantId, (tx) => tx.select().from(examBoardDecisions).where(and(
      eq(examBoardDecisions.tenantId, tenantId as `${string}-${string}-${string}-${string}-${string}`),
      eq(examBoardDecisions.examBoardId, examBoardId as `${string}-${string}-${string}-${string}-${string}`),
    )).orderBy(desc(examBoardDecisions.decidedAt)).limit(1));
    if (!latest || latest.dataPackId !== pack.dataPackId || latest.packHash !== pack.packHash) {
      throw new ConflictError('The board has not decided on the current data pack; record its decision first');
    }
    if (latest.decisionTypeCode !== 'ratify') {
      throw new ConflictError(`The board's latest decision on this pack is '${latest.decisionTypeCode}', not 'ratify'`);
    }
    // Separation of duties (BL-065): whoever recorded the board's decision cannot also ratify it.
    if (latest.decidedBy === actorId) {
      throw new ForbiddenError('You recorded the board\'s decision, so someone else must ratify it');
    }
    if (board.ratifiedAt) {
      throw new ValidationError('Exam board has already been ratified', [
        { field: 'examBoardId', message: 'Board is already ratified' },
      ]);
    }

    if (board.deferredAt) {
      throw new ValidationError('A deferred board cannot be ratified; reopen it first', [
        { field: 'examBoardId', message: 'Board is deferred' },
      ]);
    }

    // Always fetch — needed for the event payload regardless of flag state.
    // BL-266: the examiner's latest word counts; a qualified or withheld
    // sign-off is not a sign-off.
    const latestSignoff = await this.#getLatestExternalExaminerSignoff(examBoardId, tenantId);
    const externalExaminerConfirmedAt = latestSignoff?.statusCode === 'signed-off' ? latestSignoff.signedOffAt : null;

    // Stage 4: external-examiner.required is now flag-controlled (default on for UK statutory compliance)
    const externalExaminerRequired = await flagEnabled(this.featureFlags, tenantId, 'exam-board.external-examiner.required');
    if (externalExaminerRequired && !externalExaminerConfirmedAt) {
      const message = latestSignoff
        ? `The external examiner's latest sign-off is ${latestSignoff.statusCode === 'withheld' ? 'withheld' : 'qualified'}; the board ratifies only once they sign off without qualification`
        : 'External examiner sign-off is required before ratification';
      throw new ValidationError(message, [{ field: 'externalExaminerSignoff', message }]);
    }

    // BL-265 (BP-05-009 E1.1, D-05 pre-review F2/F3): a board ratifies only
    // when its latest quorum decision found it quorate, every declared
    // conflict is recused, and the ratifier has no conflict about a candidate.
    // Always: the exam-board.quorum.required flag no longer turns this off.
    const authority = new BoardAuthorityService(this.db);
    await authority.assertQuorumMet(tenantId, examBoardId);
    await authority.assertConflictsResolved(tenantId, examBoardId, actorId);

    // A board ratifies only what was put before it: a candidate held in the pack
    // (processing paused, ADR-040 4.4) has nothing ratified or locked, and goes to
    // the next board that considers them with figures (BL-625).
    const heldEnrolments = await this.#heldInPack(tenantId, pack.dataPackId);
    const registrationEnrolment = new Map((await this.#getBoardRegistrations(board, tenantId)).map((r) => [r.moduleRegistrationId, r.enrolmentId]));
    const coveredResults = (await this.#getCoveredModuleResults(board, tenantId))
      .filter((r) => !heldEnrolments.has(registrationEnrolment.get(r.moduleRegistrationId) ?? ''));
    const moduleResultIds = coveredResults.map((result) => result.moduleResultId);
    const moduleRegistrationIds = coveredResults.map((result) => result.moduleRegistrationId);
    const coveredProgressionDecisions = (await this.#getCoveredProgressionDecisions(board, tenantId))
      .filter((d) => !heldEnrolments.has(d.enrolmentId));
    const progressionDecisionIds = coveredProgressionDecisions.map((decision) => decision.progressionDecisionId);
    const ratifiedAt = clockNow();
    let lockedMarkCount = 0;
    let lockedProgressionCount = 0;
    const eventIds: string[] = [];

    // Inputs for the reassessment plans created at ratification (D-12).
    const ratifiedResults = coveredResults.flatMap((r) => {
      const enrolmentId = registrationEnrolment.get(r.moduleRegistrationId);
      return enrolmentId ? [{ moduleRegistrationId: r.moduleRegistrationId, enrolmentId, resultCode: r.resultCode }] : [];
    });
    const markCaps = await this.#reassessmentCaps(tenantId, coveredProgressionDecisions.map((d) => d.enrolmentId));

    await withTenantContext(this.db, tenantId, async (tx) => {
      await tx.update(examBoards)
        .set({ ratifiedAt, ratifiedDataPackId: pack.dataPackId, ratifiedPackHash: pack.packHash })
        .where(and(
          eq(examBoards.id, examBoardId as `${string}-${string}-${string}-${string}-${string}`),
          eq(examBoards.tenantId, tenantId as `${string}-${string}-${string}-${string}-${string}`),
        ));

      if (moduleResultIds.length > 0) {
        await tx.update(moduleResults)
          .set({ locked: true })
          .where(and(
            eq(moduleResults.tenantId, tenantId as `${string}-${string}-${string}-${string}-${string}`),
            inArray(moduleResults.id, moduleResultIds as Array<`${string}-${string}-${string}-${string}-${string}`>),
            isNull(moduleResults.recordedUntil),
          ));
      }

      if (moduleRegistrationIds.length > 0) {
        const lockedMarks = await tx.update(marks)
          .set({ locked: true })
          .where(and(
            eq(marks.tenantId, tenantId as `${string}-${string}-${string}-${string}-${string}`),
            inArray(marks.moduleRegistrationId, moduleRegistrationIds as Array<`${string}-${string}-${string}-${string}-${string}`>),
            isNull(marks.recordedUntil),
          ))
          .returning({ id: marks.id });
        lockedMarkCount = lockedMarks.length;
      }

      if (progressionDecisionIds.length > 0) {
        const lockedProgression = await tx.update(progressionDecisions)
          .set({
            locked: true,
            examBoardId,
          })
          .where(and(
            eq(progressionDecisions.tenantId, tenantId as `${string}-${string}-${string}-${string}-${string}`),
            inArray(progressionDecisions.id, progressionDecisionIds as Array<`${string}-${string}-${string}-${string}-${string}`>),
            isNull(progressionDecisions.recordedUntil),
          ))
          .returning({ id: progressionDecisions.id });
        lockedProgressionCount = lockedProgression.length;

        await planReassessmentsAtRatification(tx, tenantId, {
          decisions: coveredProgressionDecisions, results: ratifiedResults,
          capsFor: (enrolmentId) => markCaps.get(enrolmentId) ?? { resit: undefined, repeatStage: undefined }, actorId,
          modulePlanType: (await readTenantSettings(tx, tenantId)).value<ModulePlanType>('progression.reassessment.modulePlanType'),
        });
      }

      // Events commit with the ratification (ADR-038).
      const ratifiedPayload: GovernanceExamBoardRatifiedV1Payload = {
        examBoardId, boardTypeCode: board.boardTypeCode, academicYear: board.academicYear, ratifiedAt: ratifiedAt.toISOString(),
        externalExaminerConfirmedAt: externalExaminerConfirmedAt?.toISOString() ?? '', packHash: expectedPackHash, // equal to pack.packHash: checked above
      };
      eventIds.push(await this.events.enqueue(tx, { tenantId, type: EVENT_TYPES.GOVERNANCE_EXAM_BOARD_RATIFIED, correlationId: actorId, dataClassification: 'standard', payload: ratifiedPayload as unknown as Record<string, unknown> }));
      const lockedPayload: GovernanceRecordLockedV1Payload = {
        examBoardId,
        lockedEntityTypes: progressionDecisionIds.length > 0 ? ['module_result', 'mark', 'progression_decision'] : ['module_result', 'mark'],
        lockedCount: coveredResults.length + lockedMarkCount + lockedProgressionCount,
      };
      eventIds.push(await this.events.enqueue(tx, { tenantId, type: EVENT_TYPES.GOVERNANCE_RECORD_LOCKED, correlationId: actorId, dataClassification: 'standard', payload: lockedPayload as unknown as Record<string, unknown> }));
      for (const result of coveredResults) {
        const payload: AssessmentModuleResultRatifiedV1Payload = {
          moduleResultId: result.moduleResultId, moduleRegistrationId: result.moduleRegistrationId, aggregateMark: result.aggregateMark,
          resultCode: result.resultCode, examBoardId, ratifiedAt: ratifiedAt.toISOString(),
        };
        eventIds.push(await this.events.enqueue(tx, { tenantId, type: EVENT_TYPES.ASSESSMENT_MODULE_RESULT_RATIFIED, correlationId: actorId, dataClassification: 'personal', payload: payload as unknown as Record<string, unknown> }));
      }
    });

    if (this.#onRatified) {
      try {
        await this.#onRatified(tenantId, moduleRegistrationIds);
      } catch {
        // Ratification has happened; the VLE's roster reconciliation recovers a missed snapshot.
      }
    }

    await this.events.publishNow(tenantId, eventIds);
  }

  // ── Private helpers ─────────────────────────────────────────────────────────

  /** The enrolments a pack held (processing paused when it was generated). */
  async #heldInPack(tenantId: string, dataPackId: string): Promise<Set<string>> {
    const rows = await withTenantContext(this.db, tenantId, (tx) => tx.select({ enrolmentId: examBoardCandidateProfiles.enrolmentId })
      .from(examBoardCandidateProfiles).where(and(
        eq(examBoardCandidateProfiles.tenantId, tenantId as `${string}-${string}-${string}-${string}-${string}`),
        eq(examBoardCandidateProfiles.dataPackId, dataPackId as `${string}-${string}-${string}-${string}-${string}`),
        sql`(${examBoardCandidateProfiles.profileData} -> 'held') IS NOT NULL`,
      )));
    return new Set(rows.map((r) => r.enrolmentId));
  }

  async #buildCandidateProfiles(
    board: BoardRow,
    tenantId: string,
    sourceTransactionTime: Date,
  ): Promise<Array<{ enrolmentId: string; personId: string; profileData: Record<string, unknown> }>> {
    const registrations = await this.#getBoardRegistrations(board, tenantId, sourceTransactionTime);
    const boardContextDate = board.meetingDate ? new Date(`${board.meetingDate}T00:00:00.000Z`) : sourceTransactionTime;
    const byEnrolment = new Map<string, CandidateRegistration[]>();
    for (const registration of registrations) {
      const existing = byEnrolment.get(registration.enrolmentId) ?? [];
      existing.push(registration);
      byEnrolment.set(registration.enrolmentId, existing);
    }

    const profiles: Array<{ enrolmentId: string; personId: string; profileData: Record<string, unknown> }> = [];
    for (const [enrolmentId, rows] of byEnrolment.entries()) {
      const candidate = rows[0]!;
      // A paused student's results, marks and recommendation are held, with no figure; the
      // next pack after the restriction is lifted or released calculates them (site 'assessment.board-pack').
      if (await this.#gate?.calculationHeld(tenantId, candidate.personId, 'assessment')) {
        profiles.push({
          enrolmentId,
          personId: candidate.personId,
          profileData: {
            board: {
              examBoardId: board.id, boardTypeCode: board.boardTypeCode, academicYear: board.academicYear,
              academicPeriodId: board.academicPeriodId, sourceTransactionTime: sourceTransactionTime.toISOString(),
            },
            candidate: {
              enrolmentId, personId: candidate.personId, studentNumber: candidate.studentNumber,
              legalFirstName: candidate.legalFirstName, legalFamilyName: candidate.legalFamilyName,
            },
            held: { reasonCode: 'processing-restricted' },
            moduleRegistrations: rows.map((row) => ({
              moduleRegistrationId: row.moduleRegistrationId, moduleOfferingId: row.moduleOfferingId,
              academicPeriodId: row.academicPeriodId, statusCode: row.registrationStatusCode, held: true,
            })),
            preBoardRecommendation: { type: 'held', reason: 'Held: processing of this student\'s data is restricted' },
          },
        });
        continue;
      }
      const registrationIds = rows.map((row) => row.moduleRegistrationId);
      const moduleOfferingIds = rows.map((row) => row.moduleOfferingId);
      const [results, markRows, adjustments, ecs, misconduct, recommendation] = await Promise.all([
        this.#getModuleResults(registrationIds, tenantId, sourceTransactionTime),
        this.#getMarks(registrationIds, tenantId, sourceTransactionTime),
        this.#getAdjustmentIndicators(enrolmentId, tenantId, boardContextDate, sourceTransactionTime),
        this.#getEcFlags(enrolmentId, moduleOfferingIds, tenantId, sourceTransactionTime),
        this.#getMisconductFlags(enrolmentId, tenantId, sourceTransactionTime),
        this.#getClassificationRecommendation(enrolmentId, tenantId),
      ]);

      profiles.push({
        enrolmentId,
        personId: candidate.personId,
        profileData: {
          board: {
            examBoardId: board.id,
            boardTypeCode: board.boardTypeCode,
            academicYear: board.academicYear,
            academicPeriodId: board.academicPeriodId,
            sourceTransactionTime: sourceTransactionTime.toISOString(),
          },
          candidate: {
            enrolmentId,
            personId: candidate.personId,
            studentNumber: candidate.studentNumber,
            legalFirstName: candidate.legalFirstName,
            legalFamilyName: candidate.legalFamilyName,
          },
          moduleRegistrations: rows.map((row) => ({
            moduleRegistrationId: row.moduleRegistrationId,
            moduleOfferingId: row.moduleOfferingId,
            academicPeriodId: row.academicPeriodId,
            statusCode: row.registrationStatusCode,
            moduleResult: results.find((result) => result.moduleRegistrationId === row.moduleRegistrationId) ?? null,
            marks: markRows.filter((mark) => mark.moduleRegistrationId === row.moduleRegistrationId),
          })),
          adjustments,
          exceptionalCircumstances: ecs,
          misconduct,
          preBoardRecommendation: recommendation,
        },
      });
    }

    return profiles;
  }

  /** The rule versions behind the progression decisions a board covers (D-36 manifest). */
  async #progressionCitations(board: BoardRow, tenantId: string): Promise<RuleVersionCitation[]> {
    const decisions = await this.#getCoveredProgressionDecisions(board, tenantId);
    if (decisions.length === 0) return [];
    const rows = await withTenantContext(this.db, tenantId, (tx) => tx.execute(sql`
      SELECT DISTINCT ON (progression_decision_id) rule_versions FROM progression_calculation_evidence
      WHERE tenant_id = ${tenantId}::uuid
        AND progression_decision_id IN (${sql.join(decisions.map((d) => sql`${d.progressionDecisionId}::uuid`), sql`, `)})
      ORDER BY progression_decision_id, calculated_at DESC
    `)) as unknown as Array<{ rule_versions: RuleVersionCitation[] }>;
    return rows.flatMap((r) => r.rule_versions ?? []);
  }

  async #getClassificationRecommendation(enrolmentId: string, tenantId: string): Promise<Record<string, unknown>> {
    if (!this.awardService) {
      return { type: 'not-available', reason: 'Classification service not configured' };
    }
    try {
      const rec = await this.awardService.calculateClassification(enrolmentId, tenantId);
      return {
        type:               'calculated',
        aggregateMark:      rec.aggregateMark,
        classificationCode: rec.classificationCode,
        algorithm:          rec.algorithm,
        boundariesApplied:  rec.boundariesApplied,
        inDiscretionZone:   rec.inDiscretionZone,
        ruleVersions:       rec.ruleVersions,
        note:               'Pre-board recommendation only — not ratified',
      };
    } catch {
      return { type: 'not-evaluated', reason: 'Insufficient data to calculate recommendation' };
    }
  }

  async #getBoardRegistrations(board: BoardRow, tenantId: string, asOf?: Date): Promise<CandidateRegistration[]> {
    const rows = await withTenantContext(this.db, tenantId, async (tx) =>
      tx.select({
        enrolmentId: enrolments.id,
        personId: enrolments.personId,
        studentNumber: persons.studentNumber,
        legalFirstName: personIdentities.legalFirstName,
        legalFamilyName: personIdentities.legalFamilyName,
        moduleRegistrationId: moduleRegistrations.id,
        moduleOfferingId: moduleRegistrations.moduleOfferingId,
        academicPeriodId: moduleOfferings.academicPeriodId,
        registrationStatusCode: moduleRegistrations.statusCode,
        programmeId: enrolments.programmeId,
      })
        .from(moduleRegistrations)
        .innerJoin(enrolments, eq(moduleRegistrations.enrolmentId, enrolments.id))
        .innerJoin(persons, eq(enrolments.personId, persons.id))
        .innerJoin(personIdentities, eq(persons.id, personIdentities.personId))
        .innerJoin(moduleOfferings, eq(moduleRegistrations.moduleOfferingId, moduleOfferings.id))
        .innerJoin(academicPeriods, eq(moduleOfferings.academicPeriodId, academicPeriods.id))
        .where(and(
          eq(moduleRegistrations.tenantId, tenantId as `${string}-${string}-${string}-${string}-${string}`),
          eq(enrolments.tenantId, tenantId as `${string}-${string}-${string}-${string}-${string}`),
          eq(persons.tenantId, tenantId as `${string}-${string}-${string}-${string}-${string}`),
          eq(personIdentities.tenantId, tenantId as `${string}-${string}-${string}-${string}-${string}`),
          eq(moduleOfferings.tenantId, tenantId as `${string}-${string}-${string}-${string}-${string}`),
          eq(academicPeriods.tenantId, tenantId as `${string}-${string}-${string}-${string}-${string}`),
          eq(academicPeriods.academicYear, board.academicYear),
          ...(board.academicPeriodId ? [eq(moduleOfferings.academicPeriodId, board.academicPeriodId as `${string}-${string}-${string}-${string}-${string}`)] : []),
          eq(enrolments.statusCode, 'enrolled'),
          inArray(moduleRegistrations.statusCode, ['registered', 'completed']),
          this.#currentAt(moduleRegistrations.recordedAt, moduleRegistrations.recordedUntil, asOf),
          // Enrolment has one current version per valid period (ADR-037): the one valid at the snapshot time, as known then.
          asOf ? pointInTimeWhere(enrolments, { validAt: asOf, recordedAt: asOf }) : enrolmentCurrent(),
          this.#currentAt(personIdentities.recordedAt, personIdentities.recordedUntil, asOf),
        )),
    );
    return rows;
  }

  /**
   * Returns the module results covered by this board for ratification locking.
   *
   * Scopes by the academic period's academic year (matching the board's year) rather
   * than enrolments.academicYearOfEntry, so returning students whose modules fall
   * in the board's year are correctly included regardless of their enrollment year.
   */
  async #getCoveredModuleResults(board: BoardRow, tenantId: string): Promise<CoveredModuleResult[]> {
    const rows = await withTenantContext(this.db, tenantId, async (tx) =>
      tx.select({
        moduleResultId: moduleResults.id,
        moduleRegistrationId: moduleResults.moduleRegistrationId,
        aggregateMark: moduleResults.aggregateMark,
        resultCode: moduleResults.resultCode,
      })
        .from(moduleResults)
        .innerJoin(moduleRegistrations, eq(moduleResults.moduleRegistrationId, moduleRegistrations.id))
        .innerJoin(moduleOfferings, eq(moduleRegistrations.moduleOfferingId, moduleOfferings.id))
        .innerJoin(academicPeriods, eq(moduleOfferings.academicPeriodId, academicPeriods.id))
        .where(and(
          eq(moduleResults.tenantId, tenantId as `${string}-${string}-${string}-${string}-${string}`),
          eq(moduleRegistrations.tenantId, tenantId as `${string}-${string}-${string}-${string}-${string}`),
          eq(moduleOfferings.tenantId, tenantId as `${string}-${string}-${string}-${string}-${string}`),
          eq(academicPeriods.tenantId, tenantId as `${string}-${string}-${string}-${string}-${string}`),
          eq(academicPeriods.academicYear, board.academicYear),
          ...(board.academicPeriodId ? [eq(moduleOfferings.academicPeriodId, board.academicPeriodId as `${string}-${string}-${string}-${string}-${string}`)] : []),
          isNull(moduleResults.recordedUntil),
          isNull(moduleRegistrations.recordedUntil),
        )),
    );

    return rows.map((row) => ({
      moduleResultId: row.moduleResultId,
      moduleRegistrationId: row.moduleRegistrationId,
      aggregateMark: Number(row.aggregateMark),
      resultCode: row.resultCode,
    }));
  }

  /**
   * SME-59 (BL-180) and SME-21 (BL-181): the students on a ratified board
   * whose resit or repeat-year decision left a module (or the stage) without
   * a reassessment plan: a cap or limit rule was not set at ratification, or
   * the plan would go past the attempt or repeat limit. Worked out with the
   * same function ratification plans with, against the rules in force now,
   * so a student leaves the list once a plan exists; setting a rule never
   * hides them.
   */
  async reassessmentExceptions(examBoardId: string, tenantId: string): Promise<ReassessmentException[]> {
    const t = tenantId as `${string}-${string}-${string}-${string}-${string}`;
    const board = await this.#getBoard(examBoardId, tenantId);
    const loaded = await withTenantContext(this.db, tenantId, async (tx) => {
      const decisions = await tx.select({
        progressionDecisionId: progressionDecisions.id, enrolmentId: progressionDecisions.enrolmentId,
        decisionCode: progressionDecisions.decisionCode, academicYear: progressionDecisions.academicYear,
      }).from(progressionDecisions).where(and(
        eq(progressionDecisions.tenantId, t), eq(progressionDecisions.examBoardId, examBoardId as typeof t),
        inArray(progressionDecisions.decisionCode, ['resit', 'repeat-year']), isNull(progressionDecisions.recordedUntil),
      ));
      if (decisions.length === 0) return null;
      const enrolmentIds = [...new Set(decisions.map((d) => d.enrolmentId))];
      const prior = await priorPlans(tx, tenantId, enrolmentIds);
      return { decisions, prior };
    });
    if (!loaded) return [];
    const { decisions, prior } = loaded;
    const enrolmentIds = new Set(decisions.map((d) => d.enrolmentId));
    const registrations = (await this.#getBoardRegistrations(board, tenantId)).filter((r) => enrolmentIds.has(r.enrolmentId));
    const regIds = registrations.map((r) => r.moduleRegistrationId as typeof t);
    const results = regIds.length === 0 ? [] : await withTenantContext(this.db, tenantId, (tx) => tx.select({
      moduleRegistrationId: moduleResults.moduleRegistrationId, resultCode: moduleResults.resultCode, moduleCode: modules.code,
    }).from(moduleResults)
      .innerJoin(moduleRegistrations, and(eq(moduleRegistrations.id, moduleResults.moduleRegistrationId), isNull(moduleRegistrations.recordedUntil)))
      .innerJoin(moduleOfferings, eq(moduleOfferings.id, moduleRegistrations.moduleOfferingId))
      .leftJoin(modules, and(eq(modules.id, moduleOfferings.moduleId), isNull(modules.recordedUntil)))
      .where(and(eq(moduleResults.tenantId, t), inArray(moduleResults.moduleRegistrationId, regIds), isNull(moduleResults.recordedUntil))));
    const enrolmentOf = new Map(registrations.map((r) => [r.moduleRegistrationId, r]));
    const titles = await withTenantContext(this.db, tenantId, (tx) => tx.select({ enrolmentId: enrolments.id, title: programmes.title })
      .from(enrolments).leftJoin(programmes, and(eq(programmes.id, enrolments.programmeId), isNull(programmes.recordedUntil)))
      .where(and(eq(enrolments.tenantId, t), inArray(enrolments.id, [...enrolmentIds] as Array<typeof t>), enrolmentCurrent())));
    const caps = await this.#reassessmentCaps(tenantId, [...enrolmentIds]);
    const settings = await withTenantContext(this.db, tenantId, (tx) => readTenantSettings(tx, tenantId));

    const calls = reassessmentCalls({
      decisions, prior,
      results: results.map((r) => ({ moduleRegistrationId: r.moduleRegistrationId, enrolmentId: enrolmentOf.get(r.moduleRegistrationId)!.enrolmentId, resultCode: r.resultCode })),
      capsFor: (enrolmentId) => caps.get(enrolmentId) ?? { resit: undefined, repeatStage: undefined },
      modulePlanType: settings.value<ModulePlanType>('progression.reassessment.modulePlanType'),
    }).filter((c) => !hasLivePlan(prior, c.decision.progressionDecisionId, c.moduleRegistrationId))
      .filter((c) => c.decision.decisionCode !== 'defer' && c.plan?.planTypeCode !== 'deferral');

    return calls.map((c) => {
      const person = registrations.find((r) => r.enrolmentId === c.decision.enrolmentId);
      const moduleCode = results.find((r) => r.moduleRegistrationId === c.moduleRegistrationId)?.moduleCode ?? null;
      const gap = c.gap;
      const stage = c.moduleRegistrationId === null;
      const ruleTypeCode: ReassessmentRuleType = gap?.ruleTypeCode ?? (stage ? 'repeat-stage-mark-cap' : 'resit-mark-cap');
      const what = RULE_LABEL[ruleTypeCode];
      const reason = !gap ? `${stage ? 'Repeat' : 'Reassessment'} now allowed: create it from the student’s record`
        : gap.limitReached ? (stage
          ? `Repeat limit reached: this would be repeat ${gap.attempt} of ${gap.limit} allowed. The board decides what happens instead`
          : `Attempt limit reached: this would be attempt ${gap.attempt} of ${gap.limit} allowed. The board decides what happens instead`)
          : `${what} not set for ${titles.find((x) => x.enrolmentId === c.decision.enrolmentId)?.title ?? 'this programme'}`;
      return {
        progressionDecisionId: c.decision.progressionDecisionId, enrolmentId: c.decision.enrolmentId,
        decisionCode: c.decision.decisionCode as 'resit' | 'repeat-year',
        studentName: person ? `${person.legalFirstName} ${person.legalFamilyName ?? ''}`.trim() : null,
        studentNumber: person?.studentNumber ?? null,
        moduleRegistrationId: c.moduleRegistrationId, moduleCode,
        ruleTypeCode, ruleSet: !gap, limitReached: gap?.limitReached ?? false, reason,
      };
    });
  }

  /**
   * SME-59 (BL-180): the resit and repeat-stage caps for each enrolment's
   * programme, from its rules. `undefined` means the rule is not set and no
   * built-in default may be used (production): the plan is not created and the
   * student is listed for the board (reassessmentExceptions).
   */
  async #reassessmentCaps(tenantId: string, enrolmentIds: string[]): Promise<Map<string, ReassessmentCaps>> {
    const caps = new Map<string, ReassessmentCaps>();
    if (!this.rules || enrolmentIds.length === 0) return caps;
    const rows = await withTenantContext(this.db, tenantId, (tx) => tx.select({ id: enrolments.id, programmeId: enrolments.programmeId })
      .from(enrolments).where(and(
        eq(enrolments.tenantId, tenantId as `${string}-${string}-${string}-${string}-${string}`),
        inArray(enrolments.id, [...new Set(enrolmentIds)] as Array<`${string}-${string}-${string}-${string}-${string}`>),
        enrolmentCurrent(),
      )));
    const unset = async <T>(f: () => Promise<T>): Promise<T | undefined> => {
      try { return await f(); } catch (err) { if (err instanceof RuleNotConfiguredError) return undefined; throw err; }
    };
    for (const row of rows) {
      const ctx = { tenantId, programmeId: row.programmeId ?? '' };
      caps.set(row.id, {
        resit: await unset(() => this.rules!.resolveResitMarkCap(ctx)),
        repeatStage: await unset(() => this.rules!.resolveRepeatStageMarkCap(ctx)),
        attempts: await unset(() => this.rules!.resolveAttemptLimit(ctx)),
        repeats: await unset(() => this.rules!.resolveRepeatStageLimit(ctx)),
      });
    }
    return caps;
  }

  async #getCoveredProgressionDecisions(board: BoardRow, tenantId: string): Promise<Array<{ progressionDecisionId: string; enrolmentId: string; decisionCode: string; academicYear: string }>> {
    const registrations = await this.#getBoardRegistrations(board, tenantId);
    const enrolmentIds = [...new Set(registrations.map((registration) => registration.enrolmentId))];
    if (enrolmentIds.length === 0) return [];

    return withTenantContext(this.db, tenantId, async (tx) =>
      tx.select({
        progressionDecisionId: progressionDecisions.id, enrolmentId: progressionDecisions.enrolmentId,
        decisionCode: progressionDecisions.decisionCode, academicYear: progressionDecisions.academicYear,
      }).from(progressionDecisions).where(and(
        eq(progressionDecisions.tenantId, tenantId as `${string}-${string}-${string}-${string}-${string}`),
        eq(progressionDecisions.academicYear, board.academicYear),
        inArray(progressionDecisions.enrolmentId, enrolmentIds as Array<`${string}-${string}-${string}-${string}-${string}`>),
        isNull(progressionDecisions.recordedUntil),
      )),
    );
  }

  async #getModuleResults(moduleRegistrationIds: string[], tenantId: string, asOf?: Date): Promise<Array<Record<string, unknown>>> {
    if (moduleRegistrationIds.length === 0) return [];
    const rows = await withTenantContext(this.db, tenantId, async (tx) =>
      tx.select().from(moduleResults).where(and(
        eq(moduleResults.tenantId, tenantId as `${string}-${string}-${string}-${string}-${string}`),
        inArray(moduleResults.moduleRegistrationId, moduleRegistrationIds as Array<`${string}-${string}-${string}-${string}-${string}`>),
        this.#currentAt(moduleResults.recordedAt, moduleResults.recordedUntil, asOf),
      )),
    );
    return rows.map((row) => ({
      moduleResultId: row.id,
      moduleRegistrationId: row.moduleRegistrationId,
      aggregateMark: Number(row.aggregateMark),
      resultCode: row.resultCode,
      locked: row.locked,
      calculatedAt: row.calculatedAt.toISOString(),
      ruleVersions: row.ruleVersions ?? [],
    }));
  }

  async #getMarks(moduleRegistrationIds: string[], tenantId: string, asOf?: Date): Promise<Array<Record<string, unknown>>> {
    if (moduleRegistrationIds.length === 0) return [];
    const rows = await withTenantContext(this.db, tenantId, async (tx) =>
      tx.select({
        markId: marks.id,
        moduleRegistrationId: marks.moduleRegistrationId,
        assessmentComponentId: marks.assessmentComponentId,
        componentTypeCode: assessmentComponents.componentTypeCode,
        title: assessmentComponents.title,
        rawMark: marks.rawMark,
        adjustedMark: marks.adjustedMark,
        attemptNumber: marks.attemptNumber,
        penaltyApplied: marks.penaltyApplied,
        locked: marks.locked,
        ruleVersions: marks.ruleVersions,
      })
        .from(marks)
        .innerJoin(assessmentComponents, eq(marks.assessmentComponentId, assessmentComponents.id))
        .where(and(
          eq(marks.tenantId, tenantId as `${string}-${string}-${string}-${string}-${string}`),
          eq(assessmentComponents.tenantId, tenantId as `${string}-${string}-${string}-${string}-${string}`),
          inArray(marks.moduleRegistrationId, moduleRegistrationIds as Array<`${string}-${string}-${string}-${string}-${string}`>),
          this.#currentAt(marks.recordedAt, marks.recordedUntil, asOf),
        )),
    );
    return rows.map((row) => ({
      ...row,
      rawMark: Number(row.rawMark),
      adjustedMark: Number(row.adjustedMark),
    }));
  }

  async #getAdjustmentIndicators(enrolmentId: string, tenantId: string, activeAt: Date, asOf?: Date): Promise<Array<Record<string, unknown>>> {
    const rows = await withTenantContext(this.db, tenantId, async (tx) =>
      tx.select({
        adjustmentId: reasonableAdjustments.id,
        adjustmentTypeCode: reasonableAdjustments.adjustmentTypeCode,
        scopeCode: reasonableAdjustments.scopeCode,
        validFrom: reasonableAdjustments.validFrom,
        validTo: reasonableAdjustments.validTo,
        distributionId: adjustmentDistributions.id,
        targetSystem: adjustmentDistributions.targetSystem,
        statusCode: adjustmentDistributions.statusCode,
      })
        .from(reasonableAdjustments)
        .leftJoin(adjustmentDistributions, and(
          eq(adjustmentDistributions.adjustmentId, reasonableAdjustments.id),
          eq(adjustmentDistributions.tenantId, tenantId as `${string}-${string}-${string}-${string}-${string}`),
        ))
        .where(and(
          eq(reasonableAdjustments.enrolmentId, enrolmentId as `${string}-${string}-${string}-${string}-${string}`),
          eq(reasonableAdjustments.tenantId, tenantId as `${string}-${string}-${string}-${string}-${string}`),
          this.#currentAt(reasonableAdjustments.recordedAt, reasonableAdjustments.recordedUntil, asOf),
        )),
    );
    const byAdjustment = new Map<string, {
      adjustmentId: string;
      adjustmentTypeCode: string;
      scopeCode: string;
      distributionStatuses: Array<Record<string, unknown>>;
    }>();
    for (const row of rows.filter((candidate) => candidate.validFrom <= activeAt && (candidate.validTo === null || candidate.validTo > activeAt))) {
      const existing = byAdjustment.get(row.adjustmentId) ?? {
        adjustmentId: row.adjustmentId,
        adjustmentTypeCode: row.adjustmentTypeCode,
        scopeCode: row.scopeCode,
        distributionStatuses: [],
      };
      if (row.distributionId) {
        existing.distributionStatuses.push({
          distributionId: row.distributionId,
          targetSystem: row.targetSystem,
          statusCode: row.statusCode,
        });
      }
      byAdjustment.set(row.adjustmentId, existing);
    }
    return [...byAdjustment.values()];
  }

  async #getEcFlags(enrolmentId: string, moduleOfferingIds: string[], tenantId: string, asOf?: Date): Promise<Array<Record<string, unknown>>> {
    const rows = await withTenantContext(this.db, tenantId, async (tx) =>
      tx.select().from(exceptionalCircumstances).where(and(
        eq(exceptionalCircumstances.enrolmentId, enrolmentId as `${string}-${string}-${string}-${string}-${string}`),
        eq(exceptionalCircumstances.tenantId, tenantId as `${string}-${string}-${string}-${string}-${string}`),
        this.#currentAt(exceptionalCircumstances.recordedAt, exceptionalCircumstances.recordedUntil, asOf),
      )),
    );
    return rows
      .filter((row) => row.moduleOfferingId === null || moduleOfferingIds.includes(row.moduleOfferingId))
      .map((row) => ({
        exceptionalCircumstancesId: row.id,
        moduleOfferingId: row.moduleOfferingId,
        outcomeCode: row.outcomeCode,
        determinationDate: row.determinationDate,
      }));
  }

  async #getMisconductFlags(enrolmentId: string, tenantId: string, asOf?: Date): Promise<Array<Record<string, unknown>>> {
    const rows = await withTenantContext(this.db, tenantId, async (tx) =>
      tx.select({
        misconductCaseId: misconductCaseReferences.id,
        misconductOutcomeId: misconductOutcomes.id,
        caseReference: misconductCaseReferences.caseReference,
        caseStatusCode: misconductCaseReferences.caseStatusCode,
        penaltyCode: misconductOutcomes.penaltyCode,
        effectiveDate: misconductOutcomes.effectiveDate,
      })
        .from(misconductOutcomes)
        .innerJoin(misconductCaseReferences, eq(misconductOutcomes.misconductCaseId, misconductCaseReferences.id))
        .where(and(
          eq(misconductOutcomes.enrolmentId, enrolmentId as `${string}-${string}-${string}-${string}-${string}`),
          eq(misconductOutcomes.tenantId, tenantId as `${string}-${string}-${string}-${string}-${string}`),
          eq(misconductCaseReferences.tenantId, tenantId as `${string}-${string}-${string}-${string}-${string}`),
          this.#currentAt(misconductOutcomes.recordedAt, misconductOutcomes.recordedUntil, asOf),
          this.#currentAt(misconductCaseReferences.recordedAt, misconductCaseReferences.recordedUntil, asOf),
        )),
    );
    const effects = await this.#getMisconductEffects(rows.map((row) => row.misconductOutcomeId), tenantId, asOf);
    return rows.map((row) => ({
      ...row,
      penaltyEffects: effects.filter((effect) => effect.misconductOutcomeId === row.misconductOutcomeId),
    }));
  }

  async #getMisconductEffects(outcomeIds: string[], tenantId: string, asOf?: Date): Promise<Array<Record<string, unknown>>> {
    if (outcomeIds.length === 0) return [];
    const rows = await withTenantContext(this.db, tenantId, async (tx) =>
      tx.select().from(misconductPenaltyEffects).where(and(
        eq(misconductPenaltyEffects.tenantId, tenantId as `${string}-${string}-${string}-${string}-${string}`),
        inArray(misconductPenaltyEffects.misconductOutcomeId, outcomeIds as Array<`${string}-${string}-${string}-${string}-${string}`>),
        this.#currentAt(misconductPenaltyEffects.recordedAt, misconductPenaltyEffects.recordedUntil, asOf),
      )),
    );
    return rows.map((row) => ({
      penaltyEffectId: row.id,
      misconductOutcomeId: row.misconductOutcomeId,
      targetEntityType: row.targetEntityType,
      targetEntityId: row.targetEntityId,
      penaltyDetail: row.penaltyDetail,
    }));
  }

  #currentAt(recordedAt: unknown, recordedUntil: unknown, asOf?: Date) {
    if (!asOf) return isNull(recordedUntil as never);
    return and(
      lte(recordedAt as never, asOf),
      or(isNull(recordedUntil as never), gt(recordedUntil as never, asOf)),
    );
  }

  async #getBoard(examBoardId: string, tenantId: string): Promise<BoardRow> {
    const rows = await withTenantContext(this.db, tenantId, async (tx) =>
      tx
        .select({
          id:               examBoards.id,
          tenantId:         examBoards.tenantId,
          boardTypeCode:    examBoards.boardTypeCode,
          academicYear:     examBoards.academicYear,
          academicPeriodId: examBoards.academicPeriodId,
          periodCode:       academicPeriods.periodCode,
          meetingDate:      examBoards.meetingDate,
          ratifiedAt:       examBoards.ratifiedAt,
          deferredAt:       examBoards.deferredAt,
          deferralReason:   examBoards.deferralReason,
          quorumCount:      examBoards.quorumCount,
          quorumRecordedAt: examBoards.quorumRecordedAt,
          actorId:          examBoards.actorId,
          createdAt:        examBoards.createdAt,
        })
        .from(examBoards)
        .leftJoin(
          academicPeriods,
          eq(examBoards.academicPeriodId, academicPeriods.id),
        )
        .where(and(
          eq(examBoards.id, examBoardId as `${string}-${string}-${string}-${string}-${string}`),
          eq(examBoards.tenantId, tenantId as `${string}-${string}-${string}-${string}-${string}`),
        ))
        .limit(1),
    );
    if (!rows[0]) throw new NotFoundError('ExamBoard', examBoardId);
    return rows[0];
  }

  async #getLatestExternalExaminerSignoff(examBoardId: string, tenantId: string): Promise<{ signedOffAt: Date; statusCode: string } | null> {
    const rows = await withTenantContext(this.db, tenantId, async (tx) =>
      tx.select({ signedOffAt: externalExaminerSignoffs.signedOffAt, statusCode: externalExaminerSignoffs.statusCode }).from(externalExaminerSignoffs).where(and(
        eq(externalExaminerSignoffs.examBoardId, examBoardId as `${string}-${string}-${string}-${string}-${string}`),
        eq(externalExaminerSignoffs.tenantId, tenantId as `${string}-${string}-${string}-${string}-${string}`),
      )).orderBy(desc(externalExaminerSignoffs.signedOffAt)).limit(1),
    );
    return rows[0] ?? null;
  }

  async #getCurrentDataPack(examBoardId: string, tenantId: string): Promise<DataPackDto | null> {
    const rows = await withTenantContext(this.db, tenantId, async (tx) =>
      tx.select().from(examBoardDataPacks).where(and(
        eq(examBoardDataPacks.examBoardId, examBoardId as `${string}-${string}-${string}-${string}-${string}`),
        eq(examBoardDataPacks.tenantId, tenantId as `${string}-${string}-${string}-${string}-${string}`),
        isNull(examBoardDataPacks.supersededById),
      )).limit(1),
    );
    return rows[0] ? dataPackToDto(rows[0]) : null;
  }

  async #ensureAcademicPeriod(academicPeriodId: string, tenantId: string): Promise<string> {
    const rows = await withTenantContext(this.db, tenantId, async (tx) =>
      tx.select({ academicYear: academicPeriods.academicYear }).from(academicPeriods).where(and(
        eq(academicPeriods.id, academicPeriodId as `${string}-${string}-${string}-${string}-${string}`),
        eq(academicPeriods.tenantId, tenantId as `${string}-${string}-${string}-${string}-${string}`),
      )).limit(1),
    );
    if (rows.length === 0) throw new NotFoundError('AcademicPeriod', academicPeriodId);
    return rows[0]!.academicYear;
  }

  async #validateBoardType(tenantId: string, boardTypeCode: string): Promise<void> {
    const isValid = await this.valueSets.validateFieldValue('exam_board', 'board_type_code', boardTypeCode, tenantId);
    if (isValid === false) {
      throw new ValidationError(
        `Invalid value '${boardTypeCode}' for exam_board.board_type_code`,
        [{ field: 'boardTypeCode', message: 'Value is not active in the configured value set' }],
      );
    }
  }
}

function boardToDto(row: BoardRow): ExamBoardDto {
  return {
    examBoardId:      row.id,
    boardTypeCode:    row.boardTypeCode,
    academicYear:     row.academicYear,
    academicPeriodId: row.academicPeriodId,
    periodCode:       row.periodCode ?? null,
    meetingDate:      row.meetingDate,
    ratifiedAt:       row.ratifiedAt,
    deferredAt:       row.deferredAt,
    deferralReason:   row.deferralReason,
    quorumCount:      row.quorumCount,
    quorumRecordedAt: row.quorumRecordedAt,
    actorId:          row.actorId,
    createdAt:        row.createdAt,
  };
}

function dataPackToDto(row: typeof examBoardDataPacks.$inferSelect): DataPackDto {
  return {
    dataPackId: row.id,
    examBoardId: row.examBoardId,
    packVersion: row.packVersion,
    supersededById: row.supersededById,
    sourceTransactionTime: row.sourceTransactionTime,
    candidateCount: row.candidateCount,
    generatedAt: row.generatedAt,
    generatedBy: row.generatedBy,
    packHash: row.packHash,
    ruleManifestRef: row.ruleManifestRef,
  };
}

function profileRowToDto(row: typeof examBoardCandidateProfiles.$inferSelect): CandidateProfileDto {
  return {
    candidateProfileId: row.id,
    dataPackId: row.dataPackId,
    enrolmentId: row.enrolmentId,
    personId: row.personId,
    profileData: row.profileData as Record<string, unknown>,
    createdAt: row.createdAt,
  };
}
