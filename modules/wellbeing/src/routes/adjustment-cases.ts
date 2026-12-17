import { attachmentDisposition } from '@revelation-srs/documents';
import { Type } from '@sinclair/typebox';
import { requirePermission } from '@revelation-srs/auth';
import { DocumentNotFoundError, type RetrievedDocument } from '@revelation-srs/documents';
import { hasPermission, type Permission } from '@revelation-srs/domain';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';

import { Uuid, Text, DateText, idParams } from '../http/schemas.js';
import { actorFieldSent, refuseActorField } from '../http/actor.js';
import { problem, sendProblem } from '../http/problem.js';
import { withWellbeingTenantContext } from '../db/client.js';
import type { SrsAdjustmentClient } from '../srs/srs-adjustment-client.js';
import {
  createAdjustmentCase,
  findCurrentAdjustmentCase,
  listAdjustmentCasesForPerson,
  listAllAdjustmentCases,
  listAdjustmentCasesDueForReview,
  transitionAdjustmentStatus,
  personHasActiveModules,
  recordAssessment,
  listAssessments,
  recordPanelDecision,
  getCurrentPanelDecision,
  hasApprovableDetermination,
  determinationRecorderId,
  ADJUSTMENT_STATUSES,
  ApprovalPreconditionError,
} from '../repositories/adjustment-case-repository.js';
import type { AdjustmentCase } from '../db/schema/adjustment.js';
import {
  createEvidence,
  listEvidence,
  findEvidence,
  softDeleteEvidence,
} from '../repositories/adjustment-case-evidence-repository.js';
import {
  createDisabilityCase,
  listCasesForPerson,
} from '../repositories/disability-case-repository.js';
import type { WellbeingTx } from '../db/client.js';
import {
  cancelUndeliveredRecords,
  correctUndeliveredPayload,
  enqueueHandoff,
  findHandoffForCase,
  handedOffTerms,
  listHandoffsForCase,
  liveCoreAdjustment,
  recordedAdjustmentId,
  createOffer,
  latestOffer,
  recordOfferResponse,
  releaseAwaitingHandoffs,
  cancelAwaitingHandoffs,
} from '../repositories/srs-handoff-repository.js';
import { addWorkingDays } from '../domain/working-days.js';
import { deemDueOffers } from '../srs/deemed-acceptance.js';
import { deliverPendingHandoffs, type HandoffDelivery } from '../srs/handoff-delivery.js';
import { appendAudit } from '../repositories/audit-log-repository.js';

/**
 * BL-240: why a rejection or closure ends the adjustment in the SRS: the
 * case reasons core accepts (ADR-034), less 'superseded', which only a
 * modified approval uses.
 */
const ENDING_REASONS = ['no-longer-needed', 'student-request', 'recorded-in-error'] as const;
type EndingReason = typeof ENDING_REASONS[number];
const EndingBody = Type.Object({ withdrawalReasonCode: Type.Optional(Type.Union(ENDING_REASONS.map((r) => Type.Literal(r)))) });

/** The outcome handed to the SRS: terms only, never narrative (ADR-017). */
function handoffPayload(
  tenantId: string,
  personId: string,
  caseId: string,
  caseTypeCode: string,
  body: { enrolmentId: string; adjustmentTypeCode?: string; scopeCode: string; recommendedAdjustment: string; validFrom: string; validTo?: string; amount?: { value: number; unitCode: string } },
): Record<string, unknown> {
  return {
    tenantId,
    personId,
    enrolmentId:           body.enrolmentId,
    adjustmentTypeCode:    body.adjustmentTypeCode?.trim(),
    caseTypeCode,
    scopeCode:             body.scopeCode,
    validFrom:             body.validFrom,
    recommendedAdjustment: body.recommendedAdjustment,
    sourceCaseId:          caseId,
    ...(body.validTo !== undefined ? { validTo: body.validTo } : {}),
    ...(body.amount  !== undefined ? { amount:  body.amount }  : {}),
  };
}

// ── Own-record authorization ────────────────────────────────────────────────
//
// Staff hold 'adjustment-case:read:all'/'adjustment-case:manage'/
// 'panel-decision:write' and may act on any case. A student only holds
// 'adjustment-case:read:own'/'adjustment-case:write:own' and may only act
// on a case whose personId is their own srsPersonId JWT claim — unlike
// most other SRS routes, that comparison can't be done against a URL
// :personId param here (routes are keyed by :caseId), so the case has to
// be loaded first.

// eslint-disable-next-line @typescript-eslint/require-await
async function assertCaseAccess(
  request: FastifyRequest,
  c: AdjustmentCase,
  opts: { ownPermission: Permission; allPermission: Permission },
): Promise<void> {
  const roles = request.user.roles;
  if (hasPermission(roles, opts.allPermission)) return;
  if (hasPermission(roles, opts.ownPermission) && c.personId === request.user.srsPersonId) return;
  throw Object.assign(new Error(`Role(s) ${roles.join(', ')} may not access this adjustment case`), { statusCode: 403 });
}

function assertOwnPersonOrAll(request: FastifyRequest, targetPersonId: string, ownPermission: Permission, allPermission: Permission): void {
  const roles = request.user.roles;
  if (hasPermission(roles, allPermission)) return;
  if (hasPermission(roles, ownPermission) && targetPersonId === request.user.srsPersonId) return;
  throw Object.assign(new Error(`Role(s) ${roles.join(', ')} may not access records for this person`), { statusCode: 403 });
}

/**
 * Reuse the person's current disability support case if they have one;
 * otherwise open a new interim referral. Used when an adjustment-case
 * create request doesn't supply the IDs directly (the student
 * self-service path — see the POST handler below).
 */
async function resolveDisabilityCaseForPerson(
  tx: WellbeingTx, tenantId: string, actorId: string, personId: string,
): Promise<{ wellbeingCaseId: string; disabilityCaseId: string }> {
  const existing = await listCasesForPerson(tx, tenantId, personId);
  const current  = existing.at(-1);
  if (current) {
    return { wellbeingCaseId: current.wellbeingCase.id, disabilityCaseId: current.disabilityCase.id };
  }
  return createDisabilityCase(tx, tenantId, actorId, { personId, supportTypeCode: 'interim' });
}

// ── Route plugin ──────────────────────────────────────────────────────────────

// eslint-disable-next-line @typescript-eslint/require-await
export async function adjustmentCaseRoutes(
  fastify: FastifyInstance,
  opts: { srsClient: SrsAdjustmentClient; deemedAfterWorkingDays?: number },
): Promise<void> {
  const { srsClient } = opts;
  const deemedAfterWorkingDays = opts.deemedAfterWorkingDays ?? 5;

  // ── POST /api/v1/adjustment-cases ─────────────────────────────────────────

  fastify.post<{
    Body: {
      wellbeingCaseId?:        string;
      disabilitySupportCaseId?: string;
      personId:                string;
      adjustmentTypeCode:      string;
      rationale?:              string;
      dsaEntitlementId?:       string;
    };
  }>('/api/v1/adjustment-cases', { schema: { tags: ['adjustment-cases'], summary: 'Open an adjustment case', body: Type.Object({ wellbeingCaseId: Type.Optional(Uuid), disabilitySupportCaseId: Type.Optional(Uuid), personId: Uuid, adjustmentTypeCode: Text, rationale: Type.Optional(Type.String()), dsaEntitlementId: Type.Optional(Uuid) }) } }, async (request, reply) => {
    const { tenantId } = request;
    const actorId      = request.user.sub;
    const body         = request.body;

    assertOwnPersonOrAll(request, body.personId, 'adjustment-case:write:own', 'adjustment-case:manage');

    const caseId = await withWellbeingTenantContext(
      request.server.wellbeingDb,
      tenantId,
      async (tx) => {
        // Staff creating a case on behalf of a student normally already
        // know the disability support case to attach it to. A student
        // requesting their own first adjustment typically doesn't have
        // one yet — resolve (reuse the current one, or open a new
        // interim referral) rather than requiring the caller to supply
        // opaque IDs they can't know.
        let wellbeingCaseId = body.wellbeingCaseId;
        let disabilitySupportCaseId = body.disabilitySupportCaseId;
        if (!wellbeingCaseId || !disabilitySupportCaseId) {
          const resolved = await resolveDisabilityCaseForPerson(tx, tenantId, actorId, body.personId);
          wellbeingCaseId = resolved.wellbeingCaseId;
          disabilitySupportCaseId = resolved.disabilityCaseId;
        }

        const id = await createAdjustmentCase(tx, tenantId, actorId, {
          wellbeingCaseId,
          disabilitySupportCaseId,
          personId:                body.personId,
          adjustmentTypeCode:      body.adjustmentTypeCode,
          ...(body.rationale       !== undefined ? { rationale:       body.rationale }       : {}),
          ...(body.dsaEntitlementId !== undefined ? { dsaEntitlementId: body.dsaEntitlementId } : {}),
        });

        await appendAudit(tx, {
          tenantId,
          actorId,
          actionCode:   'write',
          resourceType: 'disability-case',
          resourceId:   id,
          personId:     body.personId,
          context:      { action: 'create-adjustment', adjustmentTypeCode: body.adjustmentTypeCode },
        });

        return id;
      },
    );

    return reply.code(201).send({ id: caseId });
  });

  // ── GET /api/v1/adjustment-cases?personId=  (own/all)  ─────────────────────
  // ── GET /api/v1/adjustment-cases?statusCode=  (all — staff triage queue) ───
  //
  // personId omitted -> a cross-student queue, staff-only
  // (adjustment-case:read:all); a student without that permission must
  // supply their own personId (enforced by assertOwnPersonOrAll).

  fastify.get<{
    Querystring: { personId?: string; statusCode?: string };
  }>('/api/v1/adjustment-cases', { schema: { tags: ['adjustment-cases'], summary: 'List adjustment cases', querystring: Type.Object({ personId: Type.Optional(Uuid), statusCode: Type.Optional(Type.String()) }) } }, async (request, reply) => {
    const { tenantId } = request;
    const { personId, statusCode } = request.query;

    if (!personId) {
      if (!hasPermission(request.user.roles, 'adjustment-case:read:all')) {
        return sendProblem(reply, 400, 'personId query parameter is required');
      }
      const cases = await withWellbeingTenantContext(
        request.server.wellbeingDb,
        tenantId,
        (tx) => listAllAdjustmentCases(tx, tenantId, statusCode),
      );
      return reply.send({ items: cases, total: cases.length });
    }

    assertOwnPersonOrAll(request, personId, 'adjustment-case:read:own', 'adjustment-case:read:all');

    const cases = await withWellbeingTenantContext(
      request.server.wellbeingDb,
      tenantId,
      (tx) => listAdjustmentCasesForPerson(tx, tenantId, personId),
    );

    return reply.send({ items: cases, total: cases.length });
  });

  // ── GET /api/v1/adjustment-cases/due-for-review?withinDays= ──────────────
  //
  // BL-240: approved adjustments whose review date falls within the window
  // (default 30 days, overdue included), soonest first.

  fastify.get<{
    Querystring: { withinDays?: number };
  }>('/api/v1/adjustment-cases/due-for-review', {
    schema: { tags: ['adjustment-cases'], summary: 'List adjustments due for review', querystring: Type.Object({ withinDays: Type.Optional(Type.Integer({ minimum: 0, maximum: 366 })) }) },
    preHandler: [requirePermission('adjustment-case:read:all')],
  }, async (request, reply) => {
    const { tenantId } = request;
    const by = new Date(Date.now() + (request.query.withinDays ?? 30) * 86_400_000).toISOString().slice(0, 10);
    const cases = await withWellbeingTenantContext(request.server.wellbeingDb, tenantId, (tx) => listAdjustmentCasesDueForReview(tx, tenantId, by));
    return reply.send({ items: cases, total: cases.length });
  });

  // ── GET /api/v1/adjustment-cases/:caseId ─────────────────────────────────

  fastify.get<{
    Params: { caseId: string };
  }>('/api/v1/adjustment-cases/:caseId', { schema: { tags: ['adjustment-cases'], summary: 'Get an adjustment case', params: idParams('caseId') } }, async (request, reply) => {
    const { tenantId } = request;
    const actorId      = request.user.sub;
    const { caseId }   = request.params;

    const result = await withWellbeingTenantContext(
      request.server.wellbeingDb,
      tenantId,
      async (tx) => {
        const c = await findCurrentAdjustmentCase(tx, tenantId, caseId);
        if (!c) return null;

        await assertCaseAccess(request, c, { ownPermission: 'adjustment-case:read:own', allPermission: 'adjustment-case:read:all' });

        const [assessments, panelDecision, handoff, evidence, offer] = await Promise.all([
          listAssessments(tx, tenantId, caseId),
          getCurrentPanelDecision(tx, tenantId, caseId),
          findHandoffForCase(tx, caseId),
          listEvidence(tx, tenantId, caseId),
          latestOffer(tx, caseId),
        ]);

        await appendAudit(tx, {
          tenantId,
          actorId,
          actionCode:   'read',
          resourceType: 'disability-case',
          resourceId:   caseId,
          personId:     c.personId,
          context:      { action: 'read-adjustment' },
        });

        return { c, assessments, panelDecision, handoff, evidence, offer };
      },
    );

    if (!result) {
      return sendProblem(reply, 404, 'Adjustment case not found');
    }

    return reply.send({
      ...result.c,
      assessments:      result.assessments,
      panelDecision:    result.panelDecision,
      srsHandoffStatus: result.handoff?.statusCode ?? null,
      evidence:         result.evidence,
      offer:            result.offer ? offerView(result.offer) : null,
    });
  });

  // ── POST /api/v1/adjustment-cases/:caseId/start-assessment ────────────────
  //
  // referral_received|assessment_pending -> under_assessment. Manual action;
  // no other trigger naturally produces this transition.

  fastify.post<{
    Params: { caseId: string };
  }>('/api/v1/adjustment-cases/:caseId/start-assessment', {
    schema: { tags: ['adjustment-cases'], summary: 'Start the assessment', params: idParams('caseId') },
    preHandler: [requirePermission('adjustment-case:assess')],
  }, async (request, reply) => {
    const { tenantId } = request;
    const actorId      = request.user.sub;
    const { caseId }   = request.params;

    await withWellbeingTenantContext(
      request.server.wellbeingDb,
      tenantId,
      (tx) => transitionAdjustmentStatus(tx, tenantId, caseId, 'under_assessment', actorId),
    );

    return reply.code(204).send();
  });

  // ── POST /api/v1/adjustment-cases/:caseId/request-review ──────────────────
  //
  // Reopens an approved/rejected case for review.

  // BL-241 (pre-review F8, BP-04-004 A2.1): the student may ask for a review
  // of their own case, with a reason; staff may too. Any adjustment already
  // in the SRS stays in force while it is reviewed.
  fastify.post<{
    Params: { caseId: string };
    Body:   { reason?: string } | undefined;
  }>('/api/v1/adjustment-cases/:caseId/request-review', {
    // The body is optional (staff may send none), so it is checked here, not by a schema.
    schema: { tags: ['adjustment-cases'], summary: 'Request a review', params: idParams('caseId') },
  }, async (request, reply) => {
    const { tenantId } = request;
    const actorId      = request.user.sub;
    const { caseId }   = request.params;
    const raw          = (request.body as { reason?: unknown } | undefined)?.reason;
    if (raw !== undefined && (typeof raw !== 'string' || raw.length > 2000)) return sendProblem(reply, 400, 'reason must be text of at most 2000 characters');
    const reason       = typeof raw === 'string' ? raw.trim() : undefined;

    await withWellbeingTenantContext(
      request.server.wellbeingDb,
      tenantId,
      async (tx) => {
        const c = await findCurrentAdjustmentCase(tx, tenantId, caseId);
        if (!c) throw Object.assign(new Error('Adjustment case not found'), { statusCode: 404 });
        await assertCaseAccess(request, c, { ownPermission: 'adjustment-case:write:own', allPermission: 'adjustment-case:manage' });
        const byStudent = !hasPermission(request.user.roles, 'adjustment-case:manage');
        if (byStudent && !reason) {
          throw Object.assign(new Error('Say what you would like reviewed'), { statusCode: 422 });
        }
        // The reason is the student's own words: kept on the case (scrubbed with
        // its rationale at disposal), never in the audit context.
        await transitionAdjustmentStatus(tx, tenantId, caseId, 'under_review', actorId,
          reason ? { rationale: `${c.rationale ? `${c.rationale}\n\n` : ''}Review requested: ${reason}` } : undefined);
        await appendAudit(tx, {
          tenantId, actorId, actionCode: 'write', resourceType: 'disability-case', resourceId: caseId, personId: c.personId,
          context: { action: 'request-review', requestedBy: byStudent ? 'student' : 'staff' },
        });
      },
    );

    return reply.code(204).send();
  });

  // ── POST /api/v1/adjustment-offers/deem-due ────────────────────────────────
  //
  // BL-241 (SME-43): deem accepted the offers whose period to decline has
  // passed. Run on a schedule by the institution (as retention is), or by staff.

  fastify.post('/api/v1/adjustment-offers/deem-due', {
    schema: { tags: ['adjustment-cases'], summary: 'Deem accepted the adjustments not declined in time' },
    preHandler: [requirePermission('adjustment-case:manage')],
  }, async (request, reply) => {
    const today = new Date().toISOString().slice(0, 10);
    const result = await withWellbeingTenantContext(request.server.wellbeingDb, request.tenantId, (tx) => deemDueOffers(tx, request.tenantId, today));
    return reply.send(result);
  });

  // ── POST /api/v1/adjustment-cases/:caseId/offer-response ──────────────────
  //
  // BL-241 (SME-43): the student accepts or declines the adjustment offered.
  // Accepting records their agreement to share its type and scope with the
  // teams the SRS sends it to, and releases a hand-off held for it. Declining
  // an offer not yet sent cancels it (any earlier adjustment stays); declining
  // one already sent withdraws it from the SRS at the student's request.

  fastify.post<{
    Params: { caseId: string };
    Body:   { response: 'accept' | 'decline'; shareAgreed?: boolean };
  }>('/api/v1/adjustment-cases/:caseId/offer-response', {
    schema: {
      tags: ['adjustment-cases'], summary: 'Accept or decline the adjustment offered', params: idParams('caseId'),
      body: Type.Object({ response: Type.Union([Type.Literal('accept'), Type.Literal('decline')]), shareAgreed: Type.Optional(Type.Boolean()) }),
    },
  }, async (request, reply) => {
    const { tenantId } = request;
    const actorId      = request.user.sub;
    const { caseId }   = request.params;
    const { response, shareAgreed } = request.body;

    const outcome = await withWellbeingTenantContext(request.server.wellbeingDb, tenantId, async (tx) => {
      const c = await findCurrentAdjustmentCase(tx, tenantId, caseId);
      if (!c) throw Object.assign(new Error('Adjustment case not found'), { statusCode: 404 });
      // The student's own decision: staff do not answer for them.
      if (c.personId !== request.user.srsPersonId || !hasPermission(request.user.roles, 'adjustment-case:write:own')) {
        throw Object.assign(new Error('Only the student can accept or decline their adjustment'), { statusCode: 403 });
      }
      const offer = await latestOffer(tx, caseId);
      if (!offer || offer.responseCode !== null || c.statusCode !== 'approved') {
        throw Object.assign(new Error('There is no adjustment waiting for your answer'), { statusCode: 409 });
      }
      if (response === 'accept') {
        if (shareAgreed !== true) {
          throw Object.assign(new Error('To accept, agree that the adjustment\'s type and scope are shared with the teams who put it in place'), { statusCode: 422 });
        }
        await recordOfferResponse(tx, offer.id, 'accepted', actorId, true);
        await releaseAwaitingHandoffs(tx, caseId);
      } else {
        await recordOfferResponse(tx, offer.id, 'declined', actorId, null);
        const cancelled = await cancelAwaitingHandoffs(tx, caseId, offer.recordOutboxId);
        // Already in the SRS (a type sent at once): withdraw it at the student's request.
        const live = cancelled > 0 ? null : await liveCoreAdjustment(tx, caseId);
        if (live && live.outboxId === offer.recordOutboxId) {
          await enqueueHandoff(tx, tenantId, caseId, c.personId, {}, {
            kind: 'withdraw', idempotencyKey: `adj-withdraw-${caseId}-${live.adjustmentId}`,
            targetAdjustmentId: live.adjustmentId, withdrawalReasonCode: 'student-request',
          });
        }
      }
      await appendAudit(tx, {
        tenantId, actorId, actionCode: 'write', resourceType: 'disability-case', resourceId: caseId, personId: c.personId,
        context: { action: 'offer-response', response, assessmentAffecting: offer.assessmentAffecting },
      });
      return { response };
    });

    const delivery = await deliverPendingHandoffs(request.server.wellbeingDb, srsClient, tenantId, caseId, actorId);
    if (delivery.status === 'failed') {
      // The answer is recorded; the SRS is told when the hand-off is retried.
      return reply.code(202).send({ status: outcome.response === 'accept' ? 'accepted' : 'declined', delivery: 'pending' });
    }
    return reply.code(200).send({ status: outcome.response === 'accept' ? 'accepted' : 'declined', delivery: delivery.status });
  });

  // ── POST /api/v1/adjustment-cases/:caseId/close ────────────────────────────

  // BL-240: closing a case whose adjustment reached the SRS withdraws it
  // there (no-longer-needed unless the body says the student asked); an
  // approval never delivered is cancelled. 204 when nothing went to the SRS.
  // The reason is a query parameter: close takes no body.
  fastify.post<{
    Params:      { caseId: string };
    Querystring: { withdrawalReasonCode?: EndingReason };
  }>('/api/v1/adjustment-cases/:caseId/close', {
    schema: { tags: ['adjustment-cases'], summary: 'Close the case, withdrawing its adjustment in the SRS', params: idParams('caseId'), querystring: EndingBody },
    preHandler: [requirePermission('adjustment-case:manage')],
  }, async (request, reply) => endCase(request, reply, 'closed', { ...(request.query.withdrawalReasonCode ? { withdrawalReasonCode: request.query.withdrawalReasonCode } : {}) }));

  // ── PATCH /api/v1/adjustment-cases/:caseId/status-correction ──────────────
  //
  // Administrative correction only — bypasses the state-machine check, but
  // requires an explicit reason and the same 'manage' permission as every
  // other write action, and is audited distinctly from a normal transition
  // so a correction is never mistaken for ordinary case progression.

  // BL-239: its own permission; a known status only; never 'approved' (which
  // needs a determination and the hand-off); and someone other than whoever
  // set the status being corrected.
  fastify.patch<{
    Params: { caseId: string };
    Body:   { statusCode: string; reason: string };
  }>('/api/v1/adjustment-cases/:caseId/status-correction', {
    schema: { tags: ['adjustment-cases'], summary: 'Correct the status', params: idParams('caseId'), body: Type.Object({ statusCode: Text, reason: Text }) },
    preHandler: [requirePermission('adjustment-case:correct-status')],
  }, async (request, reply) => {
    const { tenantId } = request;
    const actorId      = request.user.sub;
    const { caseId }   = request.params;
    const { statusCode, reason } = request.body;

    await withWellbeingTenantContext(
      request.server.wellbeingDb,
      tenantId,
      async (tx) => {
        const c = await findCurrentAdjustmentCase(tx, tenantId, caseId);
        if (!c) throw Object.assign(new Error('Adjustment case not found'), { statusCode: 404 });
        if (!(ADJUSTMENT_STATUSES as readonly string[]).includes(statusCode)) {
          throw Object.assign(new Error(`Unknown status '${statusCode}'`), { statusCode: 422 });
        }
        if (statusCode === 'approved') {
          throw Object.assign(new Error('A case is approved only through approval, which needs a determination and sends the hand-off'), { statusCode: 422 });
        }
        if (c.actorId === actorId) {
          throw Object.assign(new Error('You set the status being corrected, so someone else must correct it'), {
            statusCode: 403, problemType: 'https://srs.example.com/errors/separation-of-duties',
          });
        }

        await transitionAdjustmentStatus(tx, tenantId, caseId, statusCode, actorId, undefined, { skipValidation: true });

        await appendAudit(tx, {
          tenantId,
          actorId,
          actionCode:   'write',
          resourceType: 'disability-case',
          resourceId:   caseId,
          personId:     c.personId,
          context:      { action: 'status-correction', from: c.statusCode, to: statusCode, reason },
        });
      },
    );

    return reply.code(204).send();
  });

  // ── POST /api/v1/adjustment-cases/:caseId/assessments ─────────────────────
  //
  // Recording an assessment also progresses the case: a conclusive outcome
  // (recommended/not-recommended) advances it to determination_made;
  // referred-to-panel escalates it directly to under_review, same
  // destination as a panel decision itself (the assessor is flagging the
  // need for one, not yet recording one).

  fastify.post<{
    Params: { caseId: string };
    Body: {
      assessedAt:        string;
      outcomeCode:       string;
      findings?:         string;
      recommendedAction?: string;
    };
  }>('/api/v1/adjustment-cases/:caseId/assessments', {
    schema: { tags: ['adjustment-cases'], summary: 'Record an assessment (the assessor is the signed-in user)', params: idParams('caseId'), body: Type.Object({ assessedAt: DateText, outcomeCode: Text, findings: Type.Optional(Type.String()), recommendedAction: Type.Optional(Type.String()) }) },
    preHandler: [requirePermission('adjustment-case:assess')],
  }, async (request, reply) => {
    const { tenantId } = request;
    const actorId      = request.user.sub;
    const { caseId }   = request.params;
    const body         = request.body;

    if (actorFieldSent(body, 'assessorId')) return refuseActorField(reply, 'assessorId');

    const assessmentId = await withWellbeingTenantContext(
      request.server.wellbeingDb,
      tenantId,
      async (tx) => {
        const c = await findCurrentAdjustmentCase(tx, tenantId, caseId);
        if (!c) {
          throw Object.assign(new Error('Adjustment case not found'), { statusCode: 404 });
        }

        const id = await recordAssessment(tx, tenantId, {
          adjustmentCaseId:  caseId,
          assessorId:        actorId,
          assessedAt:        new Date(body.assessedAt),
          outcomeCode:       body.outcomeCode,
          ...(body.findings          !== undefined ? { findings:          body.findings }          : {}),
          ...(body.recommendedAction !== undefined ? { recommendedAction: body.recommendedAction } : {}),
        });

        if (body.outcomeCode === 'recommended' || body.outcomeCode === 'not-recommended') {
          await transitionAdjustmentStatus(tx, tenantId, caseId, 'determination_made', actorId);
        } else if (body.outcomeCode === 'referred-to-panel') {
          await transitionAdjustmentStatus(tx, tenantId, caseId, 'under_review', actorId);
        }

        await appendAudit(tx, {
          tenantId,
          actorId,
          actionCode:   'write',
          resourceType: 'disability-case',
          resourceId:   id,
          personId:     c.personId,
          context:      { action: 'record-assessment', outcomeCode: body.outcomeCode },
        });

        return id;
      },
    );

    return reply.code(201).send({ id: assessmentId });
  });

  // ── POST /api/v1/adjustment-cases/:caseId/panel-decisions ─────────────────

  fastify.post<{
    Params: { caseId: string };
    Body: {
      panelDate:         string;
      decisionCode:      string;
      decisionRationale?: string;
    };
  }>('/api/v1/adjustment-cases/:caseId/panel-decisions', {
    schema: { tags: ['adjustment-cases'], summary: 'Record a panel decision (the chair is the signed-in user)', params: idParams('caseId'), body: Type.Object({ panelDate: DateText, decisionCode: Text, decisionRationale: Type.Optional(Type.String()) }) },
    preHandler: [requirePermission('panel-decision:write')],
  }, async (request, reply) => {
    const { tenantId } = request;
    const actorId      = request.user.sub;
    const { caseId }   = request.params;
    const body         = request.body;

    if (actorFieldSent(body, 'panelChairId')) return refuseActorField(reply, 'panelChairId');

    const decisionId = await withWellbeingTenantContext(
      request.server.wellbeingDb,
      tenantId,
      async (tx) => {
        const c = await findCurrentAdjustmentCase(tx, tenantId, caseId);
        if (!c) {
          throw Object.assign(new Error('Adjustment case not found'), { statusCode: 404 });
        }

        const id = await recordPanelDecision(tx, tenantId, {
          adjustmentCaseId:  caseId,
          panelChairId:      actorId,
          panelDate:         new Date(body.panelDate),
          decisionCode:      body.decisionCode,
          ...(body.decisionRationale !== undefined ? { decisionRationale: body.decisionRationale } : {}),
        });

        // Transition case to under_review if not already there
        if (c.statusCode !== 'under_review') {
          await transitionAdjustmentStatus(tx, tenantId, caseId, 'under_review', actorId);
        }

        await appendAudit(tx, {
          tenantId,
          actorId,
          actionCode:   'write',
          resourceType: 'disability-case',
          resourceId:   caseId,
          personId:     c.personId,
          context:      { action: 'record-panel-decision', decisionCode: body.decisionCode },
        });

        return id;
      },
    );

    return reply.code(201).send({ id: decisionId });
  });

  // ── POST /api/v1/adjustment-cases/:caseId/approve ─────────────────────────
  //
  // Atomically transitions case to 'approved' and enqueues the SRS hand-off,
  // then attempts delivery once the transaction has committed.
  //
  // Precondition: approval requires either a recommending needs assessment
  // or an upheld/modified panel decision — referral information alone is
  // not sufficient (hasApprovableDetermination).
  //
  // adjustmentTypeCode is the SRS adjustment type being approved (a code in
  // the SRS adjustment-type-code value set, e.g. extra-time), chosen by the
  // approver. It is NOT the case's own type (exam-time, venue, ...): that is a
  // category of need in this module, one case can lead to different
  // provisions, and the SRS rejects codes outside its value set.
  //
  // BL-240 (ADR-034 item 4): each approval is its own hand-off.
  // - Repeating it on an approved case retries delivery; an outcome the SRS
  //   has not received yet takes any corrected terms from the body.
  // - Approving after a review with the same terms confirms the adjustment
  //   already in the SRS: nothing is sent, the review date moves.
  // - Approving with changed terms records the replacement, then withdraws
  //   the old adjustment as superseded, in that order.

  fastify.post<{
    Params: { caseId: string };
    Body: {
      enrolmentId:           string;
      adjustmentTypeCode?:   string;
      scopeCode:             string;
      recommendedAdjustment: string;
      validFrom:             string;
      validTo?:              string;
      /** Structured amount passed to the SRS, e.g. { value: 25,
       * unitCode: 'percent-of-duration' } for 25% extra time. Target systems
       * such as a VLE need it to compute per-assessment values. */
      amount?:               { value: number; unitCode: string };
      /** BL-240: when the adjustment is next reviewed (A1.1). */
      reviewDate?:           string;
      forceApprove?:         boolean;
    };
  }>('/api/v1/adjustment-cases/:caseId/approve', {
    schema: { tags: ['adjustment-cases'], summary: 'Approve and hand off to the SRS', params: idParams('caseId'), body: Type.Object({ enrolmentId: Uuid, adjustmentTypeCode: Type.Optional(Type.String()), scopeCode: Text, recommendedAdjustment: Text, validFrom: DateText, validTo: Type.Optional(Type.String()), amount: Type.Optional(Type.Object({ value: Type.Number(), unitCode: Text })), reviewDate: Type.Optional(DateText), forceApprove: Type.Optional(Type.Boolean()) }) },
    preHandler: [requirePermission('panel-decision:write')],
  }, async (request, reply) => {
    const { tenantId } = request;
    const actorId      = request.user.sub;
    const { caseId }   = request.params;
    const body         = request.body;

    // The outcome sent to the SRS is the minimum an assessment needs (type,
    // scope, amount, dates, case link), never narrative: core readers include
    // registry and integrations, and a note is where a diagnosis ends up
    // (ADR-017, BL-243). Refused, not ignored, so an old caller fails loudly.
    if (typeof request.body === 'object' && request.body !== null && 'notes' in request.body) {
      return sendProblem(reply, 400, 'notes is not accepted: the outcome sent to the SRS carries no free text. Record the narrative on the case.', { title: 'Free text not handed off' });
    }
    if (body.reviewDate !== undefined && body.reviewDate < body.validFrom.slice(0, 10)) {
      return sendProblem(reply, 422, 'reviewDate falls before the adjustment starts');
    }

    // BL-241 (SME-43): an assessment-affecting type waits for the student's
    // acceptance. If the SRS cannot be asked it waits too, so nothing that
    // changes how a student is assessed is sent without their consent; a type
    // the SRS does not have is sent at once, for its refusal to be shown.
    const typeCode = body.adjustmentTypeCode?.trim();
    const classified = typeCode ? await srsClient.isAssessmentAffecting(tenantId, typeCode) : null;
    const assessmentAffecting = classified === 'unknown-type' ? false : (classified ?? true);
    let awaitingAcceptance = false;

    // ── Phase 1: DB — validate, transition, enqueue (atomic) ──────────────

    // 'sent' when the SRS already holds this outcome: nothing to deliver.
    let alreadySent: string | null = null;

    await withWellbeingTenantContext(
      request.server.wellbeingDb,
      tenantId,
      async (tx) => {
        const c = await findCurrentAdjustmentCase(tx, tenantId, caseId);
        if (!c) {
          throw Object.assign(new Error('Adjustment case not found'), { statusCode: 404 });
        }
        const personId = c.personId;
        const latest = await findHandoffForCase(tx, caseId);

        // A repeat of the approval that stands: idempotent. Checked before
        // the determination precondition so a retried/duplicate approve
        // call on an already-approved case still short-circuits cleanly.
        if (c.statusCode === 'approved' && latest && latest.statusCode !== 'cancelled') {
          if (latest.statusCode === 'sent') { alreadySent = recordedAdjustmentId(latest) ?? ''; return; }
          // Not received by the SRS yet, so the terms may still be corrected
          // (a code it refused, say); a missing type keeps the stored one.
          await correctUndeliveredPayload(tx, latest.id, {
            ...latest.payload,
            ...handoffPayload(tenantId, personId, caseId, c.adjustmentTypeCode, body),
            adjustmentTypeCode: body.adjustmentTypeCode?.trim() || latest.payload['adjustmentTypeCode'],
          });
          return;
        }

        if (!body.adjustmentTypeCode?.trim()) {
          throw Object.assign(
            new Error('adjustmentTypeCode is required: the SRS adjustment type being approved (e.g. extra-time), not the case type'),
            { statusCode: 422 },
          );
        }

        if (!await hasApprovableDetermination(tx, tenantId, caseId)) {
          throw Object.assign(new ApprovalPreconditionError(), { statusCode: 409 });
        }

        // BL-237, BL-492 (P-22): whoever recorded the deciding assessment, or the
        // governing panel decision, does not also approve it.
        const recorder = await determinationRecorderId(tx, tenantId, caseId);
        if (recorder?.recorderId === actorId) {
          throw Object.assign(new Error(`You recorded the ${recorder.kind === 'panel' ? 'panel decision' : 'assessment'} this approval rests on, so someone else must approve it`), {
            statusCode: 403, problemType: 'https://srs.example.com/errors/separation-of-duties',
          });
        }

        // Validate module registrations unless caller opts out
        if (!body.forceApprove) {
          const hasModules = await personHasActiveModules(tx, tenantId, personId);
          if (!hasModules) {
            throw Object.assign(
              new Error('Person has no active module registrations in SRS projection. Use forceApprove:true to override.'),
              { statusCode: 422 },
            );
          }
        }

        const payload = handoffPayload(tenantId, personId, caseId, c.adjustmentTypeCode, body);
        const live = await liveCoreAdjustment(tx, caseId);
        const liveRecord = live ? (await listHandoffsForCase(tx, caseId)).find((r) => r.id === live.outboxId) : undefined;
        const confirmsLive = !!liveRecord && handedOffTerms(liveRecord.payload) === handedOffTerms(payload);

        // Transition to approved (bitemporal)
        await transitionAdjustmentStatus(tx, tenantId, caseId, 'approved', actorId, {
          recommendedAdjustment: body.recommendedAdjustment,
          reviewDate: body.reviewDate ?? null,
          ...(confirmsLive ? { srsApplicationRef: live!.adjustmentId } : {}),
        });

        if (confirmsLive) {
          alreadySent = live!.adjustmentId;
        } else {
          // An earlier approval the SRS never received is replaced, not sent.
          await cancelUndeliveredRecords(tx, caseId);
          const records = (await listHandoffsForCase(tx, caseId)).filter((r) => r.handoffKindCode === 'record').length;
          const recordId = await enqueueHandoff(tx, tenantId, caseId, personId, payload, {
            idempotencyKey: records === 0 ? `adj-handoff-${caseId}` : `adj-handoff-${caseId}-r${records + 1}`,
            awaitingAcceptance: assessmentAffecting,
          });
          if (live) {
            // The adjustment it replaces stays until the new one is accepted.
            await enqueueHandoff(tx, tenantId, caseId, personId, {}, {
              kind: 'withdraw',
              idempotencyKey: `adj-withdraw-${caseId}-${live.adjustmentId}`,
              targetAdjustmentId: live.adjustmentId,
              withdrawalReasonCode: 'superseded',
              replacementOutboxId: recordId,
              awaitingAcceptance: assessmentAffecting,
            });
          }
          await createOffer(tx, {
            tenantId, adjustmentCaseId: caseId, personId, recordOutboxId: recordId,
            adjustmentTypeCode: String(payload['adjustmentTypeCode']), assessmentAffecting,
            respondBy: assessmentAffecting ? null : addWorkingDays(new Date().toISOString().slice(0, 10), deemedAfterWorkingDays),
          });
          awaitingAcceptance = assessmentAffecting;
        }

        await appendAudit(tx, {
          tenantId,
          actorId,
          actionCode:   'write',
          resourceType: 'disability-case',
          resourceId:   caseId,
          personId,
          context:      { action: 'approve', scopeCode: body.scopeCode, ...(live ? { reviewOutcome: confirmsLive ? 'confirmed' : 'modified' } : {}) },
        });
      },
    );

    if (alreadySent !== null) {
      return reply.code(200).send({ status: 'already_sent', adjustmentId: alreadySent || null });
    }
    if (awaitingAcceptance) {
      return reply.code(202).send({ status: 'awaiting_acceptance', adjustmentId: null });
    }

    // ── Phase 2: SRS HTTP calls (outside the DB transaction) ──────────────
    //
    // Each outbox row's idempotency key is already committed. Even if this
    // process crashes here, a retry finds the undelivered rows and sends
    // them, in order, without duplicating any.
    return sendDelivery(request, reply, await deliverPendingHandoffs(request.server.wellbeingDb, srsClient, tenantId, caseId, actorId));
  });

  // ── POST /api/v1/adjustment-cases/:caseId/handoffs/delivery ───────────────
  //
  // BL-240: send whatever of this case has not reached the SRS yet (an
  // approval, or the withdrawal a review, rejection or closure queued).

  fastify.post<{
    Params: { caseId: string };
  }>('/api/v1/adjustment-cases/:caseId/handoffs/delivery', {
    schema: { tags: ['adjustment-cases'], summary: 'Retry sending the case to the SRS', params: idParams('caseId') },
    preHandler: [requirePermission('panel-decision:write')],
  }, async (request, reply) => {
    const { tenantId } = request;
    const { caseId }   = request.params;
    const c = await withWellbeingTenantContext(request.server.wellbeingDb, tenantId, (tx) => findCurrentAdjustmentCase(tx, tenantId, caseId));
    if (!c) return sendProblem(reply, 404, 'Adjustment case not found');
    return sendDelivery(request, reply, await deliverPendingHandoffs(request.server.wellbeingDb, srsClient, tenantId, caseId, request.user.sub));
  });

  // ── POST /api/v1/adjustment-cases/:caseId/reject ──────────────────────────
  //
  // BL-240: a review that rejects an approved adjustment withdraws it in the
  // SRS (no-longer-needed unless the body gives student-request or
  // recorded-in-error).

  fastify.post<{
    Params: { caseId: string };
    Body:   { rationale: string; withdrawalReasonCode?: EndingReason };
  }>('/api/v1/adjustment-cases/:caseId/reject', {
    schema: { tags: ['adjustment-cases'], summary: 'Reject the case, withdrawing any adjustment it put in the SRS', params: idParams('caseId'), body: Type.Composite([Type.Object({ rationale: Text }), EndingBody]) },
    preHandler: [requirePermission('panel-decision:write')],
  }, async (request, reply) => endCase(request, reply, 'rejected', {
    rationale: request.body.rationale,
    ...(request.body.withdrawalReasonCode ? { withdrawalReasonCode: request.body.withdrawalReasonCode } : {}),
  }));

  // ── Shared: end a case's adjustment, and report delivery ───────────────────

  async function endCase(
    request: FastifyRequest<{ Params: { caseId: string } }>,
    reply: FastifyReply,
    to: 'rejected' | 'closed',
    opts: { rationale?: string; withdrawalReasonCode?: EndingReason },
  ) {
    const { tenantId } = request;
    const actorId      = request.user.sub;
    const { caseId }   = request.params;

    const withdrawing = await withWellbeingTenantContext(
      request.server.wellbeingDb,
      tenantId,
      async (tx) => {
        const c = await findCurrentAdjustmentCase(tx, tenantId, caseId);
        if (!c) {
          throw Object.assign(new Error('Adjustment case not found'), { statusCode: 404 });
        }
        await transitionAdjustmentStatus(tx, tenantId, caseId, to, actorId, opts.rationale !== undefined ? { rationale: opts.rationale } : undefined);
        await cancelUndeliveredRecords(tx, caseId);
        const live = await liveCoreAdjustment(tx, caseId);
        if (!live) return false;
        const reason = opts.withdrawalReasonCode ?? 'no-longer-needed';
        await enqueueHandoff(tx, tenantId, caseId, c.personId, {}, {
          kind: 'withdraw',
          idempotencyKey: `adj-withdraw-${caseId}-${live.adjustmentId}`,
          targetAdjustmentId: live.adjustmentId,
          withdrawalReasonCode: reason,
        });
        await appendAudit(tx, {
          tenantId, actorId, actionCode: 'write', resourceType: 'disability-case', resourceId: caseId, personId: c.personId,
          context: { action: 'withdraw-adjustment', to, withdrawalReasonCode: reason },
        });
        return true;
      },
    );

    if (!withdrawing) return reply.code(204).send();
    return sendDelivery(request, reply, await deliverPendingHandoffs(request.server.wellbeingDb, srsClient, tenantId, caseId, actorId));
  }

  function sendDelivery(request: FastifyRequest, reply: FastifyReply, delivery: HandoffDelivery) {
    if (delivery.status === 'delivered') {
      return reply.code(202).send({ status: 'submitted', adjustmentId: delivery.adjustmentId });
    }
    // The SRS refused the request itself (e.g. a code outside its value
    // sets, or an amount the type does not take). Retrying the same body
    // cannot succeed, so say so: correct it and approve again.
    if (delivery.status === 'rejected') {
      // detail carries the SRS's own explanation; error the summary.
      return reply.code(422).type('application/problem+json').send({
        ...problem(422, delivery.detail, request.url),
        error:     'The SRS rejected this adjustment — correct it and approve again',
        srsStatus: delivery.srsStatus,
      });
    }
    return sendProblem(reply, 502, 'SRS handoff failed — will be retried', { cause: delivery.error });
  }

  // ── Evidence ────────────────────────────────────────────────────────────────
  //
  // The document adapter's own queries are RLS-tenant-scoped just like
  // every other table here (see packages/documents' migration) — it must
  // therefore run against the SAME transaction as the rest of a request's
  // reads/writes, not a connection opened outside withWellbeingTenantContext.
  // A previous version of this code called the (constructor-injected)
  // adapter outside the transaction; that only worked in tests because the
  // test database role happens to bypass RLS (superuser), masking what
  // would be a hard failure — or worse, a silent tenant-isolation gap — in
  // production. Fixed by constructing the adapter fresh from `tx` each time.

  fastify.post(
    '/api/v1/adjustment-cases/:caseId/evidence',
    { schema: { tags: ['adjustment-cases'], summary: 'Upload evidence (multipart: file, evidenceTypeCode)', consumes: ['multipart/form-data'], params: idParams('caseId') } }, async (request: FastifyRequest<{ Params: { caseId: string } }>, reply: FastifyReply) => {
      const { tenantId } = request;
      const actorId      = request.user.sub;
      const { caseId }   = request.params;

      const file = await request.file();
      if (!file) return sendProblem(reply, 400, 'multipart file field is required');
      const evidenceTypeCode = (file.fields['evidenceTypeCode'] as { value?: string } | undefined)?.value ?? 'other';
      const content = await file.toBuffer();

      // ADR-030: check access, scan with no transaction open, then re-check and write.
      const caseFor = async (tx: Parameters<Parameters<typeof withWellbeingTenantContext>[2]>[0]) => {
        const c = await findCurrentAdjustmentCase(tx, tenantId, caseId);
        if (!c) throw Object.assign(new Error('Adjustment case not found'), { statusCode: 404 });
        await assertCaseAccess(request, c, { ownPermission: 'adjustment-case:write:own', allPermission: 'adjustment-case:manage' });
        return c;
      };
      await withWellbeingTenantContext(request.server.wellbeingDb, tenantId, caseFor);
      const scanned = await request.server.documentStore.scanUpload({
        tenantId, ownerService: 'wellbeing', ownerRef: caseId, filename: file.filename, mimeType: file.mimetype, content, actorId,
      });

      {
        const evidenceId = await withWellbeingTenantContext(
          request.server.wellbeingDb,
          tenantId,
          async (tx) => {
            const c = await caseFor(tx);
            const stored = await request.server.documentStore.adapter(tx).store(scanned);

            const id = await createEvidence(tx, tenantId, {
              adjustmentCaseId: caseId,
              documentId:       stored.documentId,
              evidenceTypeCode,
              uploadedBy:       actorId,
            });

            await appendAudit(tx, {
              tenantId, actorId, actionCode: 'write', resourceType: 'disability-case',
              resourceId: caseId, personId: c.personId,
              context: { action: 'upload-evidence', evidenceTypeCode },
            });

            return { id, documentId: stored.documentId, checksumSha256: stored.checksumSha256 };
          },
        );

        return reply.code(201).send(evidenceId);
      }
    },
  );

  fastify.get<{
    Params: { caseId: string; evidenceId: string };
  }>('/api/v1/adjustment-cases/:caseId/evidence/:evidenceId', { schema: { tags: ['adjustment-cases'], summary: 'Download evidence', params: idParams('caseId', 'evidenceId') } }, async (request, reply) => {
    const { tenantId } = request;
    const actorId      = request.user.sub;
    const { caseId, evidenceId } = request.params;

    let doc: RetrievedDocument;
    try {
      doc = await withWellbeingTenantContext(
        request.server.wellbeingDb,
        tenantId,
        async (tx) => {
          const c = await findCurrentAdjustmentCase(tx, tenantId, caseId);
          if (!c) throw Object.assign(new Error('Adjustment case not found'), { statusCode: 404 });
          await assertCaseAccess(request, c, { ownPermission: 'adjustment-case:read:own', allPermission: 'adjustment-case:read:all' });

          const evidence = await findEvidence(tx, tenantId, caseId, evidenceId);
          if (!evidence) throw Object.assign(new Error('Evidence not found'), { statusCode: 404 });

          return request.server.documentStore.adapter(tx).retrieve(tenantId, evidence.documentId, actorId);
        },
      );
    } catch (err) {
      if (err instanceof DocumentNotFoundError) return sendProblem(reply, 404, 'Document not found');
      throw err;
    }

    return reply
      .header('content-type', doc.mimeType)
      .header('content-disposition', attachmentDisposition(doc.filename))
      .send(doc.content);
  });

  fastify.delete<{
    Params: { caseId: string; evidenceId: string };
  }>('/api/v1/adjustment-cases/:caseId/evidence/:evidenceId', {
    schema: { tags: ['adjustment-cases'], summary: 'Withdraw evidence', params: idParams('caseId', 'evidenceId') },
    preHandler: [requirePermission('adjustment-case:manage')],
  }, async (request, reply) => {
    const { tenantId } = request;
    const actorId      = request.user.sub;
    const { caseId, evidenceId } = request.params;

    await withWellbeingTenantContext(
      request.server.wellbeingDb,
      tenantId,
      async (tx) => {
        const c = await findCurrentAdjustmentCase(tx, tenantId, caseId);
        if (!c) throw Object.assign(new Error('Adjustment case not found'), { statusCode: 404 });

        const evidence = await findEvidence(tx, tenantId, caseId, evidenceId);
        if (!evidence) throw Object.assign(new Error('Evidence not found'), { statusCode: 404 });

        await request.server.documentStore.adapter(tx).softDelete(tenantId, evidence.documentId, actorId, 'removed from adjustment case');
        await softDeleteEvidence(tx, tenantId, evidenceId);
        await appendAudit(tx, {
          tenantId, actorId, actionCode: 'write', resourceType: 'disability-case',
          resourceId: caseId, personId: c.personId, context: { action: 'delete-evidence' },
        });
      },
    );

    return reply.code(204).send();
  });
}

/** What the student and staff see of an offer (BL-241). */
function offerView(o: { id: string; adjustmentTypeCode: string; assessmentAffecting: boolean; offeredAt: Date; respondBy: string | null; responseCode: string | null; shareAgreed: boolean | null; respondedAt: Date | null }) {
  return {
    offerId: o.id, adjustmentTypeCode: o.adjustmentTypeCode, assessmentAffecting: o.assessmentAffecting,
    offeredAt: o.offeredAt.toISOString(), respondBy: o.respondBy, responseCode: o.responseCode,
    shareAgreed: o.shareAgreed, respondedAt: o.respondedAt?.toISOString() ?? null,
  };
}
