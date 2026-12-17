import { and, asc, desc, eq, gte, inArray, isNull, lte } from 'drizzle-orm';
import {
  examBoards,
  externalExaminerAppointmentBoards,
  externalExaminerAppointments,
  externalExaminerQueries,
  externalExaminerSignoffs,
  persons,
  withTenantContext,
  type Db,
} from '@revelation-srs/db';
import { ConflictError, NotFoundError, ValidationError } from '@revelation-srs/domain';

import { clockNow } from '../clock.js';
import { readTenantSettings } from '../settings/tenant-settings.js';

type Uuid = `${string}-${string}-${string}-${string}-${string}`;

export const SIGNOFF_STATUSES = ['signed-off', 'qualified', 'withheld'] as const;
export type SignoffStatus = typeof SIGNOFF_STATUSES[number];

export interface AppointInput {
  examinerPersonId: string;
  homeInstitution:  string;
  termStart:        string;
  termEnd:          string;
  examBoardIds:     string[];
  conflictsDeclared?: string;
}

export interface AppointmentDto {
  appointmentId:     string;
  examinerPersonId:  string;
  homeInstitution:   string;
  termStart:         string;
  termEnd:           string;
  conflictsDeclared: string | null;
  examBoardIds:      string[];
  appointedBy:       string;
  appointedAt:       Date;
  endedAt:           Date | null;
  endReason:         string | null;
}

export interface SignoffInput {
  statusCode:  SignoffStatus;
  reason?:     string;
  commentary?: string;
}

/** Who records a sign-off: the appointed examiner, or staff for them with a reason (D-40). */
export type SignoffBy =
  | { kind: 'examiner'; personId: string; actorId: string }
  | { kind: 'on-behalf'; examinerPersonId: string; onBehalfReason: string; actorId: string };

export interface QueryDto {
  queryId:      string;
  examBoardId:  string;
  appointmentId: string;
  queryText:    string;
  raisedBy:     string;
  raisedAt:     Date;
  responseText: string | null;
  respondedBy:  string | null;
  respondedAt:  Date | null;
}

const today = () => clockNow().toISOString().slice(0, 10);

/**
 * BL-266, BL-267, BL-556: external examiners act under an appointment that
 * names the boards it covers and its term. The appointment is the only thing
 * that lets an examiner read a board, sign it off or raise a query on it, and
 * an examiner reads the external view of the pack (SME-47).
 */
export class ExternalExaminerService {
  constructor(private readonly db: Db) {}

  async appoint(tenantId: string, input: AppointInput, actorId: string): Promise<string> {
    const boardIds = [...new Set(input.examBoardIds)];
    if (boardIds.length === 0) throw new ValidationError('An appointment names the boards it covers', [{ field: 'examBoardIds', message: 'Name at least one board' }]);
    if (input.termEnd < input.termStart) throw new ValidationError('The term ends before it starts', [{ field: 'termEnd', message: 'Must be on or after termStart' }]);
    if (!input.homeInstitution.trim()) throw new ValidationError('Record the examiner\'s home institution', [{ field: 'homeInstitution', message: 'Required' }]);
    return withTenantContext(this.db, tenantId, async (tx) => {
      const [person] = await tx.select({ id: persons.id }).from(persons)
        .where(and(eq(persons.tenantId, tenantId as Uuid), eq(persons.id, input.examinerPersonId as Uuid))).limit(1);
      if (!person) throw new NotFoundError('Person', input.examinerPersonId);
      const boards = await tx.select({ id: examBoards.id }).from(examBoards)
        .where(and(eq(examBoards.tenantId, tenantId as Uuid), inArray(examBoards.id, boardIds as Uuid[])));
      const missing = boardIds.filter((id) => !boards.some((b) => b.id === id));
      if (missing.length > 0) throw new NotFoundError('ExamBoard', missing.join(', '));
      const [row] = await tx.insert(externalExaminerAppointments).values({
        tenantId: tenantId as Uuid,
        examinerPersonId: input.examinerPersonId as Uuid,
        homeInstitution: input.homeInstitution.trim(),
        termStart: input.termStart,
        termEnd: input.termEnd,
        conflictsDeclared: input.conflictsDeclared?.trim() || null,
        appointedBy: actorId,
      }).returning({ id: externalExaminerAppointments.id });
      await tx.insert(externalExaminerAppointmentBoards).values(boardIds.map((examBoardId) => ({
        appointmentId: row!.id, tenantId: tenantId as Uuid, examBoardId: examBoardId as Uuid,
      })));
      return row!.id;
    });
  }

  /** An appointment ends early (resignation, conflict, removal); it is never deleted. */
  async end(tenantId: string, appointmentId: string, reason: string, actorId: string): Promise<void> {
    if (!reason.trim()) throw new ValidationError('Say why the appointment ends', [{ field: 'reason', message: 'Required' }]);
    await withTenantContext(this.db, tenantId, async (tx) => {
      const ended = await tx.update(externalExaminerAppointments)
        .set({ endedAt: clockNow(), endedBy: actorId, endReason: reason.trim() })
        .where(and(eq(externalExaminerAppointments.tenantId, tenantId as Uuid), eq(externalExaminerAppointments.id, appointmentId as Uuid), isNull(externalExaminerAppointments.endedAt)))
        .returning({ id: externalExaminerAppointments.id });
      if (ended.length === 0) throw new NotFoundError('ExternalExaminerAppointment', appointmentId);
    });
  }

  async list(tenantId: string, filter: { examBoardId?: string; examinerPersonId?: string } = {}): Promise<AppointmentDto[]> {
    return withTenantContext(this.db, tenantId, async (tx) => {
      let ids: string[] | null = null;
      if (filter.examBoardId) {
        ids = (await tx.select({ id: externalExaminerAppointmentBoards.appointmentId }).from(externalExaminerAppointmentBoards)
          .where(and(eq(externalExaminerAppointmentBoards.tenantId, tenantId as Uuid), eq(externalExaminerAppointmentBoards.examBoardId, filter.examBoardId as Uuid)))).map((r) => r.id);
        if (ids.length === 0) return [];
      }
      const rows = await tx.select().from(externalExaminerAppointments).where(and(
        eq(externalExaminerAppointments.tenantId, tenantId as Uuid),
        ...(ids ? [inArray(externalExaminerAppointments.id, ids as Uuid[])] : []),
        ...(filter.examinerPersonId ? [eq(externalExaminerAppointments.examinerPersonId, filter.examinerPersonId as Uuid)] : []),
      )).orderBy(desc(externalExaminerAppointments.appointedAt));
      if (rows.length === 0) return [];
      const boards = await tx.select().from(externalExaminerAppointmentBoards).where(and(
        eq(externalExaminerAppointmentBoards.tenantId, tenantId as Uuid),
        inArray(externalExaminerAppointmentBoards.appointmentId, rows.map((r) => r.id)),
      ));
      return rows.map((r) => ({
        appointmentId: r.id, examinerPersonId: r.examinerPersonId, homeInstitution: r.homeInstitution,
        termStart: r.termStart, termEnd: r.termEnd, conflictsDeclared: r.conflictsDeclared,
        examBoardIds: boards.filter((b) => b.appointmentId === r.id).map((b) => b.examBoardId),
        appointedBy: r.appointedBy, appointedAt: r.appointedAt, endedAt: r.endedAt, endReason: r.endReason,
      }));
    });
  }

  /** The boards an examiner may read today: those of appointments in term and not ended. */
  async appointedBoardIds(tenantId: string, personId: string | undefined): Promise<string[]> {
    if (!personId) return [];
    const day = today();
    const rows = await withTenantContext(this.db, tenantId, (tx) => tx
      .select({ examBoardId: externalExaminerAppointmentBoards.examBoardId })
      .from(externalExaminerAppointmentBoards)
      .innerJoin(externalExaminerAppointments, eq(externalExaminerAppointmentBoards.appointmentId, externalExaminerAppointments.id))
      .where(and(
        eq(externalExaminerAppointments.tenantId, tenantId as Uuid),
        eq(externalExaminerAppointments.examinerPersonId, personId as Uuid),
        isNull(externalExaminerAppointments.endedAt),
        lte(externalExaminerAppointments.termStart, day),
        gte(externalExaminerAppointments.termEnd, day),
      )));
    return [...new Set(rows.map((r) => r.examBoardId))];
  }

  /**
   * The appointment under which this person acts on this board today. A
   * board outside it is reported as not found, so an examiner cannot learn
   * which boards exist.
   */
  async appointmentFor(tenantId: string, personId: string | undefined, examBoardId: string): Promise<string> {
    if (!personId) throw new NotFoundError('ExamBoard', examBoardId);
    const day = today();
    const [row] = await withTenantContext(this.db, tenantId, (tx) => tx
      .select({ id: externalExaminerAppointments.id })
      .from(externalExaminerAppointmentBoards)
      .innerJoin(externalExaminerAppointments, eq(externalExaminerAppointmentBoards.appointmentId, externalExaminerAppointments.id))
      .where(and(
        eq(externalExaminerAppointments.tenantId, tenantId as Uuid),
        eq(externalExaminerAppointments.examinerPersonId, personId as Uuid),
        eq(externalExaminerAppointmentBoards.examBoardId, examBoardId as Uuid),
        isNull(externalExaminerAppointments.endedAt),
        lte(externalExaminerAppointments.termStart, day),
        gte(externalExaminerAppointments.termEnd, day),
      ))
      .orderBy(desc(externalExaminerAppointments.appointedAt))
      .limit(1));
    if (!row) throw new NotFoundError('ExamBoard', examBoardId);
    return row.id;
  }

  async recordSignoff(tenantId: string, examBoardId: string, input: SignoffInput, by: SignoffBy): Promise<string> {
    if (!(SIGNOFF_STATUSES as readonly string[]).includes(input.statusCode)) {
      throw new ValidationError(`Unknown sign-off status '${input.statusCode}'`, [{ field: 'statusCode', message: `One of ${SIGNOFF_STATUSES.join(', ')}` }]);
    }
    if (input.statusCode !== 'signed-off' && !input.reason?.trim()) {
      throw new ValidationError('A qualified or withheld sign-off says why', [{ field: 'reason', message: 'Required unless the sign-off is unqualified' }]);
    }
    if (by.kind === 'on-behalf' && !by.onBehalfReason.trim()) {
      throw new ValidationError('Say why you are recording the examiner\'s sign-off for them', [{ field: 'onBehalfReason', message: 'Required' }]);
    }
    const examinerPersonId = by.kind === 'examiner' ? by.personId : by.examinerPersonId;
    let appointmentId: string;
    try {
      appointmentId = await this.appointmentFor(tenantId, examinerPersonId, examBoardId);
    } catch (err) {
      if (by.kind === 'on-behalf' && err instanceof NotFoundError) {
        throw new ValidationError('That person holds no current appointment as external examiner for this board', [{ field: 'examinerPersonId', message: 'Not appointed to this board' }]);
      }
      throw err;
    }
    return withTenantContext(this.db, tenantId, async (tx) => {
      const [board] = await tx.select({ ratifiedAt: examBoards.ratifiedAt }).from(examBoards)
        .where(and(eq(examBoards.tenantId, tenantId as Uuid), eq(examBoards.id, examBoardId as Uuid))).limit(1);
      if (!board) throw new NotFoundError('ExamBoard', examBoardId);
      if (board.ratifiedAt) throw new ConflictError('The board is already ratified');
      const [row] = await tx.insert(externalExaminerSignoffs).values({
        tenantId: tenantId as Uuid,
        examBoardId: examBoardId as Uuid,
        actorId: by.actorId,
        commentary: input.commentary?.trim() || null,
        statusCode: input.statusCode,
        reason: input.reason?.trim() || null,
        appointmentId: appointmentId as Uuid,
        examinerPersonId: examinerPersonId as Uuid,
        onBehalfReason: by.kind === 'on-behalf' ? by.onBehalfReason.trim() : null,
      }).returning({ id: externalExaminerSignoffs.id });
      return row!.id;
    });
  }

  async listSignoffs(tenantId: string, examBoardId: string) {
    return withTenantContext(this.db, tenantId, (tx) => tx.select().from(externalExaminerSignoffs)
      .where(and(eq(externalExaminerSignoffs.tenantId, tenantId as Uuid), eq(externalExaminerSignoffs.examBoardId, examBoardId as Uuid)))
      .orderBy(asc(externalExaminerSignoffs.signedOffAt)));
  }

  async raiseQuery(tenantId: string, examBoardId: string, personId: string | undefined, queryText: string, actorId: string): Promise<string> {
    if (!queryText.trim()) throw new ValidationError('A query needs its text', [{ field: 'queryText', message: 'Required' }]);
    const appointmentId = await this.appointmentFor(tenantId, personId, examBoardId);
    return withTenantContext(this.db, tenantId, async (tx) => {
      const [row] = await tx.insert(externalExaminerQueries).values({
        tenantId: tenantId as Uuid, examBoardId: examBoardId as Uuid, appointmentId: appointmentId as Uuid,
        queryText: queryText.trim(), raisedBy: actorId,
      }).returning({ id: externalExaminerQueries.id });
      return row!.id;
    });
  }

  async respond(tenantId: string, examBoardId: string, queryId: string, responseText: string, actorId: string): Promise<void> {
    if (!responseText.trim()) throw new ValidationError('A response needs its text', [{ field: 'responseText', message: 'Required' }]);
    await withTenantContext(this.db, tenantId, async (tx) => {
      const [q] = await tx.select().from(externalExaminerQueries).where(and(
        eq(externalExaminerQueries.tenantId, tenantId as Uuid), eq(externalExaminerQueries.id, queryId as Uuid), eq(externalExaminerQueries.examBoardId, examBoardId as Uuid),
      )).limit(1);
      if (!q) throw new NotFoundError('ExternalExaminerQuery', queryId);
      if (q.respondedAt) throw new ConflictError('The query has already been answered');
      await tx.update(externalExaminerQueries)
        .set({ responseText: responseText.trim(), respondedBy: actorId, respondedAt: clockNow() })
        .where(eq(externalExaminerQueries.id, queryId as Uuid));
    });
  }

  /** The board's query log; an examiner sees the queries raised under their own appointment. */
  async listQueries(tenantId: string, examBoardId: string, appointmentId?: string): Promise<QueryDto[]> {
    const rows = await withTenantContext(this.db, tenantId, (tx) => tx.select().from(externalExaminerQueries).where(and(
      eq(externalExaminerQueries.tenantId, tenantId as Uuid),
      eq(externalExaminerQueries.examBoardId, examBoardId as Uuid),
      ...(appointmentId ? [eq(externalExaminerQueries.appointmentId, appointmentId as Uuid)] : []),
    )).orderBy(asc(externalExaminerQueries.raisedAt)));
    return rows.map((r) => ({
      queryId: r.id, examBoardId: r.examBoardId, appointmentId: r.appointmentId, queryText: r.queryText,
      raisedBy: r.raisedBy, raisedAt: r.raisedAt, responseText: r.responseText, respondedBy: r.respondedBy, respondedAt: r.respondedAt,
    }));
  }

  async showNames(tenantId: string): Promise<boolean> {
    return (await readTenantSettings(this.db, tenantId)).value<boolean>('examBoard.externalView.showNames') === true;
  }
}

/** EC outcomes that mean approved EC applies (SME-47: approved EC only). */
const NOT_APPROVED_EC = new Set(['pending', 'no-action']);

/**
 * BL-556 (SME-47): what an external examiner sees of a candidate's pack
 * profile. Student number (names only with examBoard.externalView.showNames);
 * marks, results and the recommendation; approved EC as outcome code and the
 * module it affects; misconduct only as a finding, by penalty code and the
 * record each effect applies to. Never narrative, evidence, allegation, case
 * reference, decider, an open or not-upheld case, the person id, or the
 * student's adjustments (not in SME-47's list, and disability-related).
 */
export function externalProfileView(profileData: Record<string, unknown>, showNames: boolean): Record<string, unknown> {
  const candidate = (profileData['candidate'] ?? {}) as Record<string, unknown>;
  const ecs = Array.isArray(profileData['exceptionalCircumstances']) ? profileData['exceptionalCircumstances'] as Array<Record<string, unknown>> : [];
  const misconduct = Array.isArray(profileData['misconduct']) ? profileData['misconduct'] as Array<Record<string, unknown>> : [];
  return {
    board: profileData['board'],
    candidate: {
      enrolmentId: candidate['enrolmentId'],
      studentNumber: candidate['studentNumber'],
      ...(showNames ? { legalFirstName: candidate['legalFirstName'], legalFamilyName: candidate['legalFamilyName'] } : {}),
    },
    ...(profileData['held'] ? { held: profileData['held'] } : {}),
    moduleRegistrations: profileData['moduleRegistrations'],
    exceptionalCircumstances: ecs
      .filter((ec) => typeof ec['outcomeCode'] === 'string' && !NOT_APPROVED_EC.has(ec['outcomeCode']))
      .map((ec) => ({ outcomeCode: ec['outcomeCode'], moduleOfferingId: ec['moduleOfferingId'] ?? null })),
    misconductFindings: misconduct
      // A finding: the case is closed with a penalty. Open, withdrawn and not-upheld cases are never shown.
      .filter((m) => m['caseStatusCode'] === 'closed' && typeof m['penaltyCode'] === 'string' && m['penaltyCode'] !== '')
      .map((m) => ({
        penaltyCode: m['penaltyCode'],
        effects: (Array.isArray(m['penaltyEffects']) ? m['penaltyEffects'] as Array<Record<string, unknown>> : [])
          .map((e) => ({ targetEntityType: e['targetEntityType'], targetEntityId: e['targetEntityId'] })),
      })),
    preBoardRecommendation: profileData['preBoardRecommendation'],
  };
}
