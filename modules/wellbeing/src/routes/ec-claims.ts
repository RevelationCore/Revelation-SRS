import { ecHandoffOutcome } from '@revelation-srs/domain';
import { Type } from '@sinclair/typebox';
import { requirePermission } from '@revelation-srs/auth';
import type { FastifyInstance } from 'fastify';

import { actorFieldSent, refuseActorField } from '../http/actor.js';
import { sendProblem } from '../http/problem.js';
import { Uuid, Text, DateText, idParams } from '../http/schemas.js';
import { withWellbeingTenantContext } from '../db/client.js';
import type { SrsEcClient } from '../srs/srs-ec-client.js';
import { appendAudit } from '../repositories/audit-log-repository.js';
import {
  createEcClaim,
  findCurrentEcClaim,
  listEcClaimsForPerson,
  listEcClaimSubmitters,
  transitionEcStatus,
  recordEvidenceReview,
  listEvidenceReviews,
  recordDetermination,
  findLatestDetermination,
  listEcClaimPreparers,
  isBoardVisible,
} from '../repositories/ec-claim-repository.js';
import {
  enqueueEcHandoff,
  enqueueNotUpheldNotice,
  ecNotUpheldNoticeKey,
  findEcHandoffForClaim,
  markEcHandoffSent,
  markEcHandoffFailed,
  ecHandoffKey,
} from '../repositories/srs-ec-handoff-repository.js';
import { wellbeingCases } from '../db/schema/wellbeing-case.js';
import { EC_CLAIM_TRANSITIONS, StatusTransitionError, assertTransition } from '../domain/status-rules.js';

import { sendTransitionProblem } from './disability-cases.js';

// ── Internal helpers ──────────────────────────────────────────────────────────

function generateCaseRef(): string {
  const year   = new Date().getFullYear();
  const suffix = Math.random().toString(36).toUpperCase().slice(2, 8);
  return `EC-${year}-${suffix}`;
}

class SeparationOfDutiesError extends Error {
  constructor() { super('You recorded, changed or assessed this claim, so someone else must decide it'); }
}

// ── Route plugin ──────────────────────────────────────────────────────────────

// eslint-disable-next-line @typescript-eslint/require-await
export async function ecClaimRoutes(
  fastify: FastifyInstance,
  opts:    { srsEcClient: SrsEcClient },
): Promise<void> {
  const { srsEcClient } = opts;

  // ── POST /api/v1/ec-claims ────────────────────────────────────────────────

  fastify.post<{
    Body: {
      personId:                string;
      enrolmentId:             string;
      assessmentPeriodRef:     string;
      affectedModuleCodes:     string[];
      circumstancesNarrative?: string;
      evidenceDeadline?:       string;
      assignedAdvisorId?:      string;
    };
  }>('/api/v1/ec-claims', { preHandler: [requirePermission('ec-claim:manage')], schema: { tags: ['ec-claims'], summary: 'Record an EC claim', body: Type.Object({ personId: Uuid, enrolmentId: Uuid, assessmentPeriodRef: Text, affectedModuleCodes: Type.Array(Text), circumstancesNarrative: Type.Optional(Type.String()), evidenceDeadline: Type.Optional(Type.String()), assignedAdvisorId: Type.Optional(Type.String()) }) } }, async (request, reply) => {
    const { tenantId } = request;
    const actorId      = request.user.sub;
    const body         = request.body;

    const { claimId, wellbeingCaseId } = await withWellbeingTenantContext(
      request.server.wellbeingDb,
      tenantId,
      async (tx) => {
        // Auto-create parent wellbeing_case
        const [wc] = await tx.insert(wellbeingCases).values({
          tenantId,
          personId:          body.personId,
          caseRef:           generateCaseRef(),
          statusCode:        'active',
          ...(body.assignedAdvisorId !== undefined ? { assignedAdvisorId: body.assignedAdvisorId } : {}),
        }).returning({ id: wellbeingCases.id });

        if (!wc) throw new Error('Failed to create wellbeing case');

        const id = await createEcClaim(tx, tenantId, actorId, {
          wellbeingCaseId:     wc.id,
          personId:            body.personId,
          enrolmentId:         body.enrolmentId,
          assessmentPeriodRef: body.assessmentPeriodRef,
          affectedModuleCodes: body.affectedModuleCodes,
          ...(body.circumstancesNarrative !== undefined ? { circumstancesNarrative: body.circumstancesNarrative } : {}),
          ...(body.evidenceDeadline       !== undefined ? { evidenceDeadline: new Date(body.evidenceDeadline) }   : {}),
        });

        await appendAudit(tx, {
          tenantId,
          actorId,
          actionCode:   'write',
          resourceType: 'ec-claim',
          resourceId:   id,
          personId:     body.personId,
          context:      { action: 'create-ec-claim', assessmentPeriodRef: body.assessmentPeriodRef },
        });

        return { claimId: id, wellbeingCaseId: wc.id };
      },
    );

    return reply.code(201).send({ id: claimId, wellbeingCaseId });
  });

  // ── Student self-service (BL-253) ────────────────────────────────────────
  // The student's own account of their circumstances is the narrative ADR-028
  // keeps in this module: it is never written to core SRS. Core hears only the
  // decided outcome (the hand-off) or, if not upheld, sends only the notice.

  fastify.post<{
    Body: { enrolmentId: string; assessmentPeriodRef: string; affectedModuleCodes?: string[]; circumstancesNarrative: string };
  }>('/api/v1/ec-claims/own', {
    preHandler: [requirePermission('ec-claim:submit:own')],
    schema: {
      tags: ['ec-claims'], summary: 'Submit your own EC claim',
      body: Type.Object({
        enrolmentId: Uuid, assessmentPeriodRef: Text,
        affectedModuleCodes: Type.Optional(Type.Array(Text, { maxItems: 50 })),
        circumstancesNarrative: Type.String({ minLength: 1, maxLength: 4000 }),
      }),
    },
  }, async (request, reply) => {
    const { tenantId } = request;
    const personId = request.user.srsPersonId;
    if (!personId) return sendProblem(reply, 403, 'No SRS person is linked to this account');
    const body = request.body;
    const claimId = await withWellbeingTenantContext(request.server.wellbeingDb, tenantId, async (tx) => {
      const [wc] = await tx.insert(wellbeingCases).values({ tenantId, personId, caseRef: generateCaseRef(), statusCode: 'active' })
        .returning({ id: wellbeingCases.id });
      if (!wc) throw new Error('Failed to create wellbeing case');
      const id = await createEcClaim(tx, tenantId, request.user.sub, {
        wellbeingCaseId: wc.id, personId, enrolmentId: body.enrolmentId, assessmentPeriodRef: body.assessmentPeriodRef,
        affectedModuleCodes: body.affectedModuleCodes ?? [], circumstancesNarrative: body.circumstancesNarrative.trim(),
      });
      await appendAudit(tx, {
        tenantId, actorId: request.user.sub, actionCode: 'write', resourceType: 'ec-claim', resourceId: id, personId,
        context: { action: 'student-submit-ec-claim', assessmentPeriodRef: body.assessmentPeriodRef },
      });
      return id;
    });
    return reply.code(201).send({ id: claimId });
  });

  // A student's own claims: what they submitted and where it has got to. Never
  // the evidence reviews, the determination or its rationale (ADR-028 item 9);
  // a decided outcome reaches them through core SRS with its notice.
  fastify.get('/api/v1/ec-claims/own', {
    preHandler: [requirePermission('ec-claim:read:own')],
    schema: { tags: ['ec-claims'], summary: 'List your own EC claims' },
  }, async (request, reply) => {
    const { tenantId } = request;
    const personId = request.user.srsPersonId;
    if (!personId) return sendProblem(reply, 403, 'No SRS person is linked to this account');
    const { claims, submitters } = await withWellbeingTenantContext(request.server.wellbeingDb, tenantId, async (tx) => ({
      claims: await listEcClaimsForPerson(tx, tenantId, personId),
      submitters: await listEcClaimSubmitters(tx, tenantId, personId),
    }));
    return reply.send({
      items: claims.map((c) => ({
        id: c.id, enrolmentId: c.enrolmentId, assessmentPeriodRef: c.assessmentPeriodRef, affectedModuleCodes: c.affectedModuleCodes,
        statusCode: c.statusCode, submittedAt: c.submittedAt, evidenceDeadline: c.evidenceDeadline,
        // Their own words only: a claim staff recorded for them shows no narrative here.
        circumstancesNarrative: submitters.get(c.id) === request.user.sub ? c.circumstancesNarrative : null,
      })),
    });
  });

  // ── GET /api/v1/ec-claims?personId= ──────────────────────────────────────

  fastify.get<{
    Querystring: { personId?: string };
  }>('/api/v1/ec-claims', { preHandler: [requirePermission('ec-claim:read')], schema: { tags: ['ec-claims'], summary: 'List a person\'s EC claims', querystring: Type.Object({ personId: Type.Optional(Uuid) }) } }, async (request, reply) => {
    const { tenantId } = request;
    const { personId } = request.query;

    if (!personId) {
      return sendProblem(reply, 400, 'personId query parameter is required');
    }

    const claims = await withWellbeingTenantContext(
      request.server.wellbeingDb,
      tenantId,
      (tx) => listEcClaimsForPerson(tx, tenantId, personId),
    );

    return reply.send({ items: claims, total: claims.length });
  });

  // ── GET /api/v1/ec-claims/:claimId ───────────────────────────────────────

  fastify.get<{
    Params: { claimId: string };
  }>('/api/v1/ec-claims/:claimId', { preHandler: [requirePermission('ec-claim:read')], schema: { tags: ['ec-claims'], summary: 'Get an EC claim', params: idParams('claimId') } }, async (request, reply) => {
    const { tenantId } = request;
    const actorId      = request.user.sub;
    const { claimId }  = request.params;

    const result = await withWellbeingTenantContext(
      request.server.wellbeingDb,
      tenantId,
      async (tx) => {
        const c = await findCurrentEcClaim(tx, tenantId, claimId);
        if (!c) return null;

        const [evidenceReviews, determination, handoff] = await Promise.all([
          listEvidenceReviews(tx, tenantId, claimId),
          findLatestDetermination(tx, tenantId, claimId),
          findEcHandoffForClaim(tx, claimId),
        ]);

        await appendAudit(tx, {
          tenantId,
          actorId,
          actionCode:   'read',
          resourceType: 'ec-claim',
          resourceId:   claimId,
          personId:     c.personId,
          context:      { action: 'read-ec-claim' },
        });

        return { c, evidenceReviews, determination, handoff };
      },
    );

    if (!result) {
      return sendProblem(reply, 404, 'EC claim not found');
    }

    return reply.send({
      ...result.c,
      evidenceReviews:  result.evidenceReviews,
      determination:    result.determination,
      // Upheld: the outcome handed to SRS. Not upheld: only the student's notice, sent through SRS (SME-73).
      srsHandoffStatus:    result.handoff?.idempotencyKey === ecHandoffKey(claimId) ? result.handoff.statusCode : null,
      studentNoticeStatus: result.handoff?.idempotencyKey === ecNotUpheldNoticeKey(claimId) ? result.handoff.statusCode : null,
      boardVisible:     result.determination ? isBoardVisible(result.determination.determinationCode) : false,
    });
  });

  // ── PATCH /api/v1/ec-claims/:claimId/status ───────────────────────────────

  fastify.patch<{
    Params: { claimId: string };
    Body:   { statusCode: string; circumstancesNarrative?: string; evidenceDeadline?: string };
  }>('/api/v1/ec-claims/:claimId/status', { preHandler: [requirePermission('ec-claim:manage')], schema: { tags: ['ec-claims'], summary: 'Change the claim status', params: idParams('claimId'), body: Type.Object({ statusCode: Text, circumstancesNarrative: Type.Optional(Type.String()), evidenceDeadline: Type.Optional(Type.String()) }) } }, async (request, reply) => {
    const { tenantId } = request;
    const actorId      = request.user.sub;
    const { claimId }  = request.params;
    const { statusCode, circumstancesNarrative, evidenceDeadline } = request.body;

    try {
      await withWellbeingTenantContext(
        request.server.wellbeingDb,
        tenantId,
        async (tx) => {
          const c = await findCurrentEcClaim(tx, tenantId, claimId);
          if (!c) {
            throw Object.assign(new Error('EC claim not found'), { statusCode: 404 });
          }
          // Only a determination may set upheld or not_upheld (ADR-028).
          assertTransition(EC_CLAIM_TRANSITIONS, 'EC claim', c.statusCode, statusCode);
          await transitionEcStatus(tx, tenantId, claimId, statusCode, actorId, {
            ...(circumstancesNarrative !== undefined ? { circumstancesNarrative } : {}),
            ...(evidenceDeadline       !== undefined ? { evidenceDeadline: new Date(evidenceDeadline) } : {}),
          });
          await appendAudit(tx, {
            tenantId,
            actorId,
            actionCode:   'write',
            resourceType: 'ec-claim',
            resourceId:   claimId,
            personId:     c.personId,
            context:      { action: 'status-transition', from: c.statusCode, newStatus: statusCode },
          });
        },
      );
    } catch (err) {
      if (err instanceof StatusTransitionError) return sendTransitionProblem(reply, err);
      throw err;
    }

    return reply.code(204).send();
  });

  // ── POST /api/v1/ec-claims/:claimId/evidence-reviews ─────────────────────

  fastify.post<{
    Params: { claimId: string };
    Body: {
      reviewedAt:         string;
      evidenceStatusCode: string;
      reviewNotes?:       string;
    };
  }>('/api/v1/ec-claims/:claimId/evidence-reviews', { preHandler: [requirePermission('ec-claim:manage')], schema: { tags: ['ec-claims'], summary: 'Record an evidence review (the reviewer is the signed-in user)', params: idParams('claimId'), body: Type.Object({ reviewedAt: DateText, evidenceStatusCode: Text, reviewNotes: Type.Optional(Type.String()) }) } }, async (request, reply) => {
    const { tenantId } = request;
    const actorId      = request.user.sub;
    const { claimId }  = request.params;
    const body         = request.body;

    if (actorFieldSent(body, 'reviewerId')) return refuseActorField(reply, 'reviewerId');

    const reviewId = await withWellbeingTenantContext(
      request.server.wellbeingDb,
      tenantId,
      async (tx) => {
        const c = await findCurrentEcClaim(tx, tenantId, claimId);
        if (!c) {
          throw Object.assign(new Error('EC claim not found'), { statusCode: 404 });
        }

        const id = await recordEvidenceReview(tx, tenantId, {
          ecClaimId:          claimId,
          reviewerId:         actorId,
          reviewedAt:         new Date(body.reviewedAt),
          evidenceStatusCode: body.evidenceStatusCode,
          ...(body.reviewNotes !== undefined ? { reviewNotes: body.reviewNotes } : {}),
        });

        // Auto-advance status to under_review when evidence is marked sufficient
        if (body.evidenceStatusCode === 'sufficient' && c.statusCode === 'evidence_pending') {
          await transitionEcStatus(tx, tenantId, claimId, 'under_review', actorId);
        }

        await appendAudit(tx, {
          tenantId,
          actorId,
          actionCode:   'write',
          resourceType: 'ec-claim',
          resourceId:   claimId,
          personId:     c.personId,
          context:      { action: 'record-evidence-review', reviewId: id, evidenceStatusCode: body.evidenceStatusCode },
        });

        return id;
      },
    );

    return reply.code(201).send({ id: reviewId });
  });

  // ── POST /api/v1/ec-claims/:claimId/determine ─────────────────────────────
  //
  // Record a determination and, if board-visible, atomically enqueue SRS
  // handoff then attempt synchronous delivery.
  //
  // Upheld/partially_upheld → SRS receives the claim for board preparation.
  // Not_upheld / withdrawn  → determination stays local; SRS is never called.

  fastify.post<{
    Params: { claimId: string };
    Body: {
      determinationCode:       string;
      determinationRationale?: string;
      /** SME-72: the reason the student sees in the SRS notice; the rationale never leaves this service's record of it. */
      studentReason?:          string;
      moduleOutcomes:          Array<{ moduleCode: string; outcome: string }>;
      determinedAt:            string;
    };
  }>('/api/v1/ec-claims/:claimId/determine', { preHandler: [requirePermission('ec-claim:determine')], schema: { tags: ['ec-claims'], summary: 'Determine the claim (the authoriser is the signed-in user)', params: idParams('claimId'), body: Type.Object({ determinationCode: Text, determinationRationale: Type.Optional(Type.String()), studentReason: Type.Optional(Type.String({ minLength: 1, maxLength: 2000 })), moduleOutcomes: Type.Array(Type.Object({ moduleCode: Text, outcome: Text })), determinedAt: DateText }) } }, async (request, reply) => {
    const { tenantId } = request;
    const actorId      = request.user.sub;
    const { claimId }  = request.params;
    const body         = request.body;

    if (actorFieldSent(body, 'authorisedById')) return refuseActorField(reply, 'authorisedById');

    const boardVisible = isBoardVisible(body.determinationCode);
    // SME-72: an outcome that goes to SRS is told to the student, with a reason written for them.
    // SME-72 and SME-73: every outcome, upheld or not, is told to the student with this reason.
    const notifies = boardVisible || body.determinationCode === 'not_upheld';
    if (notifies && !body.studentReason?.trim()) {
      return sendProblem(reply, 422, 'Write a reason for the student: SRS tells the student the outcome with this reason, never the rationale', {
        type: 'https://srs.example.com/errors/validation-error', title: 'Validation error',
      });
    }
    // F-WELL-SIS-02 carries a core EC outcome, mapped from the module outcomes (BL-708).
    const handoff = boardVisible ? ecHandoffOutcome(body.moduleOutcomes) : null;
    if (handoff && !handoff.ok) {
      return sendProblem(reply, 422, handoff.message, { type: 'https://srs.example.com/errors/validation-error', title: 'Validation error' });
    }
    const handoffOutcomeCode = handoff?.ok ? handoff.outcomeCode : null;

    let personId     = '';
    let enrolmentId  = '';
    let outboxId     = '';
    let alreadySent  = false;

    // ── Phase 1: atomic DB write ──────────────────────────────────────────

    try {
      await withWellbeingTenantContext(
        request.server.wellbeingDb,
        tenantId,
        async (tx) => {
          const c = await findCurrentEcClaim(tx, tenantId, claimId);
          if (!c) {
            throw Object.assign(new Error('EC claim not found'), { statusCode: 404 });
          }
          personId    = c.personId;
          enrolmentId = c.enrolmentId;

          // Check for idempotent re-determine
          const existingHandoff = notifies ? await findEcHandoffForClaim(tx, claimId) : null;
          if (existingHandoff) {
            // Already determined the other way: upheld and not upheld are never swapped by a retry.
            if (existingHandoff.idempotencyKey !== (boardVisible ? ecHandoffKey(claimId) : ecNotUpheldNoticeKey(claimId))) {
              throw new StatusTransitionError('EC claim', c.statusCode, 'determined', []);
            }
            outboxId    = existingHandoff.id;
            alreadySent = existingHandoff.statusCode === 'sent';
            return;
          }

          // A withdrawn or closed claim is never determined, so it never reaches SRS.
          if (c.statusCode === 'closed') {
            throw new StatusTransitionError('EC claim', c.statusCode, 'determined', []);
          }

          // Separation of duties (ADR-028): nobody who recorded, changed or
        // assessed the claim may decide it.
        if ((await listEcClaimPreparers(tx, tenantId, claimId)).has(actorId)) {
          throw new SeparationOfDutiesError();
        }

        // Record the determination; the authoriser is the signed-in user (ADR-028).
          await recordDetermination(tx, tenantId, {
            ecClaimId:         claimId,
            authorisedById:    actorId,
            determinationCode: body.determinationCode,
            moduleOutcomes:    body.moduleOutcomes,
            determinedAt:      new Date(body.determinedAt),
            ...(body.determinationRationale !== undefined
              ? { determinationRationale: body.determinationRationale }
              : {}),
          });

          // Transition claim status
          const newStatus = body.determinationCode === 'not_upheld' ? 'not_upheld' : 'upheld';
          await transitionEcStatus(tx, tenantId, claimId, newStatus, actorId);

          if (boardVisible) {
            await enqueueEcHandoff(tx, tenantId, claimId, personId, {
              tenantId,
              personId,
              enrolmentId,
              outcomeCode: handoffOutcomeCode,
              determinationDate: body.determinedAt.split('T')[0] ?? body.determinedAt,
              // The rationale never leaves the module (ADR-028 item 9, BL-711).
              studentReason: body.studentReason?.trim() ?? null,
              moduleOutcomes: body.moduleOutcomes,
            });

            const newOutbox = await findEcHandoffForClaim(tx, claimId);
            if (!newOutbox) throw new Error('Failed to enqueue EC handoff');
            outboxId = newOutbox.id;
          } else if (notifies) {
            // Not upheld: core sends the student the notice and keeps only that (SME-73).
            await enqueueNotUpheldNotice(tx, tenantId, claimId, personId, {
              personId, sourceClaimId: claimId, studentReason: body.studentReason?.trim() ?? '',
              moduleCodes: body.moduleOutcomes.map((m) => m.moduleCode),
            });
            const newOutbox = await findEcHandoffForClaim(tx, claimId);
            if (!newOutbox) throw new Error('Failed to enqueue the not-upheld notice');
            outboxId = newOutbox.id;
          }

          await appendAudit(tx, {
            tenantId,
            actorId,
            actionCode:   'write',
            resourceType: 'ec-claim',
            resourceId:   claimId,
            personId,
            context:      { action: 'determine', determinationCode: body.determinationCode, boardVisible },
          });
        },
      );
    } catch (err) {
      if (err instanceof StatusTransitionError) return sendTransitionProblem(reply, err);
      if (err instanceof SeparationOfDutiesError) {
        return sendProblem(reply, 403, err.message, { type: 'https://srs.example.com/errors/separation-of-duties', title: 'Separation of duties' });
      }
      throw err;
    }

    // ── Not upheld: the student's notice, through core (SME-73) ──────────

    if (!boardVisible && notifies) {
      const outbox = await withWellbeingTenantContext(request.server.wellbeingDb, tenantId, (tx) => findEcHandoffForClaim(tx, claimId));
      if (alreadySent) {
        return reply.code(200).send({ status: 'already_sent', noticeId: (outbox?.srsResponse as { noticeId?: string } | null)?.noticeId ?? null });
      }
      const p = (outbox?.payload ?? {}) as { studentReason?: string; moduleCodes?: string[] };
      try {
        const { noticeId } = await srsEcClient.sendNotUpheldNotice({
          tenantId, idempotencyKey: ecNotUpheldNoticeKey(claimId), personId, sourceClaimId: claimId,
          studentReason: p.studentReason ?? body.studentReason?.trim() ?? '',
          ...(p.moduleCodes && p.moduleCodes.length > 0 ? { moduleCodes: p.moduleCodes } : {}),
        });
        await withWellbeingTenantContext(request.server.wellbeingDb, tenantId, (tx) => markEcHandoffSent(tx, outboxId, { noticeId }));
        return reply.code(202).send({ status: 'notice-sent', noticeId });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        await withWellbeingTenantContext(request.server.wellbeingDb, tenantId, (tx) => markEcHandoffFailed(tx, outboxId, msg));
        return sendProblem(reply, 502, 'The notice to the student failed — will be retried', { cause: msg });
      }
    }

    if (!boardVisible) {
      return reply.code(204).send();
    }

    if (alreadySent) {
      const outbox = await withWellbeingTenantContext(request.server.wellbeingDb, tenantId, (tx) => findEcHandoffForClaim(tx, claimId));
      return reply.code(200).send({
        status: 'already_sent',
        exceptionalCircumstancesId:
          (outbox?.srsResponse as { exceptionalCircumstancesId?: string } | null)
            ?.exceptionalCircumstancesId ?? null,
      });
    }

    // ── Phase 2: SRS HTTP call (outside the transaction) ─────────────────

    const det  = await withWellbeingTenantContext(
      request.server.wellbeingDb,
      tenantId,
      (tx) => findLatestDetermination(tx, tenantId, claimId),
    );

    // A retry sends what was determined, not what this request repeated.
    const recorded = det ? ecHandoffOutcome(det.moduleOutcomes as Array<{ moduleCode: string; outcome: string }>) : null;
    const sentOutcomeCode = recorded?.ok ? recorded.outcomeCode : handoffOutcomeCode ?? 'no-action';

    try {
      const result = await srsEcClient.submitEc({
        tenantId,
        idempotencyKey:    ecHandoffKey(claimId),
        personId,
        enrolmentId,
        outcomeCode:       sentOutcomeCode,
        determinationDate: body.determinedAt.split('T')[0] ?? body.determinedAt,
        ...(body.studentReason?.trim() ? { studentReason: body.studentReason.trim() } : {}),
      });

      await withWellbeingTenantContext(request.server.wellbeingDb, tenantId, (tx) => markEcHandoffSent(
        tx,
        outboxId,
        { exceptionalCircumstancesId: result.exceptionalCircumstancesId },
      ));

      return reply.code(202).send({
        status: 'submitted',
        exceptionalCircumstancesId: result.exceptionalCircumstancesId,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      await withWellbeingTenantContext(request.server.wellbeingDb, tenantId, (tx) => markEcHandoffFailed(tx, outboxId, msg));
      return sendProblem(reply, 502, 'SRS EC handoff failed — will be retried', { cause: msg });
    }
  });

  // ── POST /api/v1/ec-claims/:claimId/withdraw ─────────────────────────────
  //
  // Withdraw a claim. Withdrawn claims never reach SRS regardless of prior state.

  fastify.post<{
    Params: { claimId: string };
    Body:   { reason?: string };
  }>('/api/v1/ec-claims/:claimId/withdraw', { preHandler: [requirePermission('ec-claim:manage')], schema: { tags: ['ec-claims'], summary: 'Withdraw the claim (the student is told nothing: a claim the institution will not consider is determined not_upheld, with a reason for the student)', params: idParams('claimId'), body: Type.Optional(Type.Object({ reason: Type.Optional(Type.String()) })) } }, async (request, reply) => {
    const { tenantId } = request;
    const actorId      = request.user.sub;
    const { claimId }  = request.params;
    const reason       = request.body?.reason;

    try {
      await withWellbeingTenantContext(
        request.server.wellbeingDb,
        tenantId,
        async (tx) => {
          const c = await findCurrentEcClaim(tx, tenantId, claimId);
          if (!c) {
            throw Object.assign(new Error('EC claim not found'), { statusCode: 404 });
          }
          assertTransition(EC_CLAIM_TRANSITIONS, 'EC claim', c.statusCode, 'closed');
          await transitionEcStatus(tx, tenantId, claimId, 'closed', actorId);
          await appendAudit(tx, {
            tenantId,
            actorId,
            actionCode:   'write',
            resourceType: 'ec-claim',
            resourceId:   claimId,
            personId:     c.personId,
            context:      { action: 'withdraw', from: c.statusCode, ...(reason !== undefined ? { reason } : {}) },
          });
        },
      );
    } catch (err) {
      if (err instanceof StatusTransitionError) return sendTransitionProblem(reply, err);
      throw err;
    }

    return reply.code(204).send();
  });
}
