import { Type } from '@sinclair/typebox';
import { requireAnyPermission, requirePermission } from '@revelation-srs/auth';
import { hasPermission } from '@revelation-srs/domain';
import type { FastifyInstance, FastifyRequest } from 'fastify';

import { externalProfileView } from '../platform/governance/external-examiner-service.js';

/**
 * BL-266, BL-267, BL-556: external-examiner appointments, the examiner's
 * query log, the sign-off history and the external view of a board's pack.
 */
const AppointmentSchema = Type.Object({
  appointmentId:     Type.String(),
  examinerPersonId:  Type.String(),
  homeInstitution:   Type.String(),
  termStart:         Type.String(),
  termEnd:           Type.String(),
  conflictsDeclared: Type.Union([Type.String(), Type.Null()]),
  examBoardIds:      Type.Array(Type.String()),
  appointedBy:       Type.String(),
  appointedAt:       Type.String(),
  endedAt:           Type.Union([Type.String(), Type.Null()]),
  endReason:         Type.Union([Type.String(), Type.Null()]),
});

const QuerySchema = Type.Object({
  queryId:       Type.String(),
  examBoardId:   Type.String(),
  appointmentId: Type.String(),
  queryText:     Type.String(),
  raisedBy:      Type.String(),
  raisedAt:      Type.String(),
  responseText:  Type.Union([Type.String(), Type.Null()]),
  respondedBy:   Type.Union([Type.String(), Type.Null()]),
  respondedAt:   Type.Union([Type.String(), Type.Null()]),
});

const SignoffSchema = Type.Object({
  signoffId:        Type.String(),
  statusCode:       Type.String(),
  reason:           Type.Union([Type.String(), Type.Null()]),
  commentary:       Type.Union([Type.String(), Type.Null()]),
  examinerPersonId: Type.Union([Type.String(), Type.Null()]),
  recordedBy:       Type.String(),
  onBehalfReason:   Type.Union([Type.String(), Type.Null()]),
  signedOffAt:      Type.String(),
});

const iso = (d: Date | null) => (d ? d.toISOString() : null);
const tags = ['exam-boards'];

export function externalExaminerRoutes(fastify: FastifyInstance): void {
  const service = () => fastify.externalExaminerService;
  const internal = (request: FastifyRequest) => hasPermission(request.user.roles, 'exam-board:read');

  // ── Appointments ────────────────────────────────────────────────────────────

  fastify.post('/external-examiner-appointments', {
    schema: {
      tags, summary: 'Appoint an external examiner to named boards for a term (BL-266)',
      body: Type.Object({
        examinerPersonId: Type.String({ format: 'uuid' }),
        homeInstitution:  Type.String({ minLength: 1 }),
        termStart:        Type.String({ format: 'date' }),
        termEnd:          Type.String({ format: 'date' }),
        examBoardIds:     Type.Array(Type.String({ format: 'uuid' }), { minItems: 1 }),
        conflictsDeclared: Type.Optional(Type.String()),
      }),
      response: { 201: Type.Object({ appointmentId: Type.String() }) },
    },
    preHandler: [requirePermission('external-examiner:appoint')],
  }, async (request, reply) => {
    const body = request.body as { examinerPersonId: string; homeInstitution: string; termStart: string; termEnd: string; examBoardIds: string[]; conflictsDeclared?: string };
    const appointmentId = await service().appoint(request.tenantId, body, request.user.sub);
    await fastify.audit.record({
      tenantId: request.tenantId, entityType: 'external_examiner_appointment', entityId: appointmentId, actionType: 'create',
      actorType: 'user', actorId: request.user.sub, actorDisplayName: request.user.displayName, correlationId: request.id,
    });
    await reply.code(201).send({ appointmentId });
  });

  fastify.post('/external-examiner-appointments/:appointmentId/end', {
    schema: {
      tags, summary: 'End an external examiner\'s appointment early, with the reason',
      params: Type.Object({ appointmentId: Type.String({ format: 'uuid' }) }),
      body: Type.Object({ reason: Type.String({ minLength: 1 }) }),
    },
    preHandler: [requirePermission('external-examiner:appoint')],
  }, async (request, reply) => {
    const { appointmentId } = request.params as { appointmentId: string };
    await service().end(request.tenantId, appointmentId, (request.body as { reason: string }).reason, request.user.sub);
    await fastify.audit.record({
      tenantId: request.tenantId, entityType: 'external_examiner_appointment', entityId: appointmentId, actionType: 'update',
      actorType: 'user', actorId: request.user.sub, actorDisplayName: request.user.displayName, correlationId: request.id,
    });
    await reply.code(204).send();
  });

  fastify.get('/external-examiner-appointments', {
    schema: {
      tags, summary: 'List external-examiner appointments, by board or examiner',
      querystring: Type.Object({ examBoardId: Type.Optional(Type.String({ format: 'uuid' })), examinerPersonId: Type.Optional(Type.String({ format: 'uuid' })) }),
      response: { 200: Type.Array(AppointmentSchema) },
    },
    preHandler: [requirePermission('external-examiner:read')],
  }, async (request, reply) => {
    const q = request.query as { examBoardId?: string; examinerPersonId?: string };
    const rows = await service().list(request.tenantId, q);
    await reply.send(rows.map((r) => ({ ...r, appointedAt: r.appointedAt.toISOString(), endedAt: iso(r.endedAt) })));
  });

  fastify.get('/external-examiner-appointments/mine', {
    schema: { tags, summary: 'The signed-in external examiner\'s own appointments', response: { 200: Type.Array(AppointmentSchema) } },
    preHandler: [requirePermission('exam-board:read:appointed')],
  }, async (request, reply) => {
    const personId = request.user.srsPersonId;
    const rows = personId ? await service().list(request.tenantId, { examinerPersonId: personId }) : [];
    await reply.send(rows.map((r) => ({ ...r, appointedAt: r.appointedAt.toISOString(), endedAt: iso(r.endedAt) })));
  });

  // ── The external view of a board's pack (BL-556) ────────────────────────────

  fastify.get('/exam-boards/:boardId/external-view', {
    schema: {
      tags, summary: 'The board pack as an external examiner sees it: student numbers, EC and misconduct as indicators only (SME-47)',
      params: Type.Object({ boardId: Type.String({ format: 'uuid' }) }),
      response: { 200: Type.Object({
        examBoardId: Type.String(), dataPackId: Type.String(), packHash: Type.Union([Type.String(), Type.Null()]), showNames: Type.Boolean(),
        candidates: Type.Array(Type.Record(Type.String(), Type.Unknown())),
      }) },
    },
    preHandler: [requireAnyPermission('exam-board:read', 'exam-board:read:appointed')],
  }, async (request, reply) => {
    const { boardId } = request.params as { boardId: string };
    if (!internal(request)) await service().appointmentFor(request.tenantId, request.user.srsPersonId, boardId);
    const pack = await fastify.boardService.getDataPack(boardId, request.tenantId);
    const profiles = await fastify.boardService.listCandidateProfiles(boardId, request.tenantId);
    const showNames = await service().showNames(request.tenantId);
    await reply.send({
      examBoardId: boardId, dataPackId: pack.dataPackId, packHash: pack.packHash, showNames,
      candidates: profiles.map((p) => externalProfileView(p.profileData, showNames)),
    });
  });

  // ── Sign-off history ────────────────────────────────────────────────────────

  fastify.get('/exam-boards/:boardId/external-examiner-signoffs', {
    schema: {
      tags, summary: 'Every external-examiner sign-off on the board, oldest first; the latest is the one that counts',
      params: Type.Object({ boardId: Type.String({ format: 'uuid' }) }),
      response: { 200: Type.Array(SignoffSchema) },
    },
    preHandler: [requireAnyPermission('exam-board:read', 'exam-board:read:appointed')],
  }, async (request, reply) => {
    const { boardId } = request.params as { boardId: string };
    if (!internal(request)) await service().appointmentFor(request.tenantId, request.user.srsPersonId, boardId);
    const rows = await service().listSignoffs(request.tenantId, boardId);
    await reply.send(rows.map((r) => ({
      signoffId: r.id, statusCode: r.statusCode, reason: r.reason, commentary: r.commentary, examinerPersonId: r.examinerPersonId,
      recordedBy: r.actorId, onBehalfReason: r.onBehalfReason, signedOffAt: r.signedOffAt.toISOString(),
    })));
  });

  // ── Query log ───────────────────────────────────────────────────────────────

  fastify.post('/exam-boards/:boardId/external-examiner-queries', {
    schema: {
      tags, summary: 'An appointed external examiner raises a query on the board',
      params: Type.Object({ boardId: Type.String({ format: 'uuid' }) }),
      body: Type.Object({ queryText: Type.String({ minLength: 1 }) }),
      response: { 201: Type.Object({ queryId: Type.String() }) },
    },
    preHandler: [requirePermission('exam-board:read:appointed')],
  }, async (request, reply) => {
    const { boardId } = request.params as { boardId: string };
    const queryId = await service().raiseQuery(request.tenantId, boardId, request.user.srsPersonId, (request.body as { queryText: string }).queryText, request.user.sub);
    await fastify.audit.record({
      tenantId: request.tenantId, entityType: 'external_examiner_query', entityId: queryId, actionType: 'create',
      actorType: 'user', actorId: request.user.sub, actorDisplayName: request.user.displayName, correlationId: request.id,
    });
    await reply.code(201).send({ queryId });
  });

  fastify.post('/exam-boards/:boardId/external-examiner-queries/:queryId/response', {
    schema: {
      tags, summary: 'Answer an external examiner\'s query',
      params: Type.Object({ boardId: Type.String({ format: 'uuid' }), queryId: Type.String({ format: 'uuid' }) }),
      body: Type.Object({ responseText: Type.String({ minLength: 1 }) }),
    },
    preHandler: [requirePermission('exam-board:write')],
  }, async (request, reply) => {
    const { boardId, queryId } = request.params as { boardId: string; queryId: string };
    await service().respond(request.tenantId, boardId, queryId, (request.body as { responseText: string }).responseText, request.user.sub);
    await fastify.audit.record({
      tenantId: request.tenantId, entityType: 'external_examiner_query', entityId: queryId, actionType: 'update',
      actorType: 'user', actorId: request.user.sub, actorDisplayName: request.user.displayName, correlationId: request.id,
    });
    await reply.code(204).send();
  });

  fastify.get('/exam-boards/:boardId/external-examiner-queries', {
    schema: {
      tags, summary: 'The board\'s external-examiner query log; an examiner sees their own appointment\'s queries',
      params: Type.Object({ boardId: Type.String({ format: 'uuid' }) }),
      response: { 200: Type.Array(QuerySchema) },
    },
    preHandler: [requireAnyPermission('exam-board:read', 'exam-board:read:appointed')],
  }, async (request, reply) => {
    const { boardId } = request.params as { boardId: string };
    const appointmentId = internal(request) ? undefined : await service().appointmentFor(request.tenantId, request.user.srsPersonId, boardId);
    const rows = await service().listQueries(request.tenantId, boardId, appointmentId);
    await reply.send(rows.map((r) => ({ ...r, raisedAt: r.raisedAt.toISOString(), respondedAt: iso(r.respondedAt) })));
  });
}
