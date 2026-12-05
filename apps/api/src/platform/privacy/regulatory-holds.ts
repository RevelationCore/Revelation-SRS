import { enrolments, integrationExchanges, withTenantContext, type Db, type IntegrationExchange, type TenantScopedDb, enrolmentCurrentSql, enrolmentCurrent } from '@revelation-srs/db';
import { and, eq, inArray, sql } from 'drizzle-orm';

import { addWorkingDaysFor } from '../calendar/working-days.js';
import type { CaseDeadlineService } from '../cases/case-deadline-service.js';
import type { RegulatoryExchangeInput, RegulatoryExchangeService } from '../regulatory/exchange-service.js';
import { clockNow } from '../clock.js';

import type { RestrictionGuard } from './restriction-guard.js';

type Uuid = `${string}-${string}-${string}-${string}-${string}`;

/** The per-person regulator flows (ADR-040 decision 2.1), by their reference-model codes. */
export const REGULATOR_FLOWS = { ukvi: 'F-SIS-UKVI-01', slc: 'F-SIS-SLC-01', ucas: 'F-SIS-UCAS-01' } as const;
/** Whole-population returns (ADR-040 2.2, BL-600): records are flagged, and the return waits. */
export const RETURN_FLOWS = { hesa: 'F-SIS-HESA-01', collections: 'F-SIS-REGCOL-01' } as const;
/** Partner exchanges held the same way (BL-607): the research information system and exam scheduling. */
export const PARTNER_FLOWS = { cris: 'F-SIS-CRIS-01', exams: 'F-SIS-EXAMS-01' } as const;

/** Each exchange contract's flow, so a stored line can be re-checked, and its recipient told (Art. 19). */
export const CONTRACT_FLOWS: Readonly<Record<string, string>> = {
  'ukvi-sponsor-compliance.v1':     REGULATOR_FLOWS.ukvi,
  'slc-enrolment-exchange.v1':      REGULATOR_FLOWS.slc,
  'ucas-admissions-exchange.{cycle}': REGULATOR_FLOWS.ucas,
  'cris-pgr-profile.v1':            PARTNER_FLOWS.cris,
  'cris-pgr-milestones.v1':         PARTNER_FLOWS.cris,
  'exam-scheduling.v1':             PARTNER_FLOWS.exams,
};

/**
 * Working days the DPO has to release a held line (product defaults,
 * ADR-040 2.1): UKVI's 10-working-day reporting window; SLC and UCAS set no
 * statutory date, so the next batch, taken as a working week.
 */
export const HELD_LINE_DUE_WORKING_DAYS: Readonly<Record<string, number>> = {
  [REGULATOR_FLOWS.ukvi]: 10, [REGULATOR_FLOWS.slc]: 5, [REGULATOR_FLOWS.ucas]: 5,
  // A return carries no collection deadline yet (BL-614): two working weeks, so the DPO acts well before it.
  [RETURN_FLOWS.hesa]: 10, [RETURN_FLOWS.collections]: 10,
};

export const HELD_LINE_DEADLINE_TYPE = 'restriction-statutory-release';
const DEADLINE_SUBJECT = 'integration_exchange';
const RESTRICTION_PROCESS = 'BP-08-004';
/** Who closes a held line's deadline when a restriction change releases it. */
const RELEASED_BY = 'restriction-change';

/** Sends a released single-call line again, from current state, and marks it sent. */
export type HeldLineResender = (tenantId: string, line: IntegrationExchange) => Promise<void>;

/**
 * A processing-paused person's line in a per-person regulator exchange
 * (ADR-040 decision 2.1, BL-599). The line is stored as its exchange with
 * status 'held' and left out of the file or call; a statutory DPO deadline
 * runs while it is held. When the restriction is lifted or the flow
 * released, the line becomes 'released': a batch exchange sends it in its
 * next file, and a single-call exchange is sent again by its resender.
 * Holding a line never stops the statutory clock.
 */
export class RegulatoryLineHolds {
  readonly #resenders = new Map<string, HeldLineResender>();

  constructor(
    private readonly db: Db,
    private readonly guard: RestrictionGuard,
    private readonly deadlines: CaseDeadlineService,
  ) {}

  /** A single-call exchange type sends its released lines again through this. */
  onRelease(exchangeTypeCode: string, resend: HeldLineResender): void {
    this.#resenders.set(exchangeTypeCode, resend);
  }

  /**
   * Records a single-call line, or stores it held when the person's
   * processing is restricted (with the DPO's deadline). A line held before
   * goes now. `inTransaction` runs only when the line is sent.
   */
  async recordOrHold(
    exchanges: RegulatoryExchangeService,
    input: { tenantId: string; contractId: string; flowCode: string; personId: string | null; line: RegulatoryExchangeInput; actorId: string;
      inTransaction?: (tx: TenantScopedDb, exchange: IntegrationExchange) => Promise<void> },
  ): Promise<{ held: boolean; exchange: IntegrationExchange }> {
    const { tenantId, contractId, flowCode, personId, line, actorId } = input;
    const blocker = await this.blocking(tenantId, personId, flowCode);
    if (blocker && personId) {
      const exchange = await exchanges.recordExchange(tenantId, contractId, { ...line, statusCode: 'held' }, actorId,
        (tx, ex) => this.hold(tx, { tenantId, exchangeId: ex.id, personId, flowCode, restrictionId: blocker, actorId }));
      return { held: true, exchange };
    }
    const exchange = await exchanges.recordExchange(tenantId, contractId, { ...line, personId }, actorId, async (tx, ex) => {
      await this.sent(tx, tenantId, ex, actorId);
      await input.inTransaction?.(tx, ex);
    });
    return { held: false, exchange };
  }

  /** A released line of this type is sent as it was stored (its content does not depend on later state). */
  sendAsStored(exchangeTypeCode: string): void {
    this.onRelease(exchangeTypeCode, (tenantId, line) =>
      withTenantContext(this.db, tenantId, (tx) => this.sent(tx, tenantId, line, RELEASED_BY)));
  }

  /** The person an enrolment belongs to, for a line keyed by enrolment. */
  async personOfEnrolment(tenantId: string, enrolmentId: string | null | undefined): Promise<string | null> {
    if (!enrolmentId) return null;
    const [row] = await withTenantContext(this.db, tenantId, (tx) => tx.select({ personId: enrolments.personId }).from(enrolments)
      .where(and(eq(enrolments.id, enrolmentId as Uuid), enrolmentCurrent())).limit(1));
    return row?.personId ?? null;
  }

  /** The restriction holding a person's line on a regulator flow, or null. A line about no person is never held. */
  async blocking(tenantId: string, personId: string | null | undefined, flowCode: string): Promise<string | null> {
    if (!personId) return null;
    return this.guard.blocking(tenantId, personId, flowCode);
  }

  /** In the exchange's transaction: the line is held, with the DPO's deadline. */
  async hold(tx: TenantScopedDb, input: { tenantId: string; exchangeId: string; personId: string; flowCode: string; restrictionId: string; actorId: string }): Promise<void> {
    await tx.update(integrationExchanges).set({
      statusCode: 'held', personId: input.personId, heldByRestrictionId: input.restrictionId, sentAt: null,
    }).where(eq(integrationExchanges.id, input.exchangeId as Uuid));
    await this.#ensureDeadline(tx, input.tenantId, input.exchangeId, input.flowCode, input.actorId);
  }

  /**
   * In the exchange's transaction: a held or released line is sent now, with
   * the content it goes with (regenerated from current state). Its deadline is
   * met. Anything else is left alone.
   */
  async sent(tx: TenantScopedDb, tenantId: string, line: IntegrationExchange, actorId: string, content?: { payloadSummary: Record<string, unknown>; payloadHash: string }): Promise<void> {
    if (line.statusCode !== 'held' && line.statusCode !== 'released') return;
    const now = clockNow();
    await tx.update(integrationExchanges).set({
      statusCode: 'sent', sentAt: now, lastAttemptAt: now, heldByRestrictionId: null, ...(content ?? {}),
    }).where(eq(integrationExchanges.id, line.id as Uuid));
    await this.#closeDeadline(tx, tenantId, line.id, 'met', actorId);
  }

  /** In the exchange's transaction: a held or released line is replaced by a later one, and will not go. */
  async superseded(tx: TenantScopedDb, tenantId: string, lineIds: string[], actorId: string): Promise<void> {
    if (lineIds.length === 0) return;
    await tx.update(integrationExchanges).set({ statusCode: 'superseded', heldByRestrictionId: null })
      .where(inArray(integrationExchanges.id, lineIds as Uuid[]));
    for (const id of lineIds) await this.#closeDeadline(tx, tenantId, id, 'cancelled', actorId);
  }

  /**
   * RestrictionEnforcement (BL-285): when a person's restrictions change, in
   * the same transaction, a held line no longer blocked is released (its
   * deadline met: the DPO acted) and a released one blocked again is held.
   */
  async applyRestrictions(tx: TenantScopedDb, tenantId: string, personId: string): Promise<{ held: number; released: number }> {
    const lines = await tx.select().from(integrationExchanges).where(and(
      eq(integrationExchanges.tenantId, tenantId as Uuid), eq(integrationExchanges.personId, personId as Uuid),
      inArray(integrationExchanges.statusCode, ['held', 'released']),
    ));
    let held = 0;
    let released = 0;
    for (const line of lines) {
      const flowCode = CONTRACT_FLOWS[line.contractId];
      if (!flowCode) continue;
      const blocker = await this.guard.blockingIn(tx, tenantId, personId, flowCode);
      if (blocker) {
        if (line.statusCode === 'released' || line.heldByRestrictionId !== blocker) {
          await this.hold(tx, { tenantId, exchangeId: line.id, personId, flowCode, restrictionId: blocker, actorId: RELEASED_BY });
          held += 1;
        }
      } else if (line.statusCode === 'held') {
        await tx.update(integrationExchanges).set({ statusCode: 'released', heldByRestrictionId: null }).where(eq(integrationExchanges.id, line.id));
        await this.#closeDeadline(tx, tenantId, line.id, 'met', RELEASED_BY);
        released += 1;
      }
    }
    const returns = await this.#reflagReturns(tx, tenantId, personId);
    return { held: held + returns.held, released: released + returns.released };
  }

  // ── Whole-population returns (ADR-040 2.2, BL-600) ─────────────────────────

  /** In the generation's transaction: flags each HESA record of a restricted person, with the DPO's deadline on the return. */
  async flagHesaReturn(tx: TenantScopedDb, tenantId: string, returnId: string, actorId: string): Promise<number> {
    const flagged = await tx.execute(sql`
      UPDATE hesa_student_return_record r SET restriction_held_by = (
        SELECT p.id FROM processing_restriction p
        WHERE p.tenant_id = ${tenantId}::uuid AND p.person_id::text = r.record_payload ->> '_personId'
          AND p.lifted_at IS NULL AND p.restriction_type_code = 'processing-paused'
          AND NOT EXISTS (SELECT 1 FROM processing_restriction_release x WHERE x.restriction_id = p.id AND x.flow_code = ${RETURN_FLOWS.hesa} AND x.withdrawn_at IS NULL)
        ORDER BY p.applied_at LIMIT 1)
      WHERE r.hesa_student_return_id = ${returnId}::uuid
      RETURNING r.restriction_held_by`) as unknown as Array<{ restriction_held_by: string | null }>;
    const count = flagged.filter((f) => f.restriction_held_by).length;
    await this.#returnDeadline(tx, tenantId, 'hesa_student_return', returnId, RETURN_FLOWS.hesa, count, actorId);
    return count;
  }

  /** In the record's transaction: flags a collection record of a restricted person, with the DPO's deadline on the collection. */
  async flagCollectionRecord(tx: TenantScopedDb, tenantId: string, recordId: string, actorId: string): Promise<boolean> {
    const [row] = await tx.execute(sql`
      UPDATE regulatory_record r SET restriction_held_by = (
        SELECT p.id FROM processing_restriction p JOIN enrolment e ON e.person_id = p.person_id AND e.id = r.enrolment_id AND ${enrolmentCurrentSql('e')}
        WHERE p.tenant_id = ${tenantId}::uuid AND p.lifted_at IS NULL AND p.restriction_type_code = 'processing-paused'
          AND NOT EXISTS (SELECT 1 FROM processing_restriction_release x WHERE x.restriction_id = p.id AND x.flow_code = ${RETURN_FLOWS.collections} AND x.withdrawn_at IS NULL)
        ORDER BY p.applied_at LIMIT 1)
      WHERE r.id = ${recordId}::uuid
      RETURNING r.restriction_held_by, (SELECT s.regulatory_collection_id::text FROM collection_snapshot s WHERE s.id = r.collection_snapshot_id) AS collection_id`) as unknown as Array<{ restriction_held_by: string | null; collection_id: string }>;
    if (!row) return false;
    await this.#returnDeadline(tx, tenantId, 'regulatory_collection', row.collection_id, RETURN_FLOWS.collections,
      await this.#collectionHeldCount(tx, row.collection_id), actorId);
    return row.restriction_held_by !== null;
  }

  /** The held records of a HESA return: the person-level view the regulatory officer sees, with no detail of the restriction. */
  async heldInHesaReturn(tenantId: string, returnId: string): Promise<Array<{ recordId: string; enrolmentId: string; personId: string }>> {
    return withTenantContext(this.db, tenantId, async (tx) => (await tx.execute(sql`
      SELECT id::text AS "recordId", enrolment_id::text AS "enrolmentId", record_payload ->> '_personId' AS "personId"
      FROM hesa_student_return_record WHERE hesa_student_return_id = ${returnId}::uuid AND restriction_held_by IS NOT NULL
      ORDER BY id`)) as unknown as Array<{ recordId: string; enrolmentId: string; personId: string }>);
  }

  /** The held records of a regulatory collection. */
  async heldInCollection(tenantId: string, collectionId: string): Promise<Array<{ recordId: string; enrolmentId: string | null }>> {
    return withTenantContext(this.db, tenantId, async (tx) => (await tx.execute(sql`
      SELECT r.id::text AS "recordId", r.enrolment_id::text AS "enrolmentId"
      FROM regulatory_record r JOIN collection_snapshot s ON s.id = r.collection_snapshot_id
      WHERE s.regulatory_collection_id = ${collectionId}::uuid AND r.restriction_held_by IS NOT NULL ORDER BY r.id`)) as unknown as Array<{ recordId: string; enrolmentId: string | null }>);
  }

  /** On a restriction change: re-flag the person's records in returns not yet submitted, and meet or set each return's deadline. */
  async #reflagReturns(tx: TenantScopedDb, tenantId: string, personId: string): Promise<{ held: number; released: number }> {
    let held = 0;
    let released = 0;
    const hesa = await tx.execute(sql`
      SELECT DISTINCT r.hesa_student_return_id::text AS id FROM hesa_student_return_record r JOIN hesa_student_return h ON h.id = r.hesa_student_return_id
      WHERE h.tenant_id = ${tenantId}::uuid AND h.status_code <> 'submitted' AND r.record_payload ->> '_personId' = ${personId}`) as unknown as Array<{ id: string }>;
    for (const { id } of hesa) {
      const before = await this.#hesaHeldCount(tx, id);
      const after = await this.flagHesaReturn(tx, tenantId, id, RELEASED_BY);
      if (after > before) held += after - before; else released += before - after;
    }
    const records = await tx.execute(sql`
      SELECT r.id::text AS id, r.restriction_held_by IS NOT NULL AS was FROM regulatory_record r
      JOIN collection_snapshot s ON s.id = r.collection_snapshot_id JOIN regulatory_collection c ON c.id = s.regulatory_collection_id
      JOIN enrolment e ON e.id = r.enrolment_id AND ${enrolmentCurrentSql('e')}
      WHERE c.tenant_id = ${tenantId}::uuid AND c.status_code <> 'submitted' AND e.person_id = ${personId}::uuid`) as unknown as Array<{ id: string; was: boolean }>;
    for (const r of records) {
      const now = await this.flagCollectionRecord(tx, tenantId, r.id, RELEASED_BY);
      if (now && !r.was) held += 1;
      if (!now && r.was) released += 1;
    }
    return { held, released };
  }

  async #hesaHeldCount(tx: TenantScopedDb, returnId: string): Promise<number> {
    const [row] = await tx.execute(sql`SELECT count(*)::int AS n FROM hesa_student_return_record WHERE hesa_student_return_id = ${returnId}::uuid AND restriction_held_by IS NOT NULL`) as unknown as Array<{ n: number }>;
    return row?.n ?? 0;
  }

  async #collectionHeldCount(tx: TenantScopedDb, collectionId: string): Promise<number> {
    const [row] = await tx.execute(sql`
      SELECT count(*)::int AS n FROM regulatory_record r JOIN collection_snapshot s ON s.id = r.collection_snapshot_id
      WHERE s.regulatory_collection_id = ${collectionId}::uuid AND r.restriction_held_by IS NOT NULL`) as unknown as Array<{ n: number }>;
    return row?.n ?? 0;
  }

  /** A return with held records has an open DPO deadline; one with none has it met. */
  async #returnDeadline(tx: TenantScopedDb, tenantId: string, subjectType: string, subjectId: string, flowCode: string, heldCount: number, actorId: string): Promise<void> {
    const open = await this.deadlines.findOpen(tx, tenantId, subjectType, subjectId, HELD_LINE_DEADLINE_TYPE);
    if (heldCount > 0 && !open) {
      const dueAt = await addWorkingDaysFor(this.db, tenantId, clockNow(), HELD_LINE_DUE_WORKING_DAYS[flowCode] ?? 10, 'statutory');
      await this.deadlines.set(tx, { tenantId, subjectType, subjectId, processId: RESTRICTION_PROCESS, deadlineTypeCode: HELD_LINE_DEADLINE_TYPE, dueAt, ownerRoleCode: 'dpo', actorId });
    } else if (heldCount === 0 && open) {
      await this.deadlines.close(tx, tenantId, open.id, 'met', actorId);
    }
  }

  /** After the commit: single-call lines released for the tenant are sent again. */
  async dispatchTenant(tenantId: string): Promise<number> {
    if (this.#resenders.size === 0) return 0;
    const lines = await withTenantContext(this.db, tenantId, (tx) => tx.select().from(integrationExchanges).where(and(
      eq(integrationExchanges.tenantId, tenantId as Uuid), eq(integrationExchanges.statusCode, 'released'),
      inArray(integrationExchanges.exchangeTypeCode, [...this.#resenders.keys()]),
    )));
    for (const line of lines) await this.#resenders.get(line.exchangeTypeCode)!(tenantId, line);
    return lines.length;
  }

  /** Held lines, for the regulatory officer's worklist: who, on which exchange, since when. No detail of the restriction. */
  async heldLines(tenantId: string, contractId?: string): Promise<Array<{ exchangeId: string; exchangeTypeCode: string; personId: string; statusCode: 'held' | 'released'; since: Date }>> {
    const rows = await withTenantContext(this.db, tenantId, (tx) => tx.select().from(integrationExchanges).where(and(
      eq(integrationExchanges.tenantId, tenantId as Uuid), inArray(integrationExchanges.statusCode, ['held', 'released']),
      ...(contractId ? [eq(integrationExchanges.contractId, contractId)] : []),
    )));
    return rows.map((r) => ({ exchangeId: r.id, exchangeTypeCode: r.exchangeTypeCode, personId: r.personId!, statusCode: r.statusCode as 'held' | 'released', since: r.createdAt }));
  }

  async #ensureDeadline(tx: TenantScopedDb, tenantId: string, exchangeId: string, flowCode: string, actorId: string): Promise<void> {
    if (await this.deadlines.findOpen(tx, tenantId, DEADLINE_SUBJECT, exchangeId, HELD_LINE_DEADLINE_TYPE)) return;
    const dueAt = await addWorkingDaysFor(this.db, tenantId, clockNow(), HELD_LINE_DUE_WORKING_DAYS[flowCode] ?? 5, 'statutory');
    await this.deadlines.set(tx, {
      tenantId, subjectType: DEADLINE_SUBJECT, subjectId: exchangeId, processId: RESTRICTION_PROCESS,
      deadlineTypeCode: HELD_LINE_DEADLINE_TYPE, dueAt, ownerRoleCode: 'dpo', actorId,
    });
  }

  async #closeDeadline(tx: TenantScopedDb, tenantId: string, exchangeId: string, statusCode: 'met' | 'cancelled', actorId: string): Promise<void> {
    const open = await this.deadlines.findOpen(tx, tenantId, DEADLINE_SUBJECT, exchangeId, HELD_LINE_DEADLINE_TYPE);
    if (open) await this.deadlines.close(tx, tenantId, open.id, statusCode, actorId);
  }
}
