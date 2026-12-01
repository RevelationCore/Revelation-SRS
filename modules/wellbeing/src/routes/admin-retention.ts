import { Type } from '@sinclair/typebox';
import { requirePermission } from '@revelation-srs/auth';
import { and, eq, inArray, isNotNull, lt, isNull } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';

import { DateText, idParams } from '../http/schemas.js';
import { withWellbeingTenantContext } from '../db/client.js';
import { wellbeingCases } from '../db/schema/wellbeing-case.js';
import { processingPausedPersons } from '../projections/restriction.js';

// ── Route plugin ──────────────────────────────────────────────────────────────

// eslint-disable-next-line @typescript-eslint/require-await
export async function adminRetentionRoutes(fastify: FastifyInstance): Promise<void> {

  // ── PATCH /api/v1/admin/retention/wellbeing-cases/:caseId ────────────────
  //
  // Schedules a retention due date for a wellbeing case.  When the date
  // passes, the case is eligible for closure via the /apply endpoint.
  // Restricted to wellbeing-auditor and registry-administrator.

  fastify.patch<{
    Params: { caseId: string };
    Body: { retentionDueDate: string; lawfulBasisCode?: string; dataClassificationCode?: string };
  }>('/api/v1/admin/retention/wellbeing-cases/:caseId', {
    schema: { tags: ['retention'], summary: 'Set a case retention date', params: idParams('caseId'), body: Type.Object({ retentionDueDate: DateText, lawfulBasisCode: Type.Optional(Type.String()), dataClassificationCode: Type.Optional(Type.String()) }) },
    preHandler: [requirePermission('wellbeing-retention:write')],
  }, async (request, reply) => {
    const { tenantId } = request;
    const { caseId }   = request.params;
    const body         = request.body;

    await withWellbeingTenantContext(
      request.server.wellbeingDb,
      tenantId,
      async (tx) => {
        const [existing] = await tx
          .select({ id: wellbeingCases.id })
          .from(wellbeingCases)
          .where(and(eq(wellbeingCases.tenantId, tenantId), eq(wellbeingCases.id, caseId)));

        if (!existing) {
          throw Object.assign(new Error('Wellbeing case not found'), { statusCode: 404 });
        }

        await tx
          .update(wellbeingCases)
          .set({
            retentionDueDate: new Date(body.retentionDueDate),
            updatedAt:        new Date(),
            ...(body.lawfulBasisCode        !== undefined ? { lawfulBasisCode: body.lawfulBasisCode }               : {}),
            ...(body.dataClassificationCode !== undefined ? { dataClassificationCode: body.dataClassificationCode } : {}),
          })
          .where(and(eq(wellbeingCases.tenantId, tenantId), eq(wellbeingCases.id, caseId)));
      },
    );

    return reply.code(204).send();
  });

  // ── POST /api/v1/admin/retention/apply ───────────────────────────────────
  //
  // Closes the active wellbeing cases whose retention_due_date has passed.
  // A case whose person's processing is paused (a processing-paused
  // restriction in the module's projection) is left open and counted as held
  // (ADR-040 4.7, BL-626); it closes at the first run after the lift.
  // Idempotent — safe to run on a schedule. Counts only, no ids.

  fastify.post('/api/v1/admin/retention/apply', {
    schema: {
      tags: ['retention'], summary: 'Apply retention to cases past their date',
      response: { 200: Type.Object({
        closedCases: Type.Integer({ description: 'Cases closed by this run' }),
        heldCases:   Type.Integer({ description: 'Due cases left open because the person\'s processing is paused (ADR-040 4.7)' }),
      }) },
    },
    preHandler: [requirePermission('wellbeing-retention:write')],
  }, async (request, reply) => {
    const { tenantId } = request;
    const now          = new Date();

    const result = await withWellbeingTenantContext(
      request.server.wellbeingDb,
      tenantId,
      async (tx) => {
        const isDue = and(
          eq(wellbeingCases.tenantId, tenantId),
          eq(wellbeingCases.statusCode, 'active'),
          isNotNull(wellbeingCases.retentionDueDate),
          lt(wellbeingCases.retentionDueDate, now),
          isNull(wellbeingCases.closedAt),
        );
        const due = await tx.select({ id: wellbeingCases.id, personId: wellbeingCases.personId }).from(wellbeingCases).where(isDue);
        const held = await processingPausedPersons(tx, tenantId, [...new Set(due.map((c) => c.personId))]);
        const closable = due.filter((c) => !held.has(c.personId)).map((c) => c.id);

        if (closable.length > 0) {
          await tx
            .update(wellbeingCases)
            .set({ statusCode: 'closed', closedAt: now, updatedAt: now })
            .where(and(isDue, inArray(wellbeingCases.id, closable)));
        }

        return { closedCases: closable.length, heldCases: due.length - closable.length };
      },
    );

    return reply.send(result);
  });
}
