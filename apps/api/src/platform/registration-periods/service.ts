import { randomUUID } from 'node:crypto';

import {
  enrolmentDownstreamTriggers,
  enrolments,
  feeLiabilities,
  progressionDecisions,
  reenrolmentConfirmations,
  reenrolmentPeriods,
  type Db,
  type ReenrolmentConfirmation,
  type ReenrolmentPeriod,
  withTenantContext,
  enrolmentCurrent,
} from '@revelation-srs/db';
import { ConflictError, EVENT_TYPES, NotFoundError, ValidationError, type StudentReEnrolledV1Payload } from '@revelation-srs/domain';
import { and, desc, eq, inArray, isNull, lt, or, sql } from 'drizzle-orm';

import { academicYearStart } from '../calendar/academic-year.js';
import { addWorkingDaysFor } from '../calendar/working-days.js';
import { clockNow } from '../clock.js';
import type { CaseDeadlineService } from '../cases/case-deadline-service.js';
import { type EnrolmentSubject, subjectsForEnrolments } from '../enrolment/subjects.js';
import type { EventOutbox } from '../integration-bus/event-outbox.js';
import type { ValueSetService } from '../value-sets/service.js';
import { readTenantSettings } from '../settings/tenant-settings.js';

type Uuid = `${string}-${string}-${string}-${string}-${string}`;

/**
 * Something that stops a student registering, from a connected system such
 * as finance (D-8). The SRS holds no debt facts itself, so by default nothing
 * blocks; an institution can plug in a provider under its own policy.
 */
export interface RegistrationBlocker { code: string; message: string }
export interface RegistrationBlockerProvider {
  blockersFor(tenantId: string, enrolmentId: string, academicYear: string, periodTypeCode?: 'annual' | 'initial'): Promise<RegistrationBlocker[]>;
}
/** Told when registrations lapse at close, and when a lapsed one is confirmed late (BP-02-011; D-9). */
export interface RegistrationLapseHandler {
  lapsed(tenantId: string, period: ReenrolmentPeriod, confirmations: ReenrolmentConfirmation[], actorId: string): Promise<unknown>;
  confirmedLate(tenantId: string, confirmationId: string, actorId: string): Promise<void>;
}

export const noRegistrationBlockers: RegistrationBlockerProvider = { blockersFor: () => Promise.resolve([]) };

/** Several providers' blockers together (right to study, financial registration: D-17, D-18). */
export function composeBlockers(...providers: RegistrationBlockerProvider[]): RegistrationBlockerProvider {
  return {
    blockersFor: async (tenantId, enrolmentId, academicYear, periodTypeCode) =>
      (await Promise.all(providers.map((p) => p.blockersFor(tenantId, enrolmentId, academicYear, periodTypeCode)))).flat(),
  };
}

export interface OpenPeriodInput {
  academicYear: string;
  programmeId?: string;
  opensAt: string;
  closesAt: string;
  reminderAt?: string;
  periodTypeCode?: 'annual' | 'initial';
}

export interface PeriodDto extends ReenrolmentPeriod {
  counts: { pending: number; confirmed: number; lapsed: number };
  /** Still open after closesAt: lapses, non-registration cases and UKVI alerts wait for the close (BL-463). */
  overdue: boolean;
  /** UKVI must be told of a sponsored student who did not enrol within 10 working days of the period ending (Sponsorship duties 7.5 c). */
  ukviReportDueBy: Date;
}

/** The actor recorded when the system closes a period after closesAt (BL-463). */
export const AUTO_CLOSE_ACTOR = 'system:registration-period-close';
export interface ConfirmationDto extends ReenrolmentConfirmation { subject: EnrolmentSubject | undefined }
export interface MyRegistrationDto {
  confirmation: ReenrolmentConfirmation;
  period: ReenrolmentPeriod;
  enrolment: { enrolmentId: string; programmeId: string | null; programmeCode: string | null; programmeName: string | null; modeOfStudyCode: string; statusCode: string };
  /** Why the student cannot confirm now; empty when they can. */
  blockers: RegistrationBlocker[];
  termsVersion: string | null;
}

/**
 * Annual re-registration and the initial registration of new entrants
 * (BP-02-010; D-8, D-10). Opening a period gives each eligible enrolment a
 * pending confirmation; the student (or the registry on their behalf)
 * confirms it, accepting the current terms; closing the period lapses the
 * rest. Confirming never changes an annual enrolment's status: the
 * confirmation is the record that the student is registered for the year.
 */
export class RegistrationPeriodService {
  constructor(
    private readonly db: Db,
    private readonly valueSets: ValueSetService,
    /** Domain events commit with the change (ADR-038). */
    private readonly events: EventOutbox,
    private readonly blockers: RegistrationBlockerProvider = noRegistrationBlockers,
  ) {}

  #deadlines: CaseDeadlineService | null = null;

  /** The period's reminder and close, swept for the registry (ADR-039, BL-583). */
  useCaseDeadlines(deadlines: CaseDeadlineService): void {
    this.#deadlines = deadlines;
  }

  #lapseHandler: RegistrationLapseHandler | null = null;
  #activate: ((tenantId: string, enrolmentId: string, actorId: string) => Promise<void>) | null = null;

  /** What an initial registration does to a pre-registration enrolment: moves it to enrolled (D-10). */
  onInitialRegistration(activate: (tenantId: string, enrolmentId: string, actorId: string) => Promise<void>): void {
    this.#activate = activate;
  }

  /** Registers what follows a lapse (the failure-to-register cases). */
  onLapse(handler: RegistrationLapseHandler): void {
    this.#lapseHandler = handler;
  }

  async openPeriod(tenantId: string, input: OpenPeriodInput, actorId: string): Promise<PeriodDto> {
    if (!/^\d{4}-\d{2}$/.test(input.academicYear)) throw new ValidationError('The academic year looks like 2027-28');
    if (new Date(input.closesAt) <= new Date(input.opensAt)) throw new ValidationError('A period must close after it opens');
    if (!(await this.termsVersion(tenantId))) {
      throw new ValidationError('Set the registration terms version (tenant configuration registrationTermsVersion) before opening a period');
    }
    const [period] = await withTenantContext(this.db, tenantId, async (tx) => {
      const rows = await tx.insert(reenrolmentPeriods).values({
        tenantId: tenantId as Uuid, academicYear: input.academicYear, programmeId: (input.programmeId ?? null) as Uuid | null,
        opensAt: new Date(input.opensAt), closesAt: new Date(input.closesAt), reminderAt: input.reminderAt ? new Date(input.reminderAt) : null,
        periodTypeCode: input.periodTypeCode ?? 'annual', openedBy: actorId,
      }).returning();
      // The reminder and the close are the registry's deadlines, swept (ADR-039, BL-583; BP-02-010 N1, N2).
      const id = rows[0]!.id;
      const deadline = (deadlineTypeCode: string, dueAt: Date) => this.#deadlines?.set(tx, {
        tenantId, subjectType: 'reenrolment_period', subjectId: id, processId: 'BP-02-010', deadlineTypeCode, dueAt, ownerRoleCode: 'registry-administrator', actorId,
      });
      if (input.reminderAt) await deadline('re-registration-reminder', new Date(input.reminderAt));
      await deadline('re-registration-close', new Date(input.closesAt));
      return rows;
    });
    await this.refreshPeriod(tenantId, period!.id);
    return this.getPeriod(tenantId, period!.id);
  }

  /**
   * Gives every eligible enrolment without one a pending confirmation. Safe to
   * repeat: it adds students who became eligible since the period opened.
   * Annual: enrolled students who entered before the year and have not passed
   * their expected end. Initial: new entrants in pre-registration for the year.
   */
  async refreshPeriod(tenantId: string, periodId: string): Promise<number> {
    const period = await this.#period(tenantId, periodId);
    if (period.closedAt) throw new ConflictError('This period is closed');
    const yearStart = `${period.academicYear.slice(0, 4)}-08-01`;
    return withTenantContext(this.db, tenantId, async (tx) => {
      const eligible = await tx.select({ id: enrolments.id }).from(enrolments).where(and(
        eq(enrolments.tenantId, tenantId as Uuid), enrolmentCurrent(),
        ...(period.programmeId ? [eq(enrolments.programmeId, period.programmeId)] : []),
        ...(period.periodTypeCode === 'initial'
          ? [eq(enrolments.statusCode, 'pre-registration'), eq(enrolments.academicYearOfEntry, period.academicYear)]
          : [eq(enrolments.statusCode, 'enrolled'), lt(enrolments.academicYearOfEntry, period.academicYear),
            or(isNull(enrolments.expectedEndDate), sql`${enrolments.expectedEndDate} >= ${yearStart}`)]),
      ));
      if (eligible.length === 0) return 0;
      const existing = await tx.select({ enrolmentId: reenrolmentConfirmations.enrolmentId }).from(reenrolmentConfirmations).where(and(
        eq(reenrolmentConfirmations.tenantId, tenantId as Uuid), eq(reenrolmentConfirmations.reenrolmentPeriodId, period.id),
        isNull(reenrolmentConfirmations.recordedUntil),
      ));
      const have = new Set(existing.map((e) => e.enrolmentId));
      const now = clockNow();
      const rows = eligible.filter((e) => !have.has(e.id)).map((e) => ({
        versionId: randomUUID(), id: randomUUID(), tenantId: tenantId as Uuid, enrolmentId: e.id,
        reenrolmentPeriodId: period.id, statusCode: 'pending', validFrom: now, recordedAt: now,
      }));
      if (rows.length > 0) await tx.insert(reenrolmentConfirmations).values(rows);
      return rows.length;
    });
  }

  /**
   * BL-219 (BP-02 pre-review F8): a student returning from interruption is
   * registered for the year they return in. Interrupted students are left out
   * when a period opens, so if the year's annual period already exists (open
   * or closed) the returner gets a pending confirmation in it; confirming it
   * creates the year's fee liability as for anyone else. In a closed period
   * only the registry can confirm it (assisted). With no period yet, opening
   * one includes them, as they are enrolled again. Returns the confirmation
   * created, or null when there was nothing to do.
   */
  async registerReturn(tenantId: string, enrolmentId: string, effectiveDate: string): Promise<ReenrolmentConfirmation | null> {
    const year = Number(effectiveDate.slice(0, 4));
    const startYear = Number(effectiveDate.slice(5, 7)) >= 8 ? year : year - 1;
    const academicYear = `${startYear}-${String((startYear + 1) % 100).padStart(2, '0')}`;
    return withTenantContext(this.db, tenantId, async (tx) => {
      const [enrolment] = await tx.select().from(enrolments)
        .where(and(eq(enrolments.tenantId, tenantId as Uuid), eq(enrolments.id, enrolmentId as Uuid), enrolmentCurrent())).limit(1);
      if (!enrolment || enrolment.academicYearOfEntry >= academicYear) return null;
      const periods = await tx.select().from(reenrolmentPeriods).where(and(
        eq(reenrolmentPeriods.tenantId, tenantId as Uuid), eq(reenrolmentPeriods.academicYear, academicYear),
        eq(reenrolmentPeriods.periodTypeCode, 'annual'),
        or(isNull(reenrolmentPeriods.programmeId), enrolment.programmeId ? eq(reenrolmentPeriods.programmeId, enrolment.programmeId) : sql`false`),
      ));
      // The programme's own period if there is one, else the institution-wide one.
      const period = periods.find((p) => p.programmeId !== null) ?? periods[0];
      if (!period) return null;
      const [existing] = await tx.select({ id: reenrolmentConfirmations.id }).from(reenrolmentConfirmations).where(and(
        eq(reenrolmentConfirmations.tenantId, tenantId as Uuid), eq(reenrolmentConfirmations.enrolmentId, enrolment.id),
        eq(reenrolmentConfirmations.reenrolmentPeriodId, period.id), isNull(reenrolmentConfirmations.recordedUntil),
      )).limit(1);
      if (existing) return null;
      const now = clockNow();
      const [row] = await tx.insert(reenrolmentConfirmations).values({
        versionId: randomUUID(), id: randomUUID(), tenantId: tenantId as Uuid, enrolmentId: enrolment.id,
        reenrolmentPeriodId: period.id, statusCode: 'pending', validFrom: now, recordedAt: now,
      }).returning();
      return row!;
    });
  }

  async listPeriods(tenantId: string): Promise<PeriodDto[]> {
    const periods = await withTenantContext(this.db, tenantId, (tx) => tx.select().from(reenrolmentPeriods)
      .where(eq(reenrolmentPeriods.tenantId, tenantId as Uuid)).orderBy(desc(reenrolmentPeriods.opensAt)));
    return Promise.all(periods.map((p) => this.#withCounts(tenantId, p)));
  }

  async getPeriod(tenantId: string, periodId: string): Promise<PeriodDto> {
    return this.#withCounts(tenantId, await this.#period(tenantId, periodId));
  }

  async listConfirmations(tenantId: string, periodId: string, statusCode?: string): Promise<ConfirmationDto[]> {
    await this.#period(tenantId, periodId);
    const rows = await withTenantContext(this.db, tenantId, (tx) => tx.select().from(reenrolmentConfirmations).where(and(
      eq(reenrolmentConfirmations.tenantId, tenantId as Uuid), eq(reenrolmentConfirmations.reenrolmentPeriodId, periodId as Uuid),
      isNull(reenrolmentConfirmations.recordedUntil), ...(statusCode ? [eq(reenrolmentConfirmations.statusCode, statusCode)] : []),
    )));
    const subjects = await withTenantContext(this.db, tenantId, (tx) => subjectsForEnrolments(tx, tenantId, rows.map((r) => r.enrolmentId)));
    return rows.map((r) => ({ ...r, subject: subjects.get(r.enrolmentId) }));
  }

  /** A student's registrations: what they can confirm now, and what they already have. */
  async registrationsForPerson(tenantId: string, personId: string): Promise<MyRegistrationDto[]> {
    const termsVersion = await this.termsVersion(tenantId);
    return withTenantContext(this.db, tenantId, async (tx) => {
      const mine = await tx.select().from(enrolments).where(and(
        eq(enrolments.tenantId, tenantId as Uuid), eq(enrolments.personId, personId as Uuid), enrolmentCurrent(), isNull(enrolments.validTo),
      ));
      if (mine.length === 0) return [];
      const rows = await tx.select({ confirmation: reenrolmentConfirmations, period: reenrolmentPeriods }).from(reenrolmentConfirmations)
        .innerJoin(reenrolmentPeriods, eq(reenrolmentPeriods.id, reenrolmentConfirmations.reenrolmentPeriodId))
        .where(and(
          eq(reenrolmentConfirmations.tenantId, tenantId as Uuid), isNull(reenrolmentConfirmations.recordedUntil),
          inArray(reenrolmentConfirmations.enrolmentId, mine.map((e) => e.id)),
        )).orderBy(desc(reenrolmentPeriods.opensAt));
      const out: MyRegistrationDto[] = [];
      for (const { confirmation, period } of rows) {
        const e = mine.find((x) => x.id === confirmation.enrolmentId)!;
        out.push({
          confirmation, period, termsVersion,
          enrolment: { enrolmentId: e.id, programmeId: e.programmeId, programmeCode: null, programmeName: null, modeOfStudyCode: e.modeOfStudyCode, statusCode: e.statusCode },
          blockers: confirmation.statusCode === 'pending' ? await this.#blockers(tenantId, e.id, period, termsVersion) : [],
        });
      }
      return out;
    });
  }

  /**
   * Confirms a registration, by the student in the portal or by the registry
   * on their behalf (with a reason). The student accepts the current terms
   * version. Creates the year's fee liability (once) and publishes
   * srs.student.re-enrolled. A lapsed confirmation can be confirmed only by the
   * registry, as a late registration.
   */
  async confirm(tenantId: string, confirmationId: string, input: {
    acceptedTermsVersion: string; channel: 'portal' | 'assisted'; assistedReasonCode?: string;
  }, actorId: string): Promise<ReenrolmentConfirmation> {
    const current = await this.#confirmation(tenantId, confirmationId);
    const period = await this.#period(tenantId, current.reenrolmentPeriodId);
    if (current.statusCode === 'confirmed') throw new ConflictError('This registration is already confirmed');
    if (input.channel === 'assisted') {
      if (!input.assistedReasonCode) throw new ValidationError('An assisted registration needs a reason');
      if (!(await this.valueSets.validateFieldValue('reenrolment_confirmation', 'assisted_reason_code', input.assistedReasonCode, tenantId))) {
        throw new ValidationError(`Invalid assisted registration reason '${input.assistedReasonCode}'`);
      }
      if (current.statusCode === 'lapsed' && input.assistedReasonCode !== 'late') {
        throw new ConflictError('A lapsed registration is confirmed only as a late registration');
      }
    } else if (current.statusCode !== 'pending' || period.closedAt || clockNow() > period.closesAt) {
      throw new ConflictError('This registration period has closed: contact the registry');
    }
    const termsVersion = await this.termsVersion(tenantId);
    if (!termsVersion || input.acceptedTermsVersion !== termsVersion) {
      throw new ConflictError(`The terms have changed: please read and accept version ${termsVersion ?? '(not set)'}`);
    }
    const blockers = await this.#blockers(tenantId, current.enrolmentId, period, termsVersion);
    if (blockers.length > 0) throw new ConflictError(blockers.map((b) => b.message).join('; '));

    // Activate first: if the confirmation then fails it can be retried, as the student is already enrolled.
    if (period.periodTypeCode === 'initial') await this.#activate?.(tenantId, current.enrolmentId, actorId);

    const settings = await readTenantSettings(this.db, tenantId);
    const alternative = settings.value<string | null>('slc.reRegistrationAlternative');
    // A stored 'no' without the institution's alternative is read as yes (BL-576).
    const confirmOnReRegistration = settings.value<boolean>('slc.confirmOnReRegistration') !== false || !alternative?.trim();
    const now = clockNow();
    const eventIds: string[] = [];
    const updated = await withTenantContext(this.db, tenantId, async (tx) => {
      await tx.update(reenrolmentConfirmations).set({ recordedUntil: now }).where(and(
        eq(reenrolmentConfirmations.versionId, current.versionId), isNull(reenrolmentConfirmations.recordedUntil),
      ));
      const [row] = await tx.insert(reenrolmentConfirmations).values({
        versionId: randomUUID(), id: current.id, tenantId: tenantId as Uuid, enrolmentId: current.enrolmentId,
        reenrolmentPeriodId: current.reenrolmentPeriodId, statusCode: 'confirmed', confirmedAt: now, confirmedBy: actorId,
        channelCode: input.channel, termsVersion, assistedReasonCode: input.channel === 'assisted' ? input.assistedReasonCode! : null,
        validFrom: now, recordedAt: now,
      }).returning();
      const [enrolment] = await tx.select().from(enrolments).where(and(eq(enrolments.id, current.enrolmentId), enrolmentCurrent())).limit(1);
      if (enrolment) {
        // BL-296: the scheme funding the student usually stays the same, so the latest earlier year's carries forward.
        const [earlier] = await tx.select({ scheme: feeLiabilities.studentFinanceSchemeCode }).from(feeLiabilities)
          .where(and(eq(feeLiabilities.enrolmentId, enrolment.id), lt(feeLiabilities.academicYear, period.academicYear)))
          .orderBy(desc(feeLiabilities.academicYear)).limit(1);
        await tx.insert(feeLiabilities).values({
          tenantId: tenantId as Uuid, enrolmentId: enrolment.id, personId: enrolment.personId, academicYear: period.academicYear,
          feeBandCode: enrolment.feeBandCode ?? null, fundingSourceCode: enrolment.fundingSourceCode ?? null, feeStatusCode: enrolment.feeStatusCode ?? null, statusCode: 'generated', generatedAt: now,
          studentFinanceSchemeCode: earlier?.scheme ?? null,
        }).onConflictDoNothing();
        // SME-50 (BL-576): a continuing SLC-funded student is confirmed to SLC
        // once a year, when they re-register; the trigger goes in the next
        // approved batch, not before the year starts. The partial unique index
        // keeps it to one per enrolment per year.
        if (period.periodTypeCode !== 'initial' && confirmOnReRegistration
          && (enrolment.fundingSourceCode === 'slc' || enrolment.slcReference)) {
          const yearStart = academicYearStart(period.academicYear);
          await tx.insert(enrolmentDownstreamTriggers).values({
            tenantId: tenantId as Uuid, enrolmentId: enrolment.id, triggerTypeCode: 'slc-confirmation', statusCode: 'pending',
            payloadSummary: {
              reason: 're-registration', academicYear: period.academicYear, effectiveFrom: yearStart, notBefore: yearStart,
              ...(enrolment.slcReference ? { slcReference: enrolment.slcReference } : {}),
            },
          }).onConflictDoNothing();
        }
        // The event commits with the confirmation (ADR-038), which lifts the
        // BP-02-010 interim rule that no adapter may depend on it alone.
        const payload: StudentReEnrolledV1Payload = {
          personId: enrolment.personId, enrolmentId: current.enrolmentId, academicYear: period.academicYear,
          periodType: period.periodTypeCode, channel: input.channel, confirmedAt: now.toISOString(),
        };
        eventIds.push(await this.events.enqueue(tx, {
          tenantId, type: EVENT_TYPES.STUDENT_RE_ENROLLED, partitionKey: enrolment.personId, correlationId: actorId, dataClassification: 'personal',
          payload: payload as unknown as Record<string, unknown>,
        }));
      }
      return { row: row!, personId: enrolment?.personId ?? null };
    });
    await this.events.publishNow(tenantId, eventIds);
    if (current.statusCode === 'lapsed') await this.#lapseHandler?.confirmedLate(tenantId, current.id, actorId);
    return updated.row;
  }

  /** Closes a period after it ends: every pending confirmation lapses. Never changes an enrolment. */
  async closePeriod(tenantId: string, periodId: string, actorId: string): Promise<{ period: PeriodDto; lapsed: ReenrolmentConfirmation[] }> {
    const period = await this.#period(tenantId, periodId);
    if (period.closedAt) throw new ConflictError('This period is already closed');
    if (clockNow() < period.closesAt) throw new ConflictError(`This period closes on ${period.closesAt.toISOString().slice(0, 10)}; it cannot be closed before then`);
    const now = clockNow();
    const lapsed = await withTenantContext(this.db, tenantId, async (tx) => {
      await tx.update(reenrolmentPeriods).set({ closedAt: now, closedBy: actorId }).where(eq(reenrolmentPeriods.id, period.id));
      // Closing meets the close deadline, and ends the reminder's.
      for (const type of ['re-registration-close', 're-registration-reminder']) {
        const open = await this.#deadlines?.findOpen(tx, tenantId, 'reenrolment_period', period.id, type);
        if (open) await this.#deadlines!.close(tx, tenantId, open.id, 'met', actorId);
      }
      const pending = await tx.select().from(reenrolmentConfirmations).where(and(
        eq(reenrolmentConfirmations.reenrolmentPeriodId, period.id), eq(reenrolmentConfirmations.statusCode, 'pending'), isNull(reenrolmentConfirmations.recordedUntil),
      ));
      if (pending.length === 0) return [];
      await tx.update(reenrolmentConfirmations).set({ recordedUntil: now })
        .where(inArray(reenrolmentConfirmations.versionId, pending.map((p) => p.versionId)));
      return tx.insert(reenrolmentConfirmations).values(pending.map((p) => ({
        versionId: randomUUID(), id: p.id, tenantId: p.tenantId, enrolmentId: p.enrolmentId, reenrolmentPeriodId: p.reenrolmentPeriodId,
        statusCode: 'lapsed', validFrom: now, recordedAt: now,
      }))).returning();
    });
    if (lapsed.length > 0) await this.#lapseHandler?.lapsed(tenantId, period, lapsed, actorId);
    return { period: await this.getPeriod(tenantId, period.id), lapsed };
  }

  /**
   * Closes every period still open after closesAt, where the tenant has
   * chosen to close periods automatically (BL-463); otherwise the missed
   * re-registration-close deadline stays in the registry's queue. Closing
   * lapses the pending confirmations into non-registration cases, as a
   * registry close does.
   */
  async closeOverduePeriods(tenantId: string): Promise<number> {
    if (!(await readTenantSettings(this.db, tenantId)).value<boolean>('registration.periods.closeAutomatically')) return 0;
    const due = await withTenantContext(this.db, tenantId, (tx) => tx.select({ id: reenrolmentPeriods.id }).from(reenrolmentPeriods).where(and(
      eq(reenrolmentPeriods.tenantId, tenantId as Uuid), isNull(reenrolmentPeriods.closedAt), lt(reenrolmentPeriods.closesAt, clockNow()),
    )));
    let closed = 0;
    for (const { id } of due) {
      try {
        await this.closePeriod(tenantId, id, AUTO_CLOSE_ACTOR);
        closed++;
      } catch (err) {
        if (!(err instanceof ConflictError)) throw err; // closed by someone else meanwhile
      }
    }
    return closed;
  }

  /** The person a confirmation belongs to, for ownership checks. */
  async personForConfirmation(tenantId: string, confirmationId: string): Promise<string> {
    const confirmation = await this.#confirmation(tenantId, confirmationId);
    const [row] = await withTenantContext(this.db, tenantId, (tx) => tx.select({ personId: enrolments.personId }).from(enrolments)
      .where(and(eq(enrolments.id, confirmation.enrolmentId), enrolmentCurrent())).limit(1));
    if (!row) throw new NotFoundError('Enrolment', confirmation.enrolmentId);
    return row.personId;
  }

  // ── internals ──────────────────────────────────────────────────────────────

  /** Why a student cannot confirm now: unratified results (A1), or anything a blocker provider reports. */
  async #blockers(tenantId: string, enrolmentId: string, period: ReenrolmentPeriod, termsVersion: string | null): Promise<RegistrationBlocker[]> {
    const found: RegistrationBlocker[] = [];
    if (!termsVersion) found.push({ code: 'terms-not-set', message: 'The registration terms have not been published yet' });
    const [latest] = await withTenantContext(this.db, tenantId, (tx) => tx.select({ locked: progressionDecisions.locked }).from(progressionDecisions)
      .where(and(eq(progressionDecisions.tenantId, tenantId as Uuid), eq(progressionDecisions.enrolmentId, enrolmentId as Uuid),
        isNull(progressionDecisions.recordedUntil), lt(progressionDecisions.academicYear, period.academicYear)))
      .orderBy(desc(progressionDecisions.academicYear)).limit(1));
    if (latest && !latest.locked) found.push({ code: 'results-pending', message: 'Your results for last year are not yet confirmed by the exam board' });
    return [...found, ...(await this.blockers.blockersFor(tenantId, enrolmentId, period.academicYear, period.periodTypeCode as 'annual' | 'initial'))];
  }

  /** The terms version students accept now (tenant configuration registrationTermsVersion). */
  async termsVersion(tenantId: string): Promise<string | null> {
    return (await readTenantSettings(this.db, tenantId)).value<string | null>('registrationTermsVersion');
  }

  async #withCounts(tenantId: string, period: ReenrolmentPeriod): Promise<PeriodDto> {
    const rows = await withTenantContext(this.db, tenantId, (tx) => tx.select({ status: reenrolmentConfirmations.statusCode, n: sql<number>`count(*)::int` })
      .from(reenrolmentConfirmations).where(and(eq(reenrolmentConfirmations.reenrolmentPeriodId, period.id), isNull(reenrolmentConfirmations.recordedUntil)))
      .groupBy(reenrolmentConfirmations.statusCode));
    const n = (s: string) => rows.find((r) => r.status === s)?.n ?? 0;
    return {
      ...period, counts: { pending: n('pending'), confirmed: n('confirmed'), lapsed: n('lapsed') },
      overdue: !period.closedAt && period.closesAt <= clockNow(),
      ukviReportDueBy: await addWorkingDaysFor(this.db, tenantId, period.closesAt, 10, 'statutory'),
    };
  }

  async #period(tenantId: string, periodId: string): Promise<ReenrolmentPeriod> {
    const [row] = await withTenantContext(this.db, tenantId, (tx) => tx.select().from(reenrolmentPeriods)
      .where(and(eq(reenrolmentPeriods.id, periodId as Uuid), eq(reenrolmentPeriods.tenantId, tenantId as Uuid))).limit(1));
    if (!row) throw new NotFoundError('RegistrationPeriod', periodId);
    return row;
  }

  async #confirmation(tenantId: string, confirmationId: string): Promise<ReenrolmentConfirmation> {
    const [row] = await withTenantContext(this.db, tenantId, (tx) => tx.select().from(reenrolmentConfirmations).where(and(
      eq(reenrolmentConfirmations.id, confirmationId as Uuid), eq(reenrolmentConfirmations.tenantId, tenantId as Uuid), isNull(reenrolmentConfirmations.recordedUntil),
    )).limit(1));
    if (!row) throw new NotFoundError('RegistrationConfirmation', confirmationId);
    return row;
  }
}

