import { randomUUID } from 'node:crypto';

import { and, eq, gt, isNull, lte, or } from 'drizzle-orm';
import {
  pgrSupervisionCases,
  pgrSupervisorNominations,
  staffAssignments,
  type Db,
  type TenantScopedDb,
  withTenantContext,
} from '@revelation-srs/db';
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '@revelation-srs/domain';

import type { BusinessCaseService } from '../cases/business-case-service.js';
import { clockNow } from '../clock.js';
import { PARTNER_FLOWS, type RegulatoryLineHolds } from '../privacy/regulatory-holds.js';
import type { DeliveryService } from '../delivery/delivery-service.js';
import { requestAccountAccess } from '../delivery/producers/access.js';
import { requestResearchPortalSnapshot } from '../delivery/producers/research-flows.js';
import type { RegulatoryExchangeService } from '../regulatory/exchange-service.js';
import type { ValueSetService } from '../value-sets/service.js';

type Uuid = `${string}-${string}-${string}-${string}-${string}`;

/**
 * PGR supervision and research context (BP-03-007, BPR-D07 part 1, ADR-023).
 *
 * pgr_supervision_case extends the shared business_case primitive.
 * Nominations are working data attached to the case only — staff_assignment
 * rows are created solely once the PGR Director/Committee approves
 * (BP-03-007 step 6), so an incomplete or unapproved team is never
 * representable as current. A change of supervisor or the close of
 * supervision ends the superseded assignments in valid time (a new version
 * with validTo), so "who supervised this candidate, and when" stays
 * answerable; recordedUntil alone is kept for corrections (ADR-013, BL-465).
 */

export interface OpenSupervisionCaseInput {
  enrolmentId:        string;
  ownerId:            string;
  degreeAim?:         string;
  researchArea?:      string;
  schoolOwner?:       string;
  intendedStartDate?: string;
}

export interface NominateSupervisorInput {
  personId:               string;
  roleDetailCode:         'principal' | 'additional' | 'external';
  orgOwner?:              string;
  externalOrganisation?:  string;
  contractualStatusCode?: string;
  accessLevelCode?:       string;
}

export interface DirectorDecisionInput {
  decisionTypeCode: 'approve' | 'return' | 'reject';
  reasonText?:      string;
}

export interface SupervisionCaseDto {
  supervisionCaseId: string;
  businessCaseId:    string;
  enrolmentId:       string;
  statusCode:        string;
  ownerId:           string;
  degreeAim:         string | null;
  researchArea:      string | null;
  schoolOwner:       string | null;
  intendedStartDate: string | null;
  createdAt:         Date;
}

export interface SupervisorNominationDto {
  nominationId:           string;
  supervisionCaseId:      string;
  personId:               string;
  roleDetailCode:         string;
  orgOwner:               string | null;
  externalOrganisation:   string | null;
  contractualStatusCode:  string | null;
  accessLevelCode:        string | null;
  eligibilityCheckedAt:   Date | null;
  /** BL-259: what the check found; null for a check recorded before results were kept. */
  eligibilityResultCode:  string | null;
  eligibilityFacts:       EligibilityFact[] | null;
  hrDataAsAt:             Date | null;
  hrSourceRef:            string | null;
  eligibilityException:   { reasonText: string; recordedBy: string; recordedAt: Date } | null;
  nominatedAt:            Date;
}

export interface EligibilityFact { factCode: string; met: boolean }

export interface EligibilityCheckInput {
  resultCode:   'eligible' | 'not-eligible';
  /** Each fact checked, and whether it was met. */
  facts:        EligibilityFact[];
  /** When the HR data the check relied on was current. */
  hrDataAsAt:   string;
  /** Where the HR data came from, e.g. an HR extract or record reference. */
  hrSourceRef?: string;
}

export interface StaffAssignmentDto {
  assignmentId:          string;
  enrolmentId:           string;
  supervisionCaseId:     string;
  personId:              string;
  assignmentTypeCode:    string;
  roleDetailCode:        string;
  orgOwner:              string | null;
  externalOrganisation:  string | null;
  contractualStatusCode: string | null;
  accessLevelCode:       string | null;
  validFrom:             Date;
  validTo:               Date | null;
}

export class SupervisionService {
  #holds: RegulatoryLineHolds | null = null;

  /** Holds a processing-paused person's CRIS line (ADR-040, BL-607); a released one is sent as stored. */
  useRestrictionHolds(holds: RegulatoryLineHolds): void {
    this.#holds = holds;
  }

  constructor(
    private readonly db: Db,
    private readonly businessCases: BusinessCaseService,
    private readonly exchanges: RegulatoryExchangeService,
    private readonly valueSets: ValueSetService,
    /** F-SIS-RP-01 carries the current supervisory team. */
    private readonly delivery?: DeliveryService,
  ) {}

  async openSupervisionCase(tenantId: string, input: OpenSupervisionCaseInput, actorId: string): Promise<string> {
    const businessCaseId = await this.businessCases.openCase(tenantId, {
      subjectType: 'enrolment',
      subjectId:   input.enrolmentId,
      processId:   'BP-03-007',
      statusCode:  'proposed',
      ownerId:     input.ownerId,
    }, actorId);

    const supervisionCaseId = randomUUID();
    await withTenantContext(this.db, tenantId, async (tx) => {
      await tx.insert(pgrSupervisionCases).values({
        id:                supervisionCaseId,
        tenantId:          tenantId as Uuid,
        businessCaseId:    businessCaseId as Uuid,
        enrolmentId:       input.enrolmentId as Uuid,
        degreeAim:         input.degreeAim ?? null,
        researchArea:      input.researchArea ?? null,
        schoolOwner:       input.schoolOwner ?? null,
        intendedStartDate: input.intendedStartDate ?? null,
        createdAt:         clockNow(),
      });
    });
    return supervisionCaseId;
  }

  /** Records a proposed nominee. Working data only — not a staff_assignment until approval. */
  async nominateSupervisor(
    tenantId: string,
    supervisionCaseId: string,
    input: NominateSupervisorInput,
    actorId: string,
  ): Promise<string> {
    const supervisionCase = await this.#getSupervisionCase(tenantId, supervisionCaseId);
    if (supervisionCase.statusCode !== 'proposed') {
      throw new ValidationError(`Cannot nominate supervisors for a case in status '${supervisionCase.statusCode}'`);
    }

    const nominationId = randomUUID();
    await withTenantContext(this.db, tenantId, async (tx) => {
      await tx.insert(pgrSupervisorNominations).values({
        id:                    nominationId,
        tenantId:              tenantId as Uuid,
        supervisionCaseId:     supervisionCaseId as Uuid,
        personId:              input.personId as Uuid,
        roleDetailCode:        input.roleDetailCode,
        orgOwner:              input.orgOwner ?? null,
        externalOrganisation:  input.externalOrganisation ?? null,
        contractualStatusCode: input.contractualStatusCode ?? null,
        accessLevelCode:       input.accessLevelCode ?? null,
        eligibilityCheckedAt:  null,
        nominatedBy:           actorId,
        nominatedAt:           clockNow(),
      });
    });
    return nominationId;
  }

  /**
   * Records the HR eligibility/capacity/conflict check as a recorded
   * exchange (BP-03-007 step 3) rather than a bespoke local audit row —
   * matches how every other external-system check is recorded in this
   * codebase (RegulatoryExchangeService.recordExchange). Stamps the
   * nomination with the result, the facts checked and how current the HR
   * data was (BL-259), so approval can require an eligible result.
   * A check may be recorded again while the case is undecided (for example
   * when HR data is refreshed); the latest replaces the earlier one and
   * clears any exception made against it.
   */
  async recordEligibilityCheck(
    tenantId: string,
    nominationId: string,
    input: EligibilityCheckInput,
    actorId: string,
  ): Promise<void> {
    const nomination = await this.#getNomination(tenantId, nominationId);
    const supervisionCase = await this.#getSupervisionCase(tenantId, nomination.supervisionCaseId);
    if (supervisionCase.statusCode !== 'proposed') {
      throw new ConflictError(`Cannot record an eligibility check for a case in status '${supervisionCase.statusCode}'`);
    }
    if (input.facts.length === 0) throw new ValidationError('Record at least one fact that was checked');
    const factSet = await this.valueSets.getValueSet('pgr-supervisor-eligibility-fact-code', tenantId, { include: 'active' });
    const known = new Set(factSet?.members.map((m) => m.code) ?? []);
    const unknown = input.facts.filter((f) => !known.has(f.factCode)).map((f) => f.factCode);
    if (unknown.length > 0) throw new ValidationError(`Unknown eligibility fact '${unknown.join("', '")}'`);
    if (new Set(input.facts.map((f) => f.factCode)).size !== input.facts.length) throw new ValidationError('Each fact may be recorded once');
    if (input.resultCode === 'eligible' && input.facts.some((f) => !f.met)) {
      throw new ValidationError('A nominee cannot be recorded as eligible when a fact checked was not met; record not-eligible and ask the PGR Director for an exception');
    }
    const hrDataAsAt = new Date(input.hrDataAsAt);
    const now = clockNow();
    if (Number.isNaN(hrDataAsAt.getTime())) throw new ValidationError('hrDataAsAt must be a date and time');
    if (hrDataAsAt > now) throw new ValidationError('The HR data cannot be current as at a time in the future');

    await this.exchanges.recordExchange(
      tenantId,
      'hr-staff-assignments.v1',
      {
        directionCode:    'inbound',
        exchangeTypeCode: 'pgr-supervisor-eligibility-check',
        idempotencyKey:   `pgr-supervisor-eligibility:${nominationId}:${now.toISOString()}`,
        payloadSummary:   {
          supervisionCaseId: nomination.supervisionCaseId, personId: nomination.personId,
          resultCode: input.resultCode, facts: input.facts, hrDataAsAt: hrDataAsAt.toISOString(), hrSourceRef: input.hrSourceRef ?? null,
        },
      },
      actorId,
    );

    await withTenantContext(this.db, tenantId, async (tx) => {
      await tx.update(pgrSupervisorNominations)
        .set({
          eligibilityCheckedAt: now, eligibilityCheckedBy: actorId,
          eligibilityResultCode: input.resultCode, eligibilityFacts: input.facts,
          hrDataAsAt, hrSourceRef: input.hrSourceRef ?? null,
          eligibilityExceptionReason: null, eligibilityExceptionBy: null, eligibilityExceptionAt: null,
        })
        .where(and(
          eq(pgrSupervisorNominations.id, nominationId as Uuid),
          eq(pgrSupervisorNominations.tenantId, tenantId as Uuid),
        ));
    });
  }

  /**
   * The PGR Director accepts a nominee whose check found them not eligible,
   * with a reason (BL-259). The checker cannot make the exception.
   */
  async recordEligibilityException(tenantId: string, nominationId: string, reasonText: string, actorId: string): Promise<void> {
    const row = await this.#getNomination(tenantId, nominationId);
    const supervisionCase = await this.#getSupervisionCase(tenantId, row.supervisionCaseId);
    if (supervisionCase.statusCode !== 'proposed') {
      throw new ConflictError(`Cannot record an exception for a case in status '${supervisionCase.statusCode}'`);
    }
    if (row.eligibilityResultCode !== 'not-eligible') {
      throw new ConflictError('An exception is recorded only for a nominee whose eligibility check found them not eligible');
    }
    if (row.eligibilityExceptionBy) throw new ConflictError('An exception has already been recorded for this nominee');
    if (row.eligibilityCheckedBy === actorId) {
      throw new ForbiddenError('You recorded this eligibility check, so someone else must make the exception');
    }
    if (reasonText.trim() === '') throw new ValidationError('Give the reason for the exception');
    await withTenantContext(this.db, tenantId, (tx) => tx.update(pgrSupervisorNominations)
      .set({ eligibilityExceptionReason: reasonText.trim(), eligibilityExceptionBy: actorId, eligibilityExceptionAt: clockNow() })
      .where(and(eq(pgrSupervisorNominations.tenantId, tenantId as Uuid), eq(pgrSupervisorNominations.id, nominationId as Uuid))));
  }

  /**
   * Records the PGR Director/Committee's decision. On approval, creates a
   * current staff_assignment for every nominee (BP-03-007 step 6) and
   * end-dates any previously current assignments for the enrolment — a
   * change of supervisor supersedes the prior team without deleting it.
   * On return/reject, no assignment is created or altered.
   */
  async recordDirectorDecision(
    tenantId: string,
    supervisionCaseId: string,
    input: DirectorDecisionInput,
    actorId: string,
  ): Promise<void> {
    const supervisionCase = await this.#getSupervisionCase(tenantId, supervisionCaseId);
    if (supervisionCase.statusCode !== 'proposed') {
      throw new ValidationError(`Supervision case '${supervisionCaseId}' has already been decided`);
    }

    const decisionCode = input.decisionTypeCode === 'approve' ? 'approved'
      : input.decisionTypeCode === 'return' ? 'returned'
      : 'rejected';

    if (input.decisionTypeCode === 'approve') {
      const nominations = await this.listNominations(tenantId, supervisionCaseId);
      if (nominations.length === 0) {
        throw new ValidationError(`Supervision case '${supervisionCaseId}' has no nominated supervisors to approve`);
      }
      if (nominations.some((n) => !n.eligibilityCheckedAt)) {
        throw new ValidationError('Every nominated supervisor must have a recorded eligibility check before approval');
      }
      // BL-259: a check without a result (recorded before results were kept) is recorded again.
      if (nominations.some((n) => n.eligibilityResultCode === null)) {
        throw new ConflictError('Every nominated supervisor needs an eligibility check with a recorded result before approval');
      }
      if (nominations.some((n) => n.eligibilityResultCode !== 'eligible' && !n.eligibilityException)) {
        throw new ConflictError('A nominee was found not eligible; record the PGR Director\'s exception or replace the nominee before approval');
      }
      // Separation of duties (BP-03-007 step 6, BL-466): whoever nominated a
      // supervisor or recorded their eligibility check cannot approve the team.
      const rows = await withTenantContext(this.db, tenantId, (tx) => tx.select({ nominatedBy: pgrSupervisorNominations.nominatedBy, checkedBy: pgrSupervisorNominations.eligibilityCheckedBy })
        .from(pgrSupervisorNominations).where(and(eq(pgrSupervisorNominations.tenantId, tenantId as Uuid), eq(pgrSupervisorNominations.supervisionCaseId, supervisionCaseId as Uuid))));
      if (rows.some((r) => r.nominatedBy === actorId || r.checkedBy === actorId)) {
        throw new ForbiddenError('You nominated a supervisor on this case or recorded an eligibility check, so someone else must approve it');
      }
    }

    await this.businessCases.recordDecision(supervisionCase.businessCaseId, tenantId, {
      decisionTypeCode: input.decisionTypeCode,
      authorityActorId: actorId,
      ...(input.reasonText ? { reasonText: input.reasonText } : {}),
      effectiveAt:      clockNow(),
    });
    await this.businessCases.advanceCaseStatus(supervisionCase.businessCaseId, tenantId, decisionCode, actorId);

    if (input.decisionTypeCode !== 'approve') return;

    const now = clockNow();
    const nominations = await this.listNominations(tenantId, supervisionCaseId);
    const previous = (await this.listCurrentAssignments(tenantId, supervisionCase.enrolmentId)).map((a) => a.personId);
    await withTenantContext(this.db, tenantId, async (tx) => {
      await endAssignments(tx, tenantId, supervisionCase.enrolmentId, now);

      for (const nomination of nominations) {
        await tx.insert(staffAssignments).values({
          versionId:             randomUUID(),
          id:                    randomUUID(),
          tenantId:              tenantId as Uuid,
          enrolmentId:           supervisionCase.enrolmentId as Uuid,
          supervisionCaseId:     supervisionCaseId as Uuid,
          personId:              nomination.personId as Uuid,
          assignmentTypeCode:    'supervisor',
          roleDetailCode:        nomination.roleDetailCode,
          orgOwner:              nomination.orgOwner,
          externalOrganisation:  nomination.externalOrganisation,
          contractualStatusCode: nomination.contractualStatusCode,
          accessLevelCode:       nomination.accessLevelCode,
          actorId,
          validFrom:             now,
          validTo:               null,
          recordedAt:            now,
          recordedUntil:         null,
        });
      }
    });
    if (this.delivery) {
      await requestResearchPortalSnapshot(this.delivery, this.db, tenantId, supervisionCase.enrolmentId,
        `supervision-approved:${supervisionCaseId}`);
      // Supervisors' portal access follows their current assignments (D-38, D-40).
      for (const personId of new Set([...previous, ...nominations.map((n) => n.personId)])) {
        await requestAccountAccess(this.delivery, this.db, tenantId, { personId, changeKey: `supervision-approved:${supervisionCaseId}:${personId}` });
      }
    }
  }

  /**
   * Publishes the current team to CRIS. Only meaningful once the case is
   * approved — an incomplete or unapproved team is never represented as
   * current downstream (BP-03-007 exception E3).
   */
  async publishToCris(tenantId: string, supervisionCaseId: string, actorId: string): Promise<void> {
    const supervisionCase = await this.#getSupervisionCase(tenantId, supervisionCaseId);
    if (supervisionCase.statusCode !== 'approved') {
      throw new ValidationError('Only an approved supervision case may be published to CRIS');
    }

    const current = await this.listCurrentAssignments(tenantId, supervisionCase.enrolmentId);
    // A restricted person's line is held, with the DPO's deadline, and sent as stored when released (ADR-040, BL-607).
    if (this.#holds) await this.#holds.recordOrHold(this.exchanges, {
      tenantId, contractId: 'cris-pgr-profile.v1', flowCode: PARTNER_FLOWS.cris, personId: await this.#holds.personOfEnrolment(tenantId, supervisionCase.enrolmentId), actorId,
      line: {
        directionCode:    'outbound',
        exchangeTypeCode: 'pgr-supervision-published',
        idempotencyKey:   `pgr-supervision-published:${supervisionCaseId}`,
        payloadSummary:   { enrolmentId: supervisionCase.enrolmentId, supervisors: current.map((a) => a.personId) },
      },
    });
    else await this.exchanges.recordExchange(
      tenantId,
      'cris-pgr-profile.v1',
      {
        directionCode:    'outbound',
        exchangeTypeCode: 'pgr-supervision-published',
        idempotencyKey:   `pgr-supervision-published:${supervisionCaseId}`,
        payloadSummary:   { enrolmentId: supervisionCase.enrolmentId, supervisors: current.map((a) => a.personId) },
      },
      actorId,
    );
  }

  /**
   * Closes (end-dates) all current supervision assignments for an
   * enrolment without creating replacements — used once PGR completion is
   * recorded (BP-06-006 step 6). History is preserved, never deleted.
   */
  async closeCurrentAssignments(tenantId: string, enrolmentId: string): Promise<void> {
    const now = clockNow();
    const closing = (await this.listCurrentAssignments(tenantId, enrolmentId)).map((a) => a.personId);
    await withTenantContext(this.db, tenantId, (tx) => endAssignments(tx, tenantId, enrolmentId, now));
    if (this.delivery) {
      await requestResearchPortalSnapshot(this.delivery, this.db, tenantId, enrolmentId,
        `supervision-closed:${enrolmentId}:${now.toISOString()}`);
      for (const personId of new Set(closing)) {
        await requestAccountAccess(this.delivery, this.db, tenantId, { personId, changeKey: `supervision-closed:${enrolmentId}:${personId}:${now.toISOString()}` });
      }
    }
  }

  async getSupervisionCase(tenantId: string, supervisionCaseId: string): Promise<SupervisionCaseDto> {
    return this.#getSupervisionCase(tenantId, supervisionCaseId);
  }

  async listNominations(tenantId: string, supervisionCaseId: string): Promise<SupervisorNominationDto[]> {
    const rows = await withTenantContext(this.db, tenantId, async (tx) =>
      tx.select().from(pgrSupervisorNominations).where(and(
        eq(pgrSupervisorNominations.tenantId, tenantId as Uuid),
        eq(pgrSupervisorNominations.supervisionCaseId, supervisionCaseId as Uuid),
      )),
    );
    return rows.map(nominationToDto);
  }

  /** The team in effect now, or at `asAt` as currently recorded (BL-465). */
  async listCurrentAssignments(tenantId: string, enrolmentId: string, asAt: Date = clockNow()): Promise<StaffAssignmentDto[]> {
    const rows = await withTenantContext(this.db, tenantId, async (tx) =>
      tx.select().from(staffAssignments).where(and(
        eq(staffAssignments.tenantId, tenantId as Uuid),
        eq(staffAssignments.enrolmentId, enrolmentId as Uuid),
        isNull(staffAssignments.recordedUntil),
        lte(staffAssignments.validFrom, asAt),
        or(isNull(staffAssignments.validTo), gt(staffAssignments.validTo, asAt)),
      )),
    );
    return rows.map(assignmentToDto);
  }

  /** Every assignment the candidate has had, current and ended, in start order (BL-465). */
  async listAssignmentHistory(tenantId: string, enrolmentId: string): Promise<StaffAssignmentDto[]> {
    const rows = await withTenantContext(this.db, tenantId, async (tx) =>
      tx.select().from(staffAssignments).where(and(
        eq(staffAssignments.tenantId, tenantId as Uuid),
        eq(staffAssignments.enrolmentId, enrolmentId as Uuid),
        isNull(staffAssignments.recordedUntil),
      )).orderBy(staffAssignments.validFrom),
    );
    return rows.map(assignmentToDto);
  }

  async #getSupervisionCase(tenantId: string, supervisionCaseId: string): Promise<SupervisionCaseDto> {
    const rows = await withTenantContext(this.db, tenantId, async (tx) =>
      tx.select().from(pgrSupervisionCases).where(and(
        eq(pgrSupervisionCases.id, supervisionCaseId as Uuid),
        eq(pgrSupervisionCases.tenantId, tenantId as Uuid),
      )).limit(1),
    );
    const row = rows[0];
    if (!row) throw new NotFoundError('PgrSupervisionCase', supervisionCaseId);

    const businessCase = await this.businessCases.getCurrentCase(row.businessCaseId, tenantId);
    if (!businessCase) throw new NotFoundError('BusinessCase', row.businessCaseId);

    return {
      supervisionCaseId: row.id,
      businessCaseId:    row.businessCaseId,
      enrolmentId:       row.enrolmentId,
      statusCode:        businessCase.statusCode,
      ownerId:           businessCase.ownerId,
      degreeAim:         row.degreeAim,
      researchArea:      row.researchArea,
      schoolOwner:       row.schoolOwner,
      intendedStartDate: row.intendedStartDate,
      createdAt:         row.createdAt,
    };
  }

  async #getNomination(tenantId: string, nominationId: string): Promise<PgrSupervisorNominationRow> {
    const rows = await withTenantContext(this.db, tenantId, async (tx) =>
      tx.select().from(pgrSupervisorNominations).where(and(
        eq(pgrSupervisorNominations.id, nominationId as Uuid),
        eq(pgrSupervisorNominations.tenantId, tenantId as Uuid),
      )).limit(1),
    );
    const row = rows[0];
    if (!row) throw new NotFoundError('PgrSupervisorNomination', nominationId);
    return row;
  }
}

type PgrSupervisorNominationRow = typeof pgrSupervisorNominations.$inferSelect;

/**
 * Ends every assignment of the enrolment that is in effect at `at`, or due to
 * start later, in valid time: the version is closed in transaction time and
 * re-recorded with validTo = at, so the former team still reads as having
 * supervised until then. An assignment that had not started is withdrawn
 * (closed only), since it never took effect (ADR-013, BL-465).
 */
async function endAssignments(tx: TenantScopedDb, tenantId: string, enrolmentId: string, at: Date): Promise<void> {
  const open = await tx.select().from(staffAssignments).where(and(
    eq(staffAssignments.tenantId, tenantId as Uuid),
    eq(staffAssignments.enrolmentId, enrolmentId as Uuid),
    isNull(staffAssignments.recordedUntil),
    or(isNull(staffAssignments.validTo), gt(staffAssignments.validTo, at)),
  ));
  for (const row of open) {
    // Transaction time must move forward even within the same millisecond.
    const recordedAt = row.recordedAt >= at ? new Date(row.recordedAt.getTime() + 1) : at;
    await tx.update(staffAssignments).set({ recordedUntil: recordedAt }).where(eq(staffAssignments.versionId, row.versionId));
    if (row.validFrom < at) {
      await tx.insert(staffAssignments).values({ ...row, versionId: randomUUID(), validTo: at, recordedAt, recordedUntil: null });
    }
  }
}

function nominationToDto(row: PgrSupervisorNominationRow): SupervisorNominationDto {
  return {
    nominationId:          row.id,
    supervisionCaseId:     row.supervisionCaseId,
    personId:              row.personId,
    roleDetailCode:        row.roleDetailCode,
    orgOwner:              row.orgOwner,
    externalOrganisation:  row.externalOrganisation,
    contractualStatusCode: row.contractualStatusCode,
    accessLevelCode:       row.accessLevelCode,
    eligibilityCheckedAt:  row.eligibilityCheckedAt,
    eligibilityResultCode: row.eligibilityResultCode,
    eligibilityFacts:      row.eligibilityFacts ?? null,
    hrDataAsAt:            row.hrDataAsAt,
    hrSourceRef:           row.hrSourceRef,
    eligibilityException:  row.eligibilityExceptionBy && row.eligibilityExceptionAt && row.eligibilityExceptionReason
      ? { reasonText: row.eligibilityExceptionReason, recordedBy: row.eligibilityExceptionBy, recordedAt: row.eligibilityExceptionAt }
      : null,
    nominatedAt:           row.nominatedAt,
  };
}

function assignmentToDto(row: typeof staffAssignments.$inferSelect): StaffAssignmentDto {
  return {
    assignmentId:          row.id,
    enrolmentId:           row.enrolmentId,
    supervisionCaseId:     row.supervisionCaseId,
    personId:              row.personId,
    assignmentTypeCode:    row.assignmentTypeCode,
    roleDetailCode:        row.roleDetailCode,
    orgOwner:              row.orgOwner,
    externalOrganisation:  row.externalOrganisation,
    contractualStatusCode: row.contractualStatusCode,
    accessLevelCode:       row.accessLevelCode,
    validFrom:             row.validFrom,
    validTo:               row.validTo,
  };
}
