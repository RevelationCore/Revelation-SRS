import { withWellbeingTenantContext, type WellbeingDb } from '../db/client.js';
import { findCurrentAdjustmentCase, transitionAdjustmentStatus } from '../repositories/adjustment-case-repository.js';
import {
  listHandoffsForCase,
  markHandoffFailed,
  markHandoffSent,
  recordedAdjustmentId,
} from '../repositories/srs-handoff-repository.js';

import { SrsHandoffRejectedError, type SrsAdjustmentClient, type WithdrawAdjustmentInput } from './srs-adjustment-client.js';

export type HandoffDelivery =
  | { status: 'delivered'; adjustmentId: string | null; delivered: number }
  | { status: 'rejected'; detail: string; srsStatus: number }
  | { status: 'failed'; error: string };

/**
 * BL-240: sends a case's undelivered hand-offs to core in the order they
 * were decided, stopping at the first that fails so a withdrawal never
 * overtakes the record that replaces it (ADR-034: record the replacement
 * first, then withdraw as superseded). Each row carries its own idempotency
 * key, so a repeat sends nothing twice. Called after each decision commits,
 * and by the retry route.
 */
export async function deliverPendingHandoffs(
  db: WellbeingDb,
  srs: SrsAdjustmentClient,
  tenantId: string,
  caseId: string,
  actorId: string,
): Promise<HandoffDelivery> {
  const rows = await withWellbeingTenantContext(db, tenantId, (tx) => listHandoffsForCase(tx, caseId));
  const adjustmentOf = new Map(rows.filter((r) => r.handoffKindCode === 'record' && r.statusCode === 'sent').map((r) => [r.id, recordedAdjustmentId(r)]));
  let latestRecorded: string | null = rows.filter((r) => r.handoffKindCode === 'record' && r.statusCode === 'sent').map((r) => recordedAdjustmentId(r)).at(-1) ?? null;
  let delivered = 0;

  for (const row of rows) {
    if (row.statusCode !== 'pending' && row.statusCode !== 'failed') continue;
    try {
      if (row.handoffKindCode === 'record') {
        const p = row.payload;
        const result = await srs.submitAdjustment({
          tenantId,
          idempotencyKey: row.idempotencyKey,
          personId: row.personId,
          enrolmentId: String(p['enrolmentId']),
          adjustmentTypeCode: String(p['adjustmentTypeCode']),
          scopeCode: String(p['scopeCode']),
          validFrom: String(p['validFrom']),
          sourceCaseId: caseId,
          ...(typeof p['validTo'] === 'string' ? { validTo: p['validTo'] } : {}),
          ...(p['amount'] ? { amount: p['amount'] as { value: number; unitCode: string } } : {}),
        });
        adjustmentOf.set(row.id, result.adjustmentId);
        latestRecorded = result.adjustmentId;
        await withWellbeingTenantContext(db, tenantId, async (tx) => {
          await markHandoffSent(tx, row.id, { adjustmentId: result.adjustmentId });
          // The core reference on the case, as a new version where it sits.
          const c = await findCurrentAdjustmentCase(tx, tenantId, caseId);
          if (c) await transitionAdjustmentStatus(tx, tenantId, caseId, c.statusCode, actorId, { srsApplicationRef: result.adjustmentId });
        });
      } else {
        const replacement = row.replacementOutboxId ? adjustmentOf.get(row.replacementOutboxId) ?? null : null;
        if (row.replacementOutboxId && !replacement) {
          throw new Error('The replacement adjustment has not reached the SRS yet, so the one it supersedes is not withdrawn');
        }
        await srs.withdrawAdjustment({
          tenantId,
          idempotencyKey: row.idempotencyKey,
          personId: row.personId,
          adjustmentId: row.targetAdjustmentId!,
          sourceCaseId: caseId,
          withdrawalReasonCode: row.withdrawalReasonCode as WithdrawAdjustmentInput['withdrawalReasonCode'],
          ...(replacement ? { replacementAdjustmentId: replacement } : {}),
        });
        await withWellbeingTenantContext(db, tenantId, (tx) => markHandoffSent(tx, row.id, { adjustmentId: row.targetAdjustmentId, withdrawn: true }));
      }
      delivered += 1;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      await withWellbeingTenantContext(db, tenantId, (tx) => markHandoffFailed(tx, row.id, msg));
      if (err instanceof SrsHandoffRejectedError) return { status: 'rejected', detail: err.detail, srsStatus: err.status };
      return { status: 'failed', error: msg };
    }
  }
  return { status: 'delivered', adjustmentId: latestRecorded, delivered };
}
