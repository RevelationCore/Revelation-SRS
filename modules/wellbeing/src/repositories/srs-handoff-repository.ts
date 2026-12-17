import { and, asc, desc, eq, isNull, lt, sql } from 'drizzle-orm';

import type { WellbeingTx } from '../db/client.js';
import { adjustmentOffer, srsHandoffOutbox, type AdjustmentOffer } from '../db/schema/srs-handoff.js';

// ── Outbox management ─────────────────────────────────────────────────────────

/** BL-240: what a hand-off does in core. */
export type HandoffKind = 'record' | 'withdraw';

export interface EnqueueHandoffOptions {
  kind?: HandoffKind;
  /** Defaults to the case's first record key, adj-handoff-<caseId>. */
  idempotencyKey?: string;
  /** For a withdrawal: the core adjustment it ends, and why (ADR-034 case reasons). */
  targetAdjustmentId?: string;
  withdrawalReasonCode?: string;
  /** For a withdrawal as superseded: the record hand-off whose adjustment replaces it. */
  replacementOutboxId?: string;
  /** BL-241: held until the student accepts the offer (an assessment-affecting type). */
  awaitingAcceptance?: boolean;
}

/**
 * Insert a pending hand-off for an adjustment case decision, in the same
 * transaction as the decision. ON CONFLICT DO NOTHING on the idempotency key
 * means repeating a decision never sends twice. Returns the row's id.
 */
export async function enqueueHandoff(
  tx:               WellbeingTx,
  tenantId:         string,
  adjustmentCaseId: string,
  personId:         string,
  payload:          Record<string, unknown>,
  options:          EnqueueHandoffOptions = {},
): Promise<string> {
  const idempotencyKey = options.idempotencyKey ?? `adj-handoff-${adjustmentCaseId}`;

  await tx.execute(sql`
    INSERT INTO wellbeing.srs_handoff_outbox
      (tenant_id, adjustment_case_id, person_id, idempotency_key, payload,
       handoff_kind_code, target_adjustment_id, withdrawal_reason_code, replacement_outbox_id, status_code)
    VALUES
      (${tenantId}::uuid, ${adjustmentCaseId}::uuid, ${personId}::uuid,
       ${idempotencyKey}, ${JSON.stringify(payload)}::jsonb,
       ${options.kind ?? 'record'}, ${options.targetAdjustmentId ?? null}, ${options.withdrawalReasonCode ?? null},
       ${options.replacementOutboxId ?? null}::uuid, ${options.awaitingAcceptance ? 'awaiting_acceptance' : 'pending'})
    ON CONFLICT (idempotency_key) DO NOTHING
  `);
  const [row] = await tx.select({ id: srsHandoffOutbox.id }).from(srsHandoffOutbox)
    .where(eq(srsHandoffOutbox.idempotencyKey, idempotencyKey)).limit(1);
  return row!.id;
}

/** The case's latest record hand-off (null if none yet): its current approval. */
export async function findHandoffForCase(
  db:               WellbeingTx,  // tenant context only: the outbox has RLS (BL-035)
  adjustmentCaseId: string,
) {
  const rows = await db
    .select()
    .from(srsHandoffOutbox)
    .where(and(eq(srsHandoffOutbox.adjustmentCaseId, adjustmentCaseId), eq(srsHandoffOutbox.handoffKindCode, 'record')))
    .orderBy(desc(srsHandoffOutbox.createdAt))
    .limit(1);
  return rows[0] ?? null;
}

/** Every hand-off of a case, in the order it must reach core: a decision's record before its withdrawal ('record' sorts first; both share the transaction's created_at). */
export async function listHandoffsForCase(db: WellbeingTx, adjustmentCaseId: string) {
  return db.select().from(srsHandoffOutbox)
    .where(eq(srsHandoffOutbox.adjustmentCaseId, adjustmentCaseId))
    .orderBy(asc(srsHandoffOutbox.createdAt), asc(srsHandoffOutbox.handoffKindCode), asc(srsHandoffOutbox.id));
}

/** The adjustment id core returned for a sent record hand-off. */
export function recordedAdjustmentId(row: { srsResponse: Record<string, unknown> | null }): string | null {
  const id = row.srsResponse?.['adjustmentId'];
  return typeof id === 'string' ? id : null;
}

/**
 * BL-240: the core adjustment this case currently stands behind: the
 * adjustment of its latest sent record hand-off, unless a withdrawal of it
 * has already been queued or sent.
 */
export async function liveCoreAdjustment(db: WellbeingTx, adjustmentCaseId: string): Promise<{ outboxId: string; adjustmentId: string } | null> {
  const rows = await listHandoffsForCase(db, adjustmentCaseId);
  const withdrawn = new Set(rows.filter((r) => r.handoffKindCode === 'withdraw' && r.statusCode !== 'cancelled').map((r) => r.targetAdjustmentId));
  const record = rows.filter((r) => r.handoffKindCode === 'record' && r.statusCode === 'sent').at(-1);
  const adjustmentId = record ? recordedAdjustmentId(record) : null;
  return record && adjustmentId && !withdrawn.has(adjustmentId) ? { outboxId: record.id, adjustmentId } : null;
}

/** A record hand-off not yet delivered when its approval no longer stands: it is never sent. */
export async function cancelUndeliveredRecords(db: WellbeingTx, adjustmentCaseId: string): Promise<void> {
  await db.execute(sql`
    UPDATE wellbeing.srs_handoff_outbox SET status_code = 'cancelled', updated_at = now()
    WHERE adjustment_case_id = ${adjustmentCaseId}::uuid AND handoff_kind_code = 'record' AND status_code IN ('pending', 'failed', 'awaiting_acceptance')`);
  // BL-241: a withdrawal waiting on the same offer goes with it, and the offer is closed.
  await db.execute(sql`
    UPDATE wellbeing.srs_handoff_outbox SET status_code = 'cancelled', updated_at = now()
    WHERE adjustment_case_id = ${adjustmentCaseId}::uuid AND status_code = 'awaiting_acceptance'`);
  await db.execute(sql`
    UPDATE wellbeing.adjustment_offer SET response_code = 'superseded', responded_at = now()
    WHERE adjustment_case_id = ${adjustmentCaseId}::uuid AND response_code IS NULL`);
}

// ── Offers (BL-241, SME-43) ───────────────────────────────────────────────────

export type OfferResponse = 'accepted' | 'declined' | 'deemed-accepted';

export async function createOffer(db: WellbeingTx, input: {
  tenantId: string; adjustmentCaseId: string; personId: string; recordOutboxId: string;
  adjustmentTypeCode: string; assessmentAffecting: boolean; respondBy: string | null;
}): Promise<void> {
  await db.insert(adjustmentOffer).values(input).onConflictDoNothing();
}

/** The case's latest offer, answered or not. */
export async function latestOffer(db: WellbeingTx, adjustmentCaseId: string): Promise<AdjustmentOffer | null> {
  const [row] = await db.select().from(adjustmentOffer).where(eq(adjustmentOffer.adjustmentCaseId, adjustmentCaseId))
    .orderBy(desc(adjustmentOffer.offeredAt)).limit(1);
  return row ?? null;
}

export async function recordOfferResponse(db: WellbeingTx, offerId: string, response: OfferResponse, respondedBy: string, shareAgreed: boolean | null): Promise<boolean> {
  const updated = await db.update(adjustmentOffer).set({ responseCode: response, respondedBy, respondedAt: new Date(), shareAgreed })
    .where(and(eq(adjustmentOffer.id, offerId), isNull(adjustmentOffer.responseCode))).returning({ id: adjustmentOffer.id });
  return updated.length > 0;
}

/** Accepted: the hand-offs held for the offer may now be sent. */
export async function releaseAwaitingHandoffs(db: WellbeingTx, adjustmentCaseId: string): Promise<void> {
  await db.execute(sql`
    UPDATE wellbeing.srs_handoff_outbox SET status_code = 'pending', updated_at = now()
    WHERE adjustment_case_id = ${adjustmentCaseId}::uuid AND status_code = 'awaiting_acceptance'`);
}

/** Declined before it was sent: the held hand-offs are never sent, and any earlier adjustment stays. */
export async function cancelAwaitingHandoffs(db: WellbeingTx, adjustmentCaseId: string, recordOutboxId: string): Promise<number> {
  // The offer's own record, and the withdrawal of the adjustment it would have replaced.
  const rows = await db.execute(sql`
    UPDATE wellbeing.srs_handoff_outbox SET status_code = 'cancelled', updated_at = now()
    WHERE adjustment_case_id = ${adjustmentCaseId}::uuid AND status_code IN ('awaiting_acceptance', 'pending', 'failed')
      AND (id = ${recordOutboxId}::uuid OR replacement_outbox_id = ${recordOutboxId}::uuid)
    RETURNING id`);
  return [...rows].length;
}

/** Offers not assessment-affecting, unanswered, delivered to the SRS, whose last day to decline has passed. */
export async function listOffersDueForDeeming(db: WellbeingTx, tenantId: string, today: string): Promise<AdjustmentOffer[]> {
  const rows = await db.select({ offer: adjustmentOffer }).from(adjustmentOffer)
    .innerJoin(srsHandoffOutbox, eq(srsHandoffOutbox.id, adjustmentOffer.recordOutboxId))
    .where(and(
      eq(adjustmentOffer.tenantId, tenantId), isNull(adjustmentOffer.responseCode),
      eq(adjustmentOffer.assessmentAffecting, false), lt(adjustmentOffer.respondBy, today),
      eq(srsHandoffOutbox.statusCode, 'sent'),
    ));
  return rows.map((r) => r.offer);
}

/** Mark a handoff record as successfully sent. */
export async function markHandoffSent(
  db:          WellbeingTx,  // tenant context only: the outbox has RLS (BL-035)
  outboxId:    string,
  srsResponse: Record<string, unknown>,
): Promise<void> {
  await db
    .update(srsHandoffOutbox)
    .set({
      statusCode:   'sent',
      sentAt:       new Date(),
      srsResponse,
      updatedAt:    new Date(),
    })
    .where(eq(srsHandoffOutbox.id, outboxId));
}

/** Mark a handoff record as failed and record the error. */
export async function markHandoffFailed(
  db:          WellbeingTx,  // tenant context only: the outbox has RLS (BL-035)
  outboxId:    string,
  errorDetail: string,
): Promise<void> {
  await db.execute(sql`
    UPDATE wellbeing.srs_handoff_outbox
    SET    status_code       = 'failed',
           attempt_count     = attempt_count + 1,
           last_attempted_at = now(),
           error_detail      = ${errorDetail},
           updated_at        = now()
    WHERE  id = ${outboxId}::uuid
  `);
}

/** BL-240: the handed-off terms, to tell a confirmed review from a modified outcome. */
export function handedOffTerms(payload: Record<string, unknown>): string {
  const pick = (k: string) => payload[k] ?? null;
  return JSON.stringify(['enrolmentId', 'adjustmentTypeCode', 'scopeCode', 'validFrom', 'validTo', 'amount'].map(pick));
}

/** A record not yet delivered may still be corrected before it is sent. */
export async function correctUndeliveredPayload(db: WellbeingTx, outboxId: string, payload: Record<string, unknown>): Promise<void> {
  await db.execute(sql`
    UPDATE wellbeing.srs_handoff_outbox SET payload = ${JSON.stringify(payload)}::jsonb, updated_at = now()
    WHERE id = ${outboxId}::uuid AND status_code IN ('pending', 'failed')`);
}
