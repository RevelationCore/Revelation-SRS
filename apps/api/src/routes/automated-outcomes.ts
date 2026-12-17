import { Type } from '@sinclair/typebox';
import { requirePermission } from '@revelation-srs/auth';
import type { FastifyInstance } from 'fastify';
import type { AutomatedOutcome } from '@revelation-srs/db';

const ErrorSchema = Type.Object({ type: Type.String(), title: Type.String(), status: Type.Number(), detail: Type.Optional(Type.String()) });
const OutcomeSchema = Type.Object({
  outcomeId: Type.String(), personId: Type.String(), siteCode: Type.String(), familyCode: Type.String(),
  subjectType: Type.String(), subjectId: Type.String(), proposed: Type.Record(Type.String(), Type.Unknown()),
  statusCode: Type.String(), decisionRoleCode: Type.String(), workflowInstanceId: Type.Union([Type.String(), Type.Null()]),
  decidedBy: Type.Union([Type.String(), Type.Null()]), createdAt: Type.String(),
});

const toWire = (o: AutomatedOutcome) => ({
  outcomeId: o.id, personId: o.personId, siteCode: o.siteCode, familyCode: o.familyCode, subjectType: o.subjectType, subjectId: o.subjectId,
  proposed: o.proposed, statusCode: o.statusCode, decisionRoleCode: o.decisionRoleCode, workflowInstanceId: o.workflowInstanceId,
  decidedBy: o.decidedBy, createdAt: o.createdAt.toISOString(),
});

/**
 * Automated outcomes a restriction stopped (ADR-040 4, BL-603): listed for
 * the caller's decision roles, and decided by a holder of the site's role.
 * Nothing names the restriction.
 */
export function automatedOutcomeRoutes(fastify: FastifyInstance): void {
  fastify.get('/automated-outcomes', {
    schema: { querystring: Type.Object({ personId: Type.Optional(Type.String()) }), response: { 200: Type.Array(OutcomeSchema) } },
    preHandler: [requirePermission('automated-outcome:decide')],
  }, async (request, reply) => {
    const { personId } = request.query as { personId?: string };
    const rows = await fastify.automatedOutcomeGate.list(request.tenantId, { roles: request.user.roles, ...(personId ? { personId } : {}) });
    await reply.send(rows.map(toWire));
  });

  fastify.post('/automated-outcomes/:outcomeId/decision', {
    schema: {
      params: Type.Object({ outcomeId: Type.String() }),
      body: Type.Object({ decisionCode: Type.Union([Type.Literal('approved'), Type.Literal('rejected')]) }, { additionalProperties: false }),
      response: { 200: OutcomeSchema, 403: ErrorSchema, 404: ErrorSchema, 409: ErrorSchema },
    },
    preHandler: [requirePermission('automated-outcome:decide')],
  }, async (request, reply) => {
    const { outcomeId } = request.params as { outcomeId: string };
    const { decisionCode } = request.body as { decisionCode: 'approved' | 'rejected' };
    const outcome = await fastify.automatedOutcomeGate.decideReview(request.tenantId, outcomeId, decisionCode, { sub: request.user.sub, roles: request.user.roles });
    await fastify.audit.record({
      tenantId: request.tenantId, entityType: 'automated_outcome', entityId: outcomeId, actionType: 'update', actorType: 'user',
      actorId: request.user.sub, actorDisplayName: request.user.displayName, correlationId: request.id,
      fieldName: 'status_code', reasonCode: decisionCode, afterValue: { statusCode: outcome.statusCode },
    });
    await reply.send(toWire(outcome));
  });
}
