import { Type } from '@sinclair/typebox';
import { requirePermission } from '@revelation-srs/auth';
import { hasPermission, ValidationError } from '@revelation-srs/domain';
import type { FastifyInstance } from 'fastify';

import { outboundFlowCodes } from '../platform/privacy/restriction-guard.js';
import type { DecideRightsRequestInput, IndividualRightsRequestDto } from '../platform/privacy/rights-request-service.js';

const ErrorSchema = Type.Object({
  type:   Type.String(),
  title:  Type.String(),
  status: Type.Number(),
  detail: Type.Optional(Type.String()),
});

const OpenRequestBody = Type.Object({
  personId:              Type.String(),
  requestTypeCode:       Type.Union([
    Type.Literal('access'), Type.Literal('rectification'), Type.Literal('erasure'),
    Type.Literal('restriction'), Type.Literal('portability'), Type.Literal('objection'), Type.Literal('complaint'),
  ]),
  // Deprecated and ignored: the deadline is computed from receipt (BL-288).
  statutoryDeadlineDate: Type.Optional(Type.String()),
  ownerId:               Type.String(),
});

const AddScopeBody = Type.Object({
  scopeEntityType:  Type.String(),
  scopeDescription: Type.Optional(Type.String()),
});

const RecordSearchBody = Type.Object({
  searchedSystem: Type.String(),
  recordCount:    Type.Integer({ minimum: 0 }),
});

const DecideBody = Type.Object({
  decisionTypeCode: Type.Union([
    Type.Literal('granted'), Type.Literal('partially-granted'), Type.Literal('refused'),
    Type.Literal('upheld'), Type.Literal('partially-upheld'), Type.Literal('not-upheld'),
  ], { description: 'A complaint is upheld, partially-upheld or not-upheld; any other request granted, partially-granted or refused' }),
  legalBasis:         Type.Optional(Type.String()),
  decisionReasonCode: Type.Optional(Type.String({ minLength: 1, description: 'A rights-decision-reason code valid for the request type; required when refused or partially granted (Art. 12(4))' })),
  exemptionCodes:     Type.Optional(Type.Array(Type.String({ minLength: 1 }), { description: 'rights-exemption-code codes (DPA 2018 Sch. 2-4); required when the reason is exemption-applies', maxItems: 20 })),
});

const ComplaintRouteSchema = Type.Object({
  controller: Type.String(),
  supervisoryAuthority: Type.Object({ name: Type.String(), url: Type.String(), telephone: Type.String() }),
  judicialRemedy: Type.String(),
});

const DecisionResultSchema = Type.Object({
  decisionId:     Type.String(),
  restrictionId:  Type.Union([Type.String(), Type.Null()], { description: 'The processing-paused restriction a granted restriction request applied' }),
  complaintRoute: ComplaintRouteSchema,
});

const ApplyRestrictionBody = Type.Object({
  personId:             Type.String(),
  restrictionTypeCode:  Type.String(),
  rightsDecisionId:     Type.Optional(Type.String()),
});

const ActiveRestrictionSchema = Type.Object({
  restrictionId:       Type.String(),
  restrictionTypeCode: Type.String(),
  appliedAt:           Type.String(),
  releases: Type.Array(Type.Object({
    releaseId: Type.String(), flowCode: Type.String(), groundCode: Type.String(), releasedBy: Type.String(), releasedAt: Type.String(),
  })),
});

const LiftRestrictionBody = Type.Object({
  /** restriction-lift-reason-code (the Art. 18(1) ground that has ended, or why it was never needed). */
  liftReasonCode:    Type.String({ minLength: 1 }),
  /** When the person was told the restriction would be lifted: before the lift (Art. 18(3)). */
  subjectInformedAt: Type.String({ format: 'date-time' }),
});

const CreateScheduleBody = Type.Object({
  /** The record class (value set retention-record-class; BL-478). */
  entityType:             Type.String(),
  /** Whole months, or 'permanent'. */
  retentionPeriodMonths:  Type.String(),
  /** Optional: the class decides it; if given it must match. */
  triggerEventCode:       Type.Optional(Type.String()),
  description:            Type.Optional(Type.String()),
});

const AssignScheduleBody = Type.Object({
  entityType:             Type.String(),
  entityId:               Type.String(),
  scheduledDisposalDate:  Type.Optional(Type.String()),
});

const PlaceHoldBody = Type.Object({
  holdReasonCode: Type.String(),
});

const RecordDispositionBody = Type.Object({
  dispositionTypeCode: Type.Union([Type.Literal('anonymised'), Type.Literal('deleted'), Type.Literal('transferred')]),
  evidenceRef:         Type.Optional(Type.String()),
});

const IndividualRightsRequestSchema = Type.Object({
  individualRightsRequestId: Type.String(),
  personId:                  Type.String(),
  requestTypeCode:           Type.String(),
  statusCode:                Type.String(),
  ownerId:                   Type.String(),
  receivedAt:                Type.String(),
  statutoryDeadlineDate:     Type.String({ description: 'The statutory response date; for a complaint, the date to acknowledge it by' }),
  processId:                 Type.String(),
  clockPausedAt:             Type.Union([Type.String(), Type.Null()]),
  clockPauseReasonCode:      Type.Union([Type.String(), Type.Null()]),
  pausedDays:                Type.Integer(),
  extensionMonths:           Type.Integer(),
  extensionReasonCode:       Type.Union([Type.String(), Type.Null()]),
  extensionPersonInformedAt: Type.Union([Type.String(), Type.Null()]),
  acknowledgedAt:            Type.Union([Type.String(), Type.Null()]),
  decided:                   Type.Boolean(),
});

const RightsRequestDetailSchema = Type.Intersect([IndividualRightsRequestSchema, Type.Object({
  process: Type.Object({ processId: Type.String(), article: Type.String(), onDecision: Type.String() }),
  decision: Type.Union([Type.Null(), Type.Object({
    decisionId: Type.String(), decisionTypeCode: Type.String(), decisionReasonCode: Type.Union([Type.String(), Type.Null()]),
    exemptionCodes: Type.Array(Type.String()), legalBasis: Type.Union([Type.String(), Type.Null()]), decidedBy: Type.String(), decidedAt: Type.String(),
  })]),
  complaintRoute: ComplaintRouteSchema,
})]);

const iso = (d: Date | null): string | null => (d ? d.toISOString() : null);
function serialiseRequest<T extends IndividualRightsRequestDto>(r: T) {
  return {
    ...r, receivedAt: r.receivedAt.toISOString(), clockPausedAt: iso(r.clockPausedAt),
    extensionPersonInformedAt: iso(r.extensionPersonInformedAt), acknowledgedAt: iso(r.acknowledgedAt),
  };
}

const RetentionScheduleSchema = Type.Object({
  retentionScheduleId:   Type.String(),
  entityType:            Type.String(),
  retentionPeriodMonths: Type.String(),
  triggerEventCode:      Type.String(),
  description:           Type.Union([Type.String(), Type.Null()]),
});

const RetentionAssignmentSchema = Type.Object({
  retentionAssignmentId: Type.String(),
  retentionScheduleId:   Type.String(),
  entityType:            Type.String(),
  entityId:              Type.String(),
  assignedAt:            Type.String(),
  scheduledDisposalDate: Type.Union([Type.String(), Type.Null()]),
  hasActiveHold:         Type.Boolean(),
  disposed:              Type.Boolean(),
});

export function rightsRequestsRoutes(fastify: FastifyInstance): void {
  fastify.get(
    '/rights-requests',
    {
      schema: {
        querystring: Type.Object({ statusCode: Type.Optional(Type.String()) }),
        response: { 200: Type.Array(IndividualRightsRequestSchema) },
      },
      preHandler: [requirePermission('rights-request:manage')],
    },
    async (request, reply) => {
      const { statusCode } = request.query as { statusCode?: string };
      const requests = await fastify.rightsRequestService.listRequests(request.tenantId, statusCode);
      await reply.send(requests.map(serialiseRequest));
    },
  );

  fastify.get(
    '/rights-requests/:requestId',
    {
      schema: {
        summary: 'A rights request with its clock, process, decision and the complaint route (BL-623)',
        params: Type.Object({ requestId: Type.String({ format: 'uuid' }) }),
        response: { 200: RightsRequestDetailSchema, 404: ErrorSchema },
      },
      preHandler: [requirePermission('rights-request:manage')],
    },
    async (request, reply) => {
      const { requestId } = request.params as { requestId: string };
      const r = await fastify.rightsRequestService.getRequest(request.tenantId, requestId);
      await reply.send({ ...serialiseRequest(r), decision: r.decision ? { ...r.decision, decidedAt: r.decision.decidedAt.toISOString() } : null });
    },
  );

  // A data-protection complaint is acknowledged within 30 days (DPA 2018 s.164A; BL-623).
  fastify.post(
    '/rights-requests/:requestId/acknowledgement',
    {
      schema: { params: Type.Object({ requestId: Type.String() }), response: { 204: Type.Null(), 404: ErrorSchema, 409: ErrorSchema } },
      preHandler: [requirePermission('rights-request:manage')],
    },
    async (request, reply) => {
      const { requestId } = request.params as { requestId: string };
      await fastify.rightsRequestService.acknowledge(request.tenantId, requestId, request.user.sub);
      await fastify.audit.record({
        tenantId: request.tenantId, entityType: 'individual_rights_request', entityId: requestId, actionType: 'update', actorType: 'user',
        actorId: request.user.sub, actorDisplayName: request.user.displayName, correlationId: request.id, fieldName: 'acknowledged_at',
      });
      await reply.code(204).send();
    },
  );

  fastify.get(
    '/retention-schedules',
    {
      schema: { response: { 200: Type.Array(RetentionScheduleSchema) } },
      preHandler: [requirePermission('retention:enforce')],
    },
    async (request, reply) => {
      const schedules = await fastify.rightsRequestService.listSchedules(request.tenantId);
      await reply.send(schedules);
    },
  );

  fastify.get(
    '/retention-assignments',
    {
      schema: {
        querystring: Type.Object({ retentionScheduleId: Type.Optional(Type.String()) }),
        response: { 200: Type.Array(RetentionAssignmentSchema) },
      },
      preHandler: [requirePermission('retention:enforce')],
    },
    async (request, reply) => {
      const { retentionScheduleId } = request.query as { retentionScheduleId?: string };
      const assignments = await fastify.rightsRequestService.listAssignments(request.tenantId, retentionScheduleId);
      await reply.send(assignments.map((a) => ({
        ...a,
        assignedAt: a.assignedAt.toISOString(),
      })));
    },
  );

  fastify.post(
    '/rights-requests',
    {
      schema: { body: OpenRequestBody, response: { 201: Type.Object({ requestId: Type.String() }) } },
      preHandler: [requirePermission('rights-request:manage')],
    },
    async (request, reply) => {
      const body = request.body as { personId: string; requestTypeCode: string; statutoryDeadlineDate?: string; ownerId: string };
      const requestId = await fastify.rightsRequestService.openRequest(request.tenantId, body, request.user.sub);

      await fastify.audit.record({
        tenantId:         request.tenantId,
        entityType:       'individual_rights_request',
        entityId:         requestId,
        actionType:       'create',
        actorType:        'user',
        actorId:          request.user.sub,
        actorDisplayName: request.user.displayName,
        correlationId:    request.id,
      });

      await reply.code(201).send({ requestId });
    },
  );

  // ── The statutory clock (BL-288): stop it while waiting, restart it, extend once. ──

  const DeadlineResponse = Type.Object({ statutoryDeadlineDate: Type.String() });

  fastify.post(
    '/rights-requests/:requestId/clock-pause',
    {
      schema: {
        params: Type.Object({ requestId: Type.String() }),
        body: Type.Object({ reasonCode: Type.String({ minLength: 1, description: 'A rights-request-clock-pause-reason code' }) }, { additionalProperties: false }),
        response: { 204: Type.Null() },
      },
      preHandler: [requirePermission('rights-request:manage')],
    },
    async (request, reply) => {
      const { requestId } = request.params as { requestId: string };
      const { reasonCode } = request.body as { reasonCode: string };
      await fastify.rightsRequestService.pauseClock(request.tenantId, requestId, reasonCode, request.user.sub);
      await fastify.audit.record({
        tenantId: request.tenantId, entityType: 'individual_rights_request', entityId: requestId, actionType: 'update', actorType: 'user',
        actorId: request.user.sub, actorDisplayName: request.user.displayName, correlationId: request.id, fieldName: 'clock_paused_at', reasonCode,
      });
      await reply.code(204).send();
    },
  );

  fastify.post(
    '/rights-requests/:requestId/clock-resume',
    {
      schema: { params: Type.Object({ requestId: Type.String() }), response: { 200: DeadlineResponse } },
      preHandler: [requirePermission('rights-request:manage')],
    },
    async (request, reply) => {
      const { requestId } = request.params as { requestId: string };
      const result = await fastify.rightsRequestService.resumeClock(request.tenantId, requestId, request.user.sub);
      await fastify.audit.record({
        tenantId: request.tenantId, entityType: 'individual_rights_request', entityId: requestId, actionType: 'update', actorType: 'user',
        actorId: request.user.sub, actorDisplayName: request.user.displayName, correlationId: request.id, fieldName: 'statutory_deadline_date', afterValue: result,
      });
      await reply.send(result);
    },
  );

  fastify.post(
    '/rights-requests/:requestId/extension',
    {
      schema: {
        params: Type.Object({ requestId: Type.String() }),
        body: Type.Object({
          reasonCode: Type.String({ minLength: 1, description: 'A rights-request-extension-reason code' }),
          personInformedAt: Type.String({ format: 'date-time', description: 'When the person was told of the extension (within the first month)' }),
        }, { additionalProperties: false }),
        response: { 200: DeadlineResponse },
      },
      preHandler: [requirePermission('rights-request:manage')],
    },
    async (request, reply) => {
      const { requestId } = request.params as { requestId: string };
      const body = request.body as { reasonCode: string; personInformedAt: string };
      const result = await fastify.rightsRequestService.extend(request.tenantId, requestId, { reasonCode: body.reasonCode, personInformedAt: new Date(body.personInformedAt) }, request.user.sub);
      await fastify.audit.record({
        tenantId: request.tenantId, entityType: 'individual_rights_request', entityId: requestId, actionType: 'update', actorType: 'user',
        actorId: request.user.sub, actorDisplayName: request.user.displayName, correlationId: request.id, fieldName: 'extension_months', reasonCode: body.reasonCode, afterValue: result,
      });
      await reply.send(result);
    },
  );

  fastify.post(
    '/rights-requests/:requestId/scope',
    {
      schema: {
        params: Type.Object({ requestId: Type.String() }),
        body: AddScopeBody,
        response: { 201: Type.Object({ scopeId: Type.String() }) },
      },
      preHandler: [requirePermission('rights-request:manage')],
    },
    async (request, reply) => {
      const { requestId } = request.params as { requestId: string };
      const body = request.body as { scopeEntityType: string; scopeDescription?: string };
      const scopeId = await fastify.rightsRequestService.addScope(request.tenantId, requestId, body.scopeEntityType, body.scopeDescription);
      await reply.code(201).send({ scopeId });
    },
  );

  fastify.post(
    '/rights-requests/:requestId/search-manifest',
    {
      schema: {
        params: Type.Object({ requestId: Type.String() }),
        body: RecordSearchBody,
        response: { 201: Type.Object({ manifestId: Type.String() }) },
      },
      preHandler: [requirePermission('rights-request:manage')],
    },
    async (request, reply) => {
      const { requestId } = request.params as { requestId: string };
      const body = request.body as { searchedSystem: string; recordCount: number };
      const manifestId = await fastify.rightsRequestService.recordSearch(request.tenantId, requestId, body);
      await reply.code(201).send({ manifestId });
    },
  );

  fastify.post(
    '/rights-requests/:requestId/decision',
    {
      schema: {
        params: Type.Object({ requestId: Type.String() }),
        body: DecideBody,
        response: { 201: DecisionResultSchema, 403: ErrorSchema, 404: ErrorSchema, 409: ErrorSchema, 422: ErrorSchema },
      },
      preHandler: [requirePermission('rights-request:decide')],
    },
    async (request, reply) => {
      const { requestId } = request.params as { requestId: string };
      const body = request.body as DecideRightsRequestInput;
      // Granting a restriction request applies a restriction: the data-protection team's call (BL-480).
      const mayApplyRestriction = hasPermission(request.user.roles, 'rights-restriction:manage');
      const result = await fastify.rightsRequestService.decide(request.tenantId, requestId, body, request.user.sub, { mayApplyRestriction });
      const decisionId = result.decisionId;

      // Codes and ids only: no free text in the audit record (BL-489).
      await fastify.audit.record({
        tenantId:         request.tenantId,
        entityType:       'rights_decision',
        entityId:         decisionId,
        actionType:       'create',
        actorType:        'user',
        actorId:          request.user.sub,
        actorDisplayName: request.user.displayName,
        correlationId:    request.id,
        ...(body.decisionReasonCode ? { reasonCode: body.decisionReasonCode } : {}),
        afterValue:       { requestId, decisionTypeCode: body.decisionTypeCode, decisionReasonCode: body.decisionReasonCode ?? null, exemptionCodes: body.exemptionCodes ?? [] },
      });
      if (result.restrictionId) {
        await fastify.audit.record({
          tenantId: request.tenantId, entityType: 'processing_restriction', entityId: result.restrictionId, actionType: 'create', actorType: 'user',
          actorId: request.user.sub, actorDisplayName: request.user.displayName, correlationId: request.id,
          reasonCode: 'processing-paused', afterValue: { rightsDecisionId: decisionId, restrictionTypeCode: 'processing-paused' },
        });
      }

      await reply.code(201).send(result);
    },
  );

  fastify.post(
    '/rights-restrictions',
    {
      schema: { body: ApplyRestrictionBody, response: { 201: Type.Object({ restrictionId: Type.String() }) } },
      preHandler: [requirePermission('rights-restriction:manage')],
    },
    async (request, reply) => {
      const body = request.body as { personId: string; restrictionTypeCode: string; rightsDecisionId?: string };
      const restrictionId = await fastify.rightsRequestService.applyRestriction(request.tenantId, body.personId, body.restrictionTypeCode, request.user.sub, body.rightsDecisionId);
      // Codes and ids only: no free text in the audit record (BL-489).
      await fastify.audit.record({
        tenantId: request.tenantId, entityType: 'processing_restriction', entityId: restrictionId, actionType: 'create', actorType: 'user',
        actorId: request.user.sub, actorDisplayName: request.user.displayName, correlationId: request.id,
        reasonCode: body.restrictionTypeCode,
        afterValue: { personId: body.personId, restrictionTypeCode: body.restrictionTypeCode, rightsDecisionId: body.rightsDecisionId ?? null },
      });
      await reply.code(201).send({ restrictionId });
    },
  );

  fastify.patch(
    '/rights-restrictions/:restrictionId/lift',
    {
      schema: { params: Type.Object({ restrictionId: Type.String() }), body: LiftRestrictionBody, response: { 204: Type.Null(), 404: ErrorSchema, 409: ErrorSchema, 422: ErrorSchema } },
      preHandler: [requirePermission('rights-restriction:manage')],
    },
    async (request, reply) => {
      const { restrictionId } = request.params as { restrictionId: string };
      const body = request.body as { liftReasonCode: string; subjectInformedAt: string };
      if (await fastify.valueSetService.validateFieldValue('processing_restriction', 'lift_reason_code', body.liftReasonCode, request.tenantId) !== true) {
        throw new ValidationError(`liftReasonCode '${body.liftReasonCode}' is not a restriction-lift-reason-code`);
      }
      const lifted = await fastify.rightsRequestService.liftRestriction(request.tenantId, restrictionId, {
        liftedBy: request.user.sub, liftReasonCode: body.liftReasonCode, subjectInformedAt: new Date(body.subjectInformedAt),
      });
      await fastify.audit.record({
        tenantId: request.tenantId, entityType: 'processing_restriction', entityId: restrictionId, actionType: 'update', actorType: 'user',
        actorId: request.user.sub, actorDisplayName: request.user.displayName, correlationId: request.id,
        reasonCode: body.liftReasonCode,
        beforeValue: { liftedAt: null },
        afterValue: { personId: lifted.personId, restrictionTypeCode: lifted.restrictionTypeCode, liftReasonCode: body.liftReasonCode, subjectInformedAt: body.subjectInformedAt },
      });
      await reply.code(204).send();
    },
  );

  // ── Releases (BL-285, SME-33): the DPO lets one flow through a
  //    processing-paused restriction on an Art. 18(2) ground. ───────────────

  fastify.get(
    '/rights-restrictions',
    {
      schema: {
        querystring: Type.Object({ personId: Type.String({ minLength: 1 }) }),
        response: { 200: Type.Object({ restrictions: Type.Array(ActiveRestrictionSchema), outboundFlows: Type.Array(Type.String()) }) },
      },
      preHandler: [requirePermission('rights-restriction:manage')],
    },
    async (request, reply) => {
      const { personId } = request.query as { personId: string };
      const restrictions = await fastify.restrictionGuard.active(request.tenantId, personId);
      await reply.send({
        restrictions: restrictions.map((r) => ({
          ...r, appliedAt: r.appliedAt.toISOString(),
          releases: r.releases.map((x) => ({ ...x, releasedAt: x.releasedAt.toISOString() })),
        })),
        outboundFlows: outboundFlowCodes(),
      });
    },
  );

  fastify.post(
    '/rights-restrictions/:restrictionId/releases',
    {
      schema: {
        params: Type.Object({ restrictionId: Type.String() }),
        body: Type.Object({
          flowCode:   Type.String({ minLength: 1, description: 'An outbound flow code (GET /rights-restrictions lists them)' }),
          groundCode: Type.String({ minLength: 1, description: 'A restriction-release-ground code: the Art. 18(2) ground' }),
        }, { additionalProperties: false }),
        response: { 201: Type.Object({ releaseId: Type.String() }), 404: ErrorSchema, 409: ErrorSchema, 422: ErrorSchema },
      },
      preHandler: [requirePermission('rights-restriction:manage')],
    },
    async (request, reply) => {
      const { restrictionId } = request.params as { restrictionId: string };
      const body = request.body as { flowCode: string; groundCode: string };
      if (await fastify.valueSetService.validateFieldValue('processing_restriction_release', 'ground_code', body.groundCode, request.tenantId) !== true) {
        throw new ValidationError(`groundCode '${body.groundCode}' is not a restriction-release-ground`);
      }
      const releaseId = await fastify.rightsRequestService.releaseFlow(request.tenantId, restrictionId, body, request.user.sub);
      await fastify.audit.record({
        tenantId: request.tenantId, entityType: 'processing_restriction', entityId: restrictionId, actionType: 'update', actorType: 'user',
        actorId: request.user.sub, actorDisplayName: request.user.displayName, correlationId: request.id,
        fieldName: 'release', reasonCode: body.groundCode,
        source: { entityType: 'processing_restriction_release', entityId: releaseId },
        afterValue: { flowCode: body.flowCode, groundCode: body.groundCode },
      });
      await reply.code(201).send({ releaseId });
    },
  );

  // ── Art. 19 (ADR-040 3, BL-602): who has the person's data, and the notices. ──

  const NoticeSchema = Type.Object({
    deliveryItemId: Type.String(), flowCode: Type.String(), targetSystem: Type.String(), statusCode: Type.String(),
    notice: Type.String(), createdAt: Type.String(), deliveredAt: Type.Union([Type.String(), Type.Null()]),
  });

  fastify.get(
    '/rights-restrictions/recipients',
    {
      schema: {
        querystring: Type.Object({ personId: Type.String({ minLength: 1 }) }),
        response: { 200: Type.Array(Type.Object({ flowCode: Type.String(), targetSystem: Type.String() })) },
      },
      preHandler: [requirePermission('rights-restriction:manage')],
    },
    async (request, reply) => {
      const { personId } = request.query as { personId: string };
      await reply.send(await fastify.restrictionNotices.recipients(request.tenantId, personId));
    },
  );

  fastify.get(
    '/rights-restrictions/:restrictionId/notices',
    {
      schema: { params: Type.Object({ restrictionId: Type.String() }), response: { 200: Type.Array(NoticeSchema) } },
      preHandler: [requirePermission('rights-restriction:manage')],
    },
    async (request, reply) => {
      const { restrictionId } = request.params as { restrictionId: string };
      const items = await fastify.deliveryService.noticesFor(request.tenantId, restrictionId);
      await reply.send(items.map((i) => ({
        deliveryItemId: i.deliveryItemId, flowCode: i.flowCode, targetSystem: i.targetSystem, statusCode: i.statusCode,
        notice: String(i.payload['notice']), createdAt: i.createdAt.toISOString(), deliveredAt: i.deliveredAt?.toISOString() ?? null,
      })));
    },
  );

  fastify.post(
    '/restriction-notices/:deliveryItemId/accepted-exception',
    {
      schema: {
        params: Type.Object({ deliveryItemId: Type.String() }),
        body: Type.Object({
          reasonCode: Type.String({ minLength: 1, description: 'A restriction-notice-exception-reason code' }),
          sourceEntityType: Type.String({ minLength: 1, description: 'The record holding the reasoning, for example rights_decision' }),
          sourceEntityId: Type.String({ format: 'uuid' }),
        }, { additionalProperties: false }),
        response: { 204: Type.Null(), 404: ErrorSchema, 409: ErrorSchema, 422: ErrorSchema },
      },
      preHandler: [requirePermission('rights-restriction:manage')],
    },
    async (request, reply) => {
      const { deliveryItemId } = request.params as { deliveryItemId: string };
      const body = request.body as { reasonCode: string; sourceEntityType: string; sourceEntityId: string };
      await fastify.deliveryService.acceptNoticeException(request.tenantId, deliveryItemId,
        { reasonCode: body.reasonCode, source: { entityType: body.sourceEntityType, entityId: body.sourceEntityId } }, request.user.sub);
      await fastify.audit.record({
        tenantId: request.tenantId, entityType: 'delivery_item', entityId: deliveryItemId, actionType: 'update', actorType: 'user',
        actorId: request.user.sub, actorDisplayName: request.user.displayName, correlationId: request.id,
        fieldName: 'status_code', reasonCode: body.reasonCode, afterValue: { statusCode: 'accepted-exception' },
        source: { entityType: body.sourceEntityType, entityId: body.sourceEntityId },
      });
      await reply.code(204).send();
    },
  );

  fastify.post(
    '/rights-restriction-releases/:releaseId/withdraw',
    {
      schema: { params: Type.Object({ releaseId: Type.String() }), response: { 204: Type.Null(), 404: ErrorSchema, 409: ErrorSchema } },
      preHandler: [requirePermission('rights-restriction:manage')],
    },
    async (request, reply) => {
      const { releaseId } = request.params as { releaseId: string };
      const withdrawn = await fastify.rightsRequestService.withdrawRelease(request.tenantId, releaseId, request.user.sub);
      await fastify.audit.record({
        tenantId: request.tenantId, entityType: 'processing_restriction', entityId: withdrawn.restrictionId, actionType: 'update', actorType: 'user',
        actorId: request.user.sub, actorDisplayName: request.user.displayName, correlationId: request.id,
        fieldName: 'release', reasonCode: 'release-withdrawn',
        source: { entityType: 'processing_restriction_release', entityId: releaseId },
        afterValue: { flowCode: withdrawn.flowCode, withdrawn: true },
      });
      await reply.code(204).send();
    },
  );

  fastify.post(
    '/retention-schedules',
    {
      schema: { body: CreateScheduleBody, response: { 201: Type.Object({ retentionScheduleId: Type.String() }) } },
      preHandler: [requirePermission('retention:enforce')],
    },
    async (request, reply) => {
      const body = request.body as { entityType: string; retentionPeriodMonths: string; triggerEventCode?: string; description?: string };
      const retentionScheduleId = await fastify.rightsRequestService.createSchedule(request.tenantId, body.entityType, body.retentionPeriodMonths, body.triggerEventCode, body.description);
      await reply.code(201).send({ retentionScheduleId });
    },
  );

  fastify.post(
    '/retention-schedules/:scheduleId/assignments',
    {
      schema: {
        params: Type.Object({ scheduleId: Type.String() }),
        body: AssignScheduleBody,
        response: { 201: Type.Object({ retentionAssignmentId: Type.String() }) },
      },
      preHandler: [requirePermission('retention:enforce')],
    },
    async (request, reply) => {
      const { scheduleId } = request.params as { scheduleId: string };
      const body = request.body as { entityType: string; entityId: string; scheduledDisposalDate?: string };
      const retentionAssignmentId = await fastify.rightsRequestService.assignSchedule(request.tenantId, scheduleId, body.entityType, body.entityId, body.scheduledDisposalDate);
      await reply.code(201).send({ retentionAssignmentId });
    },
  );

  fastify.post(
    '/retention-assignments/:assignmentId/holds',
    {
      schema: {
        params: Type.Object({ assignmentId: Type.String() }),
        body: PlaceHoldBody,
        response: { 201: Type.Object({ holdId: Type.String() }) },
      },
      preHandler: [requirePermission('retention:enforce')],
    },
    async (request, reply) => {
      const { assignmentId } = request.params as { assignmentId: string };
      const { holdReasonCode } = request.body as { holdReasonCode: string };
      const holdId = await fastify.rightsRequestService.placeHold(request.tenantId, assignmentId, holdReasonCode, request.user.sub);
      await fastify.audit.record({
        tenantId: request.tenantId, entityType: 'record_hold', entityId: holdId, actionType: 'create', actorType: 'user',
        actorId: request.user.sub, actorDisplayName: request.user.displayName, correlationId: request.id,
        reasonCode: holdReasonCode, source: { entityType: 'retention_assignment', entityId: assignmentId },
      });
      await reply.code(201).send({ holdId });
    },
  );

  // BL-186: a hold ends when its reason does (an appeal, complaint or
  // ombudsman case closing, an ICO complaint resolved). Lifting one lets the
  // disposal sweep and a leaver's account move on; the hold stays as history.
  fastify.post(
    '/retention-holds/:holdId/lift',
    {
      schema: {
        params: Type.Object({ holdId: Type.String({ format: 'uuid' }) }),
        response: { 200: Type.Object({ holdId: Type.String() }), 404: ErrorSchema, 409: ErrorSchema },
      },
      preHandler: [requirePermission('retention:enforce')],
    },
    async (request, reply) => {
      const { holdId } = request.params as { holdId: string };
      await fastify.rightsRequestService.liftHold(request.tenantId, holdId, request.user.sub);
      await fastify.audit.record({
        tenantId: request.tenantId, entityType: 'record_hold', entityId: holdId, actionType: 'update', actorType: 'user',
        actorId: request.user.sub, actorDisplayName: request.user.displayName, correlationId: request.id,
        fieldName: 'lifted_at', reasonCode: 'hold-lifted',
      });
      await reply.send({ holdId });
    },
  );

  fastify.post(
    '/retention-assignments/:assignmentId/disposition',
    {
      schema: {
        params: Type.Object({ assignmentId: Type.String() }),
        body: RecordDispositionBody,
        response: { 201: Type.Object({ dispositionId: Type.String() }), 422: ErrorSchema },
      },
      preHandler: [requirePermission('retention:enforce')],
    },
    async (request, reply) => {
      const { assignmentId } = request.params as { assignmentId: string };
      const body = request.body as { dispositionTypeCode: string; evidenceRef?: string };
      const dispositionId = await fastify.rightsRequestService.recordDisposition(request.tenantId, assignmentId, body.dispositionTypeCode, request.user.sub, body.evidenceRef);

      await fastify.audit.record({
        tenantId:         request.tenantId,
        entityType:       'record_disposition',
        entityId:         dispositionId,
        actionType:       'create',
        actorType:        'user',
        actorId:          request.user.sub,
        actorDisplayName: request.user.displayName,
        correlationId:    request.id,
      });

      await reply.code(201).send({ dispositionId });
    },
  );
}
