import { Type } from '@sinclair/typebox';
import { requirePermission } from '@revelation-srs/auth';
import type { FastifyInstance } from 'fastify';

import type { HesaReturnDto, HesaSubmissionRequestDto, HesaValidationReportPayload } from '../platform/regulatory/hesa-service.js';
import { HesaSidService } from '../platform/regulatory/hesa-sid.js';

import { PendingDecisionSchema, pendingDecision } from './workflow-decision-response.js';

const ErrorSchema = Type.Object({
  type: Type.String(),
  title: Type.String(),
  status: Type.Number(),
  detail: Type.Optional(Type.String()),
});

const HesaReturnSchema = Type.Object({
  returnId: Type.String(),
  academicYear: Type.String(),
  statusCode: Type.String(),
  submittedAt: Type.Union([Type.String(), Type.Null()]),
  validatedAt: Type.Union([Type.String(), Type.Null()]),
  submissionReference: Type.Union([Type.String(), Type.Null()]),
  amendmentOfId: Type.Union([Type.String(), Type.Null()]),
  generatedBy: Type.String(),
  generatedAt: Type.String(),
  recordCount: Type.Number(),
  validationSummary: Type.Object({
    blockingErrorCount: Type.Number(),
    warningCount: Type.Number(),
  }),
});

const ValidationResultSchema = Type.Object({
  isValid: Type.Boolean(),
  errors: Type.Array(Type.Object({
    field: Type.String(),
    enrolmentId: Type.Union([Type.String(), Type.Null()]),
    message: Type.String(),
  })),
  warnings: Type.Array(Type.Object({
    field: Type.String(),
    enrolmentId: Type.Union([Type.String(), Type.Null()]),
    message: Type.String(),
  })),
});

export function regulatoryHesaRoutes(fastify: FastifyInstance): void {
  const sids = new HesaSidService(fastify.db);

  // BL-736: allocate a student's HESA SID now (the return also allocates any missing). Needs the UKPRN.
  fastify.post(
    '/students/:personId/hesa-sid',
    {
      schema: {
        params: Type.Object({ personId: Type.String({ format: 'uuid' }) }),
        response: { 200: Type.Object({ sid: Type.String(), allocated: Type.Boolean() }), 404: ErrorSchema, 409: ErrorSchema, 422: ErrorSchema },
      },
      preHandler: [requirePermission('regulatory:write')],
    },
    async (request, reply) => {
      const { personId } = request.params as { personId: string };
      const result = await sids.allocate(request.tenantId, personId, request.user.sub);
      if (result.allocated) {
        await fastify.audit.record({
          tenantId: request.tenantId, entityType: 'person', entityId: personId, fieldName: 'hesa_id', afterValue: { hesaId: result.sid },
          actionType: 'update', actorType: 'user', actorId: request.user.sub, actorDisplayName: request.user.displayName, correlationId: request.id,
        });
      }
      await reply.send(result);
    },
  );

  // BL-736: the SID reference sequence per year of entry; set the last reference a previous system used.
  const SequenceSchema = Type.Object({ entryYear: Type.String(), lastReference: Type.Integer(), updatedAt: Type.String(), updatedBy: Type.String() });
  fastify.get('/regulatory/hesa/sid-sequences', {
    schema: { response: { 200: Type.Array(SequenceSchema) } },
    preHandler: [requirePermission('regulatory:read')],
  }, async (request, reply) => {
    const rows = await sids.listSequences(request.tenantId);
    await reply.send(rows.map((r) => ({ ...r, updatedAt: r.updatedAt.toISOString() })));
  });
  fastify.put('/regulatory/hesa/sid-sequences/:entryYear', {
    schema: {
      params: Type.Object({ entryYear: Type.String({ pattern: '^\\d{2}$', description: 'The last two digits of the year of entry, for example 26 for 2026/27' }) }),
      body: Type.Object({ lastReference: Type.Integer({ minimum: 0, maximum: 999999, description: 'The highest 6-digit reference already used for this year; the next SID takes the one after. Only moves forward' }) }),
      response: { 200: Type.Object({ entryYear: Type.String(), lastReference: Type.Integer() }), 409: ErrorSchema, 422: ErrorSchema },
    },
    preHandler: [requirePermission('regulatory:write')],
  }, async (request, reply) => {
    const { entryYear } = request.params as { entryYear: string };
    const { lastReference } = request.body as { lastReference: number };
    const result = await sids.setSequence(request.tenantId, entryYear, lastReference, request.user.sub);
    await fastify.audit.record({
      tenantId: request.tenantId, entityType: 'hesa_sid_sequence', entityId: request.tenantId, fieldName: `entry_year:${entryYear}`, afterValue: result,
      actionType: 'update', actorType: 'user', actorId: request.user.sub, actorDisplayName: request.user.displayName, correlationId: request.id,
    });
    await reply.send(result);
  });

  fastify.post(
    '/regulatory/hesa/returns',
    {
      schema: {
        body: Type.Object({ academicYear: Type.String({ minLength: 1 }) }),
        response: { 201: Type.Object({ returnId: Type.String() }) },
      },
      preHandler: [requirePermission('regulatory:write')],
    },
    async (request, reply) => {
      const { academicYear } = request.body as { academicYear: string };
      const returnId = await fastify.hesaService.generateStudentReturn(request.tenantId, academicYear, request.user.sub);
      await fastify.audit.record({
        tenantId: request.tenantId,
        entityType: 'hesa_student_return',
        entityId: returnId,
        actionType: 'create',
        actorType: 'user',
        actorId: request.user.sub,
        actorDisplayName: request.user.displayName,
        correlationId: request.id,
      });
      await reply.code(201).send({ returnId });
    },
  );

  fastify.get(
    '/regulatory/hesa/returns',
    {
      schema: {
        querystring: Type.Object({ academicYear: Type.Optional(Type.String()) }),
        response: { 200: Type.Array(HesaReturnSchema) },
      },
      preHandler: [requirePermission('regulatory:read')],
    },
    async (request, reply) => {
      const query = request.query as { academicYear?: string };
      const returns = await fastify.hesaService.listReturns(request.tenantId, query.academicYear);
      await reply.send(returns.map(hesaReturnToWire));
    },
  );

  fastify.get(
    '/regulatory/hesa/returns/:returnId',
    {
      schema: {
        params: Type.Object({ returnId: Type.String() }),
        response: { 200: HesaReturnSchema, 404: ErrorSchema },
      },
      preHandler: [requirePermission('regulatory:read')],
    },
    async (request, reply) => {
      const { returnId } = request.params as { returnId: string };
      const hesaReturn = await fastify.hesaService.getReturn(returnId, request.tenantId);
      await reply.send(hesaReturnToWire(hesaReturn));
    },
  );

  // ADR-040 2.2 (BL-600): the records held back from submission by a processing restriction, with no detail of it.
  fastify.get(
    '/regulatory/hesa/returns/:returnId/restriction-held',
    {
      schema: {
        params: Type.Object({ returnId: Type.String() }),
        response: { 200: Type.Array(Type.Object({ recordId: Type.String(), enrolmentId: Type.String(), personId: Type.String() })), 404: ErrorSchema },
      },
      preHandler: [requirePermission('regulatory:read')],
    },
    async (request, reply) => {
      const { returnId } = request.params as { returnId: string };
      await reply.send(await fastify.hesaService.restrictionHeldRecords(returnId, request.tenantId));
    },
  );

  fastify.post(
    '/regulatory/hesa/returns/:returnId/validate',
    {
      schema: {
        params: Type.Object({ returnId: Type.String() }),
        response: { 200: ValidationResultSchema, 404: ErrorSchema },
      },
      preHandler: [requirePermission('regulatory:write')],
    },
    async (request, reply) => {
      const { returnId } = request.params as { returnId: string };
      const result = await fastify.hesaService.validateReturn(returnId, request.tenantId, request.user.sub);
      await fastify.audit.record({
        tenantId: request.tenantId,
        entityType: 'hesa_student_return',
        entityId: returnId,
        actionType: 'update',
        actorType: 'user',
        actorId: request.user.sub,
        actorDisplayName: request.user.displayName,
        correlationId: request.id,
      });
      await reply.send(result);
    },
  );

  fastify.get(
    '/regulatory/hesa/returns/:returnId/file',
    {
      schema: {
        params: Type.Object({ returnId: Type.String() }),
        response: { 200: Type.String(), 404: ErrorSchema, 422: ErrorSchema },
      },
      preHandler: [requirePermission('regulatory:read')],
    },
    async (request, reply) => {
      const { returnId } = request.params as { returnId: string };
      const file = await fastify.hesaService.generateSubmissionFile(returnId, request.tenantId, request.user.sub);
      await reply.header('content-type', 'application/xml').send(file);
    },
  );

  fastify.post(
    '/regulatory/hesa/returns/:returnId/validation-reports',
    {
      schema: {
        params: Type.Object({ returnId: Type.String() }),
        body: Type.Object({ reportPayload: Type.Record(Type.String(), Type.Unknown()) }),
        response: {
          201: Type.Object({
            reportId: Type.String(),
            assignmentsProcessed: Type.Number(),
            blockingErrorCount: Type.Number(),
            warningCount: Type.Number(),
          }),
          404: ErrorSchema,
        },
      },
      preHandler: [requirePermission('regulatory:write')],
    },
    async (request, reply) => {
      const { returnId } = request.params as { returnId: string };
      const { reportPayload } = request.body as { reportPayload: HesaValidationReportPayload };
      const result = await fastify.hesaService.processValidationReport(returnId, request.tenantId, reportPayload, request.user.sub);
      await fastify.audit.record({
        tenantId: request.tenantId,
        entityType: 'hesa_validation_report',
        entityId: result.reportId,
        actionType: 'create',
        actorType: 'user',
        actorId: request.user.sub,
        actorDisplayName: request.user.displayName,
        correlationId: request.id,
      });
      await reply.code(201).send(result);
    },
  );

  fastify.post(
    '/regulatory/hesa/returns/:returnId/submit',
    {
      schema: {
        params: Type.Object({ returnId: Type.String() }),
        body: Type.Object({ submissionReference: Type.Optional(Type.String()) }),
        response: { 204: Type.Null(), 404: ErrorSchema, 422: ErrorSchema },
      },
      preHandler: [requirePermission('regulatory:write')],
    },
    async (request, reply) => {
      const { returnId } = request.params as { returnId: string };
      const { submissionReference } = request.body as { submissionReference?: string };
      await fastify.hesaService.markSubmitted(returnId, request.tenantId, submissionReference ?? null, request.user.sub);
      await fastify.audit.record({
        tenantId: request.tenantId,
        entityType: 'hesa_student_return',
        entityId: returnId,
        actionType: 'update',
        actorType: 'user',
        actorId: request.user.sub,
        actorDisplayName: request.user.displayName,
        correlationId: request.id,
      });
      await reply.code(204).send();
    },
  );

  fastify.post(
    '/regulatory/hesa/returns/:returnId/amendments',
    {
      schema: {
        params: Type.Object({ returnId: Type.String() }),
        response: { 201: Type.Object({ returnId: Type.String() }), 404: ErrorSchema, 422: ErrorSchema },
      },
      preHandler: [requirePermission('regulatory:write')],
    },
    async (request, reply) => {
      const { returnId } = request.params as { returnId: string };
      const amendmentId = await fastify.hesaService.generateAmendment(returnId, request.tenantId, request.user.sub);
      await fastify.audit.record({
        tenantId: request.tenantId,
        entityType: 'hesa_student_return',
        entityId: amendmentId,
        actionType: 'create',
        actorType: 'user',
        actorId: request.user.sub,
        actorDisplayName: request.user.displayName,
        correlationId: request.id,
      });
      await reply.code(201).send({ returnId: amendmentId });
    },
  );

  // ── Submission approval workflow (BPR-W12 rollout) ──────────────────────────
  const HesaSubmissionRequestSchema = Type.Object({
    workflowInstanceId: Type.String(),
    workflowTaskId:      Type.String(),
    statusCode:          Type.String(),
    context:             Type.Record(Type.String(), Type.Unknown()),
    startedAt:           Type.String(),
  });

  fastify.post(
    '/regulatory/hesa/returns/:returnId/submission-requests',
    {
      schema: {
        params: Type.Object({ returnId: Type.String() }),
        body: Type.Object({
          submissionReference: Type.Optional(Type.String()),
          reason:              Type.Optional(Type.String()),
        }),
        response: { 202: HesaSubmissionRequestSchema, 404: ErrorSchema, 422: ErrorSchema },
      },
      preHandler: [requirePermission('regulatory:write')],
    },
    async (request, reply) => {
      const { returnId } = request.params as { returnId: string };
      const { submissionReference, reason } = request.body as { submissionReference?: string; reason?: string };

      const submissionRequest = await fastify.hesaService.requestReturnSubmission(
        request.tenantId, returnId, request.user.sub, submissionReference, reason,
      );

      await fastify.audit.record({
        tenantId: request.tenantId,
        entityType: 'hesa_student_return',
        entityId: submissionRequest.workflowInstanceId,
        actionType: 'create',
        actorType: 'user',
        actorId: request.user.sub,
        actorDisplayName: request.user.displayName,
        correlationId: request.id,
      });

      await reply.code(202).send(hesaSubmissionRequestToWire(submissionRequest));
    },
  );

  fastify.get(
    '/regulatory/hesa/returns/submission-requests',
    {
      schema: { response: { 200: Type.Array(HesaSubmissionRequestSchema) } },
      preHandler: [requirePermission('regulatory:decide')],
    },
    async (request, reply) => {
      const requests = await fastify.hesaService.listPendingReturnSubmissionRequests(request.tenantId);
      await reply.send(requests.map(hesaSubmissionRequestToWire));
    },
  );

  fastify.post(
    '/regulatory/hesa/returns/submission-requests/:workflowInstanceId/decision',
    {
      schema: {
        params: Type.Object({ workflowInstanceId: Type.String() }),
        body: Type.Object({
          decisionCode: Type.Union([Type.Literal('approved'), Type.Literal('rejected')]),
          reason:       Type.Optional(Type.String()),
        }),
        response: { 202: PendingDecisionSchema, 204: Type.Null(), 404: ErrorSchema, 409: ErrorSchema, 422: ErrorSchema },
      },
      preHandler: [requirePermission('regulatory:decide')],
    },
    async (request, reply) => {
      const { workflowInstanceId } = request.params as { workflowInstanceId: string };
      const { decisionCode, reason } = request.body as { decisionCode: 'approved' | 'rejected'; reason?: string };

      const result = await fastify.hesaService.decideReturnSubmission(
        request.tenantId, workflowInstanceId, decisionCode, request.user.sub, reason,
      );

      await fastify.audit.record({
        tenantId: request.tenantId,
        entityType: 'hesa_student_return',
        entityId: workflowInstanceId,
        actionType: 'update',
        fieldName: 'decision_code',
        afterValue: { decisionCode },
        actorType: 'user',
        actorId: request.user.sub,
        actorDisplayName: request.user.displayName,
        correlationId: request.id,
      });

      if (result.status === 'pending') {
        await reply.code(202).send(pendingDecision(result.commandId));
        return;
      }
      await reply.code(204).send();
    },
  );
}

function hesaSubmissionRequestToWire(submissionRequest: HesaSubmissionRequestDto) {
  return {
    ...submissionRequest,
    startedAt: submissionRequest.startedAt.toISOString(),
  };
}

function hesaReturnToWire(hesaReturn: HesaReturnDto) {
  return {
    returnId: hesaReturn.returnId,
    academicYear: hesaReturn.academicYear,
    statusCode: hesaReturn.statusCode,
    submittedAt: hesaReturn.submittedAt?.toISOString() ?? null,
    validatedAt: hesaReturn.validatedAt?.toISOString() ?? null,
    submissionReference: hesaReturn.submissionReference,
    amendmentOfId: hesaReturn.amendmentOfId,
    generatedBy: hesaReturn.generatedBy,
    generatedAt: hesaReturn.generatedAt.toISOString(),
    recordCount: hesaReturn.recordCount,
    validationSummary: hesaReturn.validationSummary,
  };
}
