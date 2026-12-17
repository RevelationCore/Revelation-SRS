import { Type } from '@sinclair/typebox';
import { requirePermission } from '@revelation-srs/auth';
import { hasPermission } from '@revelation-srs/domain';
import type { FastifyInstance } from 'fastify';

import type { ListDeadlinesOptions } from '../platform/cases/case-deadline-service.js';

const ErrorSchema = Type.Object({ type: Type.String(), title: Type.String(), status: Type.Number(), detail: Type.Optional(Type.String()) });
const Nullable = <T extends ReturnType<typeof Type.String>>(t: T) => Type.Union([t, Type.Null()]);
const DeadlineSchema = Type.Object({
  id: Type.String(), processId: Type.String(), deadlineTypeCode: Type.String(), statutory: Type.Boolean(),
  subjectType: Type.String(), subjectId: Type.String(), businessCaseId: Nullable(Type.String()),
  dueAt: Type.String(), warnAt: Nullable(Type.String()), statusCode: Type.Union([Type.Literal('open'), Type.Literal('missed')]),
  warnedAt: Nullable(Type.String()), missedAt: Nullable(Type.String()), ownerRoleCode: Type.String(), ownerActorId: Nullable(Type.String()),
  escalatedToRoleCode: Nullable(Type.String()), needsAttention: Type.Boolean(),
});

/**
 * The Deadlines queue (ADR-041; BL-581): read-only. A deadline is met, moved
 * or cancelled only by the domain service that owns it, in the case's own
 * transaction (ADR-039). No names: the subject's own page holds them.
 */
export function caseDeadlineRoutes(fastify: FastifyInstance): void {
  fastify.get('/case-deadlines', {
    schema: {
      querystring: Type.Object({
        scope: Type.Optional(Type.Union([Type.Literal('mine'), Type.Literal('team'), Type.Literal('all')])),
        attention: Type.Optional(Type.Boolean()),
        statusCode: Type.Optional(Type.Union([Type.Literal('open'), Type.Literal('missed')])),
        processId: Type.Optional(Type.String()),
        deadlineTypeCode: Type.Optional(Type.String()),
        limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 200 })),
        cursor: Type.Optional(Type.String()),
      }),
      response: { 200: Type.Object({ items: Type.Array(DeadlineSchema), nextCursor: Nullable(Type.String()) }), 403: ErrorSchema, 422: ErrorSchema },
    },
    preHandler: [requirePermission('case-deadline:read')],
  }, async (request, reply) => {
    const query = request.query as ListDeadlinesOptions;
    if (query.scope === 'all' && !hasPermission(request.user.roles, 'case-deadline:read:all')) {
      await reply.code(403).send({ type: 'https://srs.example.com/errors/forbidden', title: 'Forbidden', status: 403, detail: 'Every deadline in the tenant needs case-deadline:read:all' });
      return;
    }
    await reply.send(await fastify.caseDeadlineService.list(request.tenantId, { sub: request.user.sub, roles: request.user.roles }, query));
  });

  fastify.get('/case-deadlines/attention-count', {
    schema: { response: { 200: Type.Object({ count: Type.Integer(), missed: Type.Integer() }) } },
    preHandler: [requirePermission('case-deadline:read')],
  }, async (request, reply) => {
    await reply.send(await fastify.caseDeadlineService.attentionCount(request.tenantId, { sub: request.user.sub, roles: request.user.roles }));
  });
}
