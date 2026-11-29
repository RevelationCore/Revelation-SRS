import { Type } from '@sinclair/typebox';
import { requireAnyPermission, requirePermission } from '@revelation-srs/auth';
import { hasPermission, ValidationError } from '@revelation-srs/domain';
import type { FastifyInstance } from 'fastify';

import type {
  IngestMarkInput,
  MarkDto,
  UpdateMarkInput,
} from '../platform/assessment/mark-service.js';

const ErrorSchema = Type.Object({
  type: Type.String(),
  title: Type.String(),
  status: Type.Number(),
  detail: Type.Optional(Type.String()),
});

const MarkSchema = Type.Object({
  markId: Type.String(),
  moduleRegistrationId: Type.String(),
  assessmentComponentId: Type.String(),
  assessmentSubmissionId: Type.Union([Type.String(), Type.Null()]),
  attemptNumber: Type.Number(),
  rawMark: Type.Number(),
  adjustedMark: Type.Number(),
  penaltyApplied: Type.Boolean(),
  penaltyPercent: Type.Union([Type.Number(), Type.Null()]),
  locked: Type.Boolean(),
  sourceSystem: Type.Union([Type.String(), Type.Null()]),
  actorId: Type.String(),
  validFrom: Type.String(),
  validTo: Type.Union([Type.String(), Type.Null()]),
  recordedAt: Type.String(),
  recordedUntil: Type.Union([Type.String(), Type.Null()]),
  changeReasonCode: Type.Union([Type.String(), Type.Null()]),
  changeNote: Type.Union([Type.String(), Type.Null()]),
});

const IngestMarkBody = Type.Object({
  assessmentComponentId: Type.String(),
  rawMark: Type.Number({ minimum: 0, maximum: 100 }),
  attemptNumber: Type.Optional(Type.Integer({ minimum: 1 })),
  sourceSystem: Type.Optional(Type.String()),
  sourceReference: Type.Optional(Type.String()),
  submittedAt: Type.Optional(Type.String({ format: 'date-time' })),
  dueAt: Type.Optional(Type.String({ format: 'date-time' })),
  rawPayload: Type.Optional(Type.Record(Type.String(), Type.Unknown())),
});

// A correction carries a coded reason; any note stays on the mark version,
// never in the audit trail or on the event (BL-489). Unknown fields, such as
// the free-text 'reason' this used to take, are refused rather than dropped.
const UpdateMarkBody = Type.Object({
  rawMark: Type.Optional(Type.Number({ minimum: 0, maximum: 100 })),
  reasonCode: Type.String({ minLength: 1, description: 'A mark-change-reason code' }),
  note: Type.Optional(Type.String({ maxLength: 500, description: "Required when reasonCode is 'other'. No diagnosis, allegation or third-party detail." })),
  submittedAt: Type.Optional(Type.String({ format: 'date-time' })),
  dueAt: Type.Optional(Type.String({ format: 'date-time' })),
}, { additionalProperties: false });

export function markRoutes(fastify: FastifyInstance): void {
  fastify.get(
    '/module-registrations/:moduleRegistrationId/marks',
    {
      schema: {
        params: Type.Object({ moduleRegistrationId: Type.String() }),
        response: { 200: Type.Array(MarkSchema), 404: ErrorSchema },
      },
      preHandler: [requirePermission('mark:read:all')],
    },
    async (request, reply) => {
      const { moduleRegistrationId } = request.params as { moduleRegistrationId: string };
      const marks = await fastify.markService.listMarks(moduleRegistrationId, request.tenantId);
      await reply.send(marks.map(markToWire));
    },
  );

  fastify.post(
    '/module-registrations/:moduleRegistrationId/marks',
    {
      schema: {
        params: Type.Object({ moduleRegistrationId: Type.String() }),
        body: IngestMarkBody,
        response: {
          200: Type.Object({ markId: Type.String() }),
          201: Type.Object({ markId: Type.String() }),
          404: ErrorSchema,
          422: ErrorSchema,
        },
      },
      // ADR-032: staff with mark:write, or the VLE connector, whose
      // mark:record-from-vle records VLE marks only, each with its reference.
      preHandler: [requireAnyPermission('mark:write', 'mark:record-from-vle')],
    },
    async (request, reply) => {
      const { moduleRegistrationId } = request.params as { moduleRegistrationId: string };
      const body = request.body as IngestMarkInput;
      if (!hasPermission(request.user.roles, 'mark:write')) {
        if (body.sourceSystem !== 'vle' || !body.sourceReference) {
          await reply.code(422).type('application/problem+json').send({
            type: 'https://srs.example.com/errors/unprocessable', title: 'VLE mark required', status: 422,
            detail: 'The VLE connector records marks with sourceSystem vle and the VLE submission reference (sourceReference)', instance: request.url,
          });
          return;
        }
        // The submission reference makes a repeat idempotent.
        const existing = await fastify.markService.findMarkBySource(request.tenantId, moduleRegistrationId, 'vle', body.sourceReference);
        if (existing) {
          await reply.code(200).send({ markId: existing });
          return;
        }
      }
      const markId = await fastify.markService.ingestMark(
        request.tenantId,
        moduleRegistrationId,
        body,
        request.user.sub,
      );

      await fastify.audit.record({
        tenantId: request.tenantId,
        entityType: 'mark',
        entityId: markId,
        actionType: 'create',
        actorType: 'user',
        actorId: request.user.sub,
        actorDisplayName: request.user.displayName,
        correlationId: request.id,
      });

      await reply.code(201).send({ markId });
    },
  );

  fastify.get(
    '/marks/:markId/history',
    {
      schema: {
        params: Type.Object({ markId: Type.String() }),
        response: { 200: Type.Array(MarkSchema) },
      },
      preHandler: [requirePermission('mark:read:all')],
    },
    async (request, reply) => {
      const { markId } = request.params as { markId: string };
      const history = await fastify.markService.getMarkHistory(markId, request.tenantId);
      await reply.send(history.map(markToWire));
    },
  );

  fastify.patch(
    '/marks/:markId',
    {
      schema: {
        params: Type.Object({ markId: Type.String() }),
        body: UpdateMarkBody,
        response: { 204: Type.Null(), 403: ErrorSchema, 404: ErrorSchema, 422: ErrorSchema },
      },
      preHandler: [requirePermission('mark:write')],
    },
    async (request, reply) => {
      const { markId } = request.params as { markId: string };
      const body = request.body as UpdateMarkInput;
      if (await fastify.valueSetService.validateFieldValue('mark', 'change_reason_code', body.reasonCode, request.tenantId) !== true) {
        throw new ValidationError(`reasonCode '${body.reasonCode}' is not a mark-change-reason`);
      }
      if (body.reasonCode === 'other' && !body.note?.trim()) {
        throw new ValidationError("A correction for reason 'other' needs a note");
      }
      await fastify.markService.updateMark(markId, request.tenantId, body, request.user.sub);

      // The coded change only; the note stays on the mark version (BL-489).
      await fastify.audit.record({
        tenantId: request.tenantId,
        entityType: 'mark',
        entityId: markId,
        afterValue: {
          ...(body.rawMark !== undefined ? { rawMark: body.rawMark } : {}),
          ...(body.submittedAt ? { submittedAt: body.submittedAt } : {}),
          ...(body.dueAt ? { dueAt: body.dueAt } : {}),
          reasonCode: body.reasonCode,
        },
        actionType: 'update',
        actorType: 'user',
        actorId: request.user.sub,
        actorDisplayName: request.user.displayName,
        correlationId: request.id,
        reasonCode: body.reasonCode,
      });

      await reply.code(204).send();
    },
  );
}

function markToWire(mark: MarkDto) {
  return {
    ...mark,
    validFrom: mark.validFrom.toISOString(),
    validTo: mark.validTo?.toISOString() ?? null,
    recordedAt: mark.recordedAt.toISOString(),
    recordedUntil: mark.recordedUntil?.toISOString() ?? null,
  };
}
