import { Type } from '@sinclair/typebox';
import { requireAnyPermission, requirePermission } from '@revelation-srs/auth';
import { ConflictError, ForbiddenError, hasPermission, NotFoundError } from '@revelation-srs/domain';
import type { FastifyInstance, FastifyRequest } from 'fastify';

import {
  type OpenStatusCaseInput,
  type StatusCaseConditionDto,
  type StatusCaseDto,
} from '../platform/status-cases/status-case-service.js';

const ErrorSchema = Type.Object({ type: Type.String(), title: Type.String(), status: Type.Number(), detail: Type.Optional(Type.String()) });
const Nullable = <T extends ReturnType<typeof Type.String>>(t: T) => Type.Union([t, Type.Null()]);
const DateString = Type.String({ pattern: '^\\d{4}-\\d{2}-\\d{2}$' });

const ConditionSchema = Type.Object({
  conditionId: Type.String(), statusCaseId: Type.String(), conditionTypeCode: Type.String(), description: Type.String(),
  dueDate: Nullable(Type.String()), statusCode: Type.String(), evidenceRef: Nullable(Type.String()),
  resolvedBy: Nullable(Type.String()), resolvedAt: Nullable(Type.String()), resolutionNote: Nullable(Type.String()),
  ownerRoleCode: Nullable(Type.String()), sourceCode: Type.String(),
});
const UnclosedLeaverSchema = Type.Object({
  enrolmentId: Type.String(), personId: Type.String(), statusCode: Type.String(), endedOn: Nullable(Type.String()),
  daysSinceEnd: Type.Union([Type.Integer(), Type.Null()]), closureCaseId: Nullable(Type.String()), openItems: Type.Integer(),
  studentNumber: Nullable(Type.String()), studentName: Nullable(Type.String()),
});
const RetrospectiveEffectSchema = Type.Object({
  slcFunded: Type.Boolean(), sponsored: Type.Boolean(),
  feeLiabilities: Type.Array(Type.Object({ academicYear: Type.String(), statusCode: Type.String(), feeBandCode: Nullable(Type.String()) })),
  notes: Type.Array(Type.String()),
});
const RetrospectiveProposalSchema = Type.Object({
  decisionReason: Type.String(), studentReason: Type.Optional(Nullable(Type.String())), effectiveDate: Type.String(), returnDate: Nullable(Type.String()), sponsorAwareOn: Type.Optional(Nullable(Type.String())),
  lastAttendanceDate: Type.Optional(Nullable(Type.String())), expectedEndDate: Type.Optional(Nullable(Type.String())),
  daysBack: Type.Integer(), limitDays: Type.Integer(), effect: RetrospectiveEffectSchema,
});

const CaseSchema = Type.Object({
  statusCaseId: Type.String(), businessCaseId: Type.String(), enrolmentId: Type.String(), personId: Type.String(),
  caseTypeCode: Type.String(), initiatedByCode: Type.String(), reasonCategoryCode: Nullable(Type.String()),
  requestedEffectiveDate: Type.String(), expectedReturnDate: Nullable(Type.String()),
  requestedLastAttendanceDate: Type.Optional(Nullable(Type.String({ description: 'BL-215: the last date of attendance given when the case was opened; the approval uses it unless the decider gives another' }))),
  destinationProgrammeId: Nullable(Type.String()), destinationModeOfStudyCode: Nullable(Type.String()),
  destinationStudyIntensityPercent: Type.Union([Type.Integer(), Type.Null()]),
  transferKinds: Type.Array(Type.String()),
  warnings: Type.Array(Type.String()),
  creditMappings: Type.Array(Type.Object({
    recognisedCreditId: Type.String(), moduleId: Nullable(Type.String()), creditValue: Type.Integer(), statusCode: Type.String(), sourceDescription: Type.String(),
  })),
  relatedCaseId: Nullable(Type.String()), institutionalOutcomeRef: Nullable(Type.String()), statusCode: Type.String(),
  decidedBy: Nullable(Type.String()), decidedAt: Nullable(Type.String()), decisionReason: Nullable(Type.String()),
  studentReason: Nullable(Type.String({ description: 'The reason written for the student and shown in their decision notice; decisionReason is for staff only' })),
  approvedEffectiveDate: Nullable(Type.String()), approvedReturnDate: Nullable(Type.String()),
  approvedLastAttendanceDate: Nullable(Type.String({ description: 'BL-215: the last date of attendance an approved withdrawal, interruption or suspension recorded' })),
  approvedExpectedEndDate: Nullable(Type.String({ description: 'BL-218: the expected end date an approved return or transfer set' })),
  rescindedAt: Nullable(Type.String()), rescindedBy: Nullable(Type.String()), rescindReason: Nullable(Type.String()),
  retrospectiveReasonCode: Nullable(Type.String()), retrospectiveProposedBy: Nullable(Type.String()), retrospectiveProposedAt: Nullable(Type.String()),
  retrospectiveProposal: Type.Union([RetrospectiveProposalSchema, Type.Null()]),
  retrospectiveConfirmedBy: Nullable(Type.String()), retrospectiveConfirmedAt: Nullable(Type.String()),
  retrospectiveConfirmerRoles: Type.Array(Type.String()),
  ukviAwareness: Type.Union([Type.Object({
    defaultDate: Type.String({ description: 'SME-80: the date the UKVI report clock starts if the case is decided today and no earlier date is recorded' }),
    openedOn: Type.String({ description: 'The date the case was opened; an effective date before it needs sponsorAwareOn' }),
  }), Type.Null()]),
  enrolmentStatusTransitionId: Nullable(Type.String()), createdBy: Type.String(), createdAt: Type.String(), openedAutomatically: Type.Boolean(),
  assessments: Type.Array(Type.Object({
    assessmentId: Type.String(), assessorRoleCode: Type.String(), outcomeCode: Type.String(),
    note: Nullable(Type.String()), assessedBy: Type.String(), assessedAt: Type.String(),
  })),
  conditions: Type.Array(ConditionSchema),
  outstandingReturnConditions: Type.Array(ConditionSchema),
  /** The student, for readers without student-record access (ADR-017). */
  subject: Type.Optional(Type.Object({
    personId: Type.String(), studentNumber: Type.String(), studentName: Type.String(),
    programmeCode: Nullable(Type.String()), programmeTitle: Nullable(Type.String()),
  })),
});

/**
 * Student status cases (BPR-D04): interruption, suspension, return,
 * withdrawal, transfer and leaver closure. A student may request their own
 * interruption, return, withdrawal or transfer; the registry decides.
 */
export function statusCaseRoutes(fastify: FastifyInstance): void {
  fastify.get('/status-cases', {
    schema: { response: { 200: Type.Array(CaseSchema) } },
    preHandler: [requirePermission('status-case:read')],
  }, async (request, reply) => {
    const cases = await fastify.statusCaseService.listOpen(request.tenantId);
    for (const c of cases) await audit(fastify, request, c.statusCaseId, 'read', 'Listed in the open status-case queue');
    const subjects = await fastify.statusCaseService.subjects(request.tenantId, cases.map((c) => c.enrolmentId));
    await reply.send(cases.map((c) => ({ ...wireFor(request, c), subject: subjects.get(c.enrolmentId) })));
  });

  fastify.get('/enrolments/:enrolmentId/status-cases', {
    schema: { params: Type.Object({ enrolmentId: Type.String() }), response: { 200: Type.Array(CaseSchema), 403: ErrorSchema, 404: ErrorSchema } },
    preHandler: [requireAnyPermission('status-case:read', 'status-case:request:own')],
  }, async (request, reply) => {
    const { enrolmentId } = request.params as { enrolmentId: string };
    await assertEnrolmentAccess(fastify, request, enrolmentId, 'status-case:read');
    const cases = await fastify.statusCaseService.listForEnrolment(request.tenantId, enrolmentId);
    for (const c of cases) await audit(fastify, request, c.statusCaseId, 'read', 'Read with the enrolment');
    await reply.send(cases.map((c) => wireFor(request, c)));
  });

  fastify.get('/enrolments/:enrolmentId/status-case-options', {
    schema: {
      params: Type.Object({ enrolmentId: Type.String() }),
      response: { 200: Type.Object({
        enrolmentStatusCode: Type.String(),
        requestableTypes: Type.Array(Type.String()),
        openCaseId: Nullable(Type.String()),
        returnFrom: Type.Union([Type.Object({
          statusCaseId: Type.String(), caseTypeCode: Type.String(),
          approvedEffectiveDate: Nullable(Type.String()), approvedReturnDate: Nullable(Type.String()),
          outstandingConditions: Type.Array(ConditionSchema),
        }), Type.Null()]),
        sponsored: Type.Boolean(),
      }), 403: ErrorSchema, 404: ErrorSchema },
    },
    preHandler: [requireAnyPermission('status-case:read', 'status-case:request:own')],
  }, async (request, reply) => {
    const { enrolmentId } = request.params as { enrolmentId: string };
    await assertEnrolmentAccess(fastify, request, enrolmentId, 'status-case:read');
    const forStudent = !hasPermission(request.user.roles, 'status-case:write');
    const options = await fastify.statusCaseService.requestOptions(request.tenantId, enrolmentId, forStudent);
    await reply.send({ ...options, returnFrom: options.returnFrom ? { ...options.returnFrom, outstandingConditions: options.returnFrom.outstandingConditions.map(conditionToWire) } : null });
  });

  // ADR-037 item 2 (BL-566): recorded changes not yet in effect, e.g. "from 1 January: intermitting".
  fastify.get('/enrolments/:enrolmentId/pending-changes', {
    schema: {
      params: Type.Object({ enrolmentId: Type.String() }),
      response: { 200: Type.Array(Type.Object({
        effectiveFrom: Type.String(), statusCode: Type.String(), programmeId: Nullable(Type.String()), modeOfStudyCode: Type.String(),
        studyIntensityPercent: Type.Union([Type.Integer(), Type.Null()]),
        changes: Type.Record(Type.String(), Type.Object({ from: Type.Unknown(), to: Type.Unknown() })),
        recordedAt: Type.String(), changeKind: Nullable(Type.String()), scheduledEffectId: Nullable(Type.String()),
      })), 403: ErrorSchema, 404: ErrorSchema },
    },
    preHandler: [requireAnyPermission('status-case:read', 'status-case:request:own')],
  }, async (request, reply) => {
    const { enrolmentId } = request.params as { enrolmentId: string };
    await assertEnrolmentAccess(fastify, request, enrolmentId, 'status-case:read');
    const pending = await fastify.enrolmentService.pendingChanges(enrolmentId, request.tenantId);
    await reply.send(pending.map((p) => ({ ...p, effectiveFrom: p.effectiveFrom.toISOString(), recordedAt: p.recordedAt.toISOString() })));
  });

  fastify.post('/enrolments/:enrolmentId/status-cases', {
    schema: {
      params: Type.Object({ enrolmentId: Type.String() }),
      body: Type.Object({
        caseTypeCode: Type.Union(['interruption', 'suspension', 'return', 'withdrawal', 'transfer', 'leaver-closure', 'reinstatement'].map((c) => Type.Literal(c))),
        initiatedByCode: Type.Optional(Type.Union([Type.Literal('student'), Type.Literal('institution')])),
        reasonCategoryCode: Type.Optional(Type.String()),
        requestedEffectiveDate: DateString,
        expectedReturnDate: Type.Optional(DateString),
        lastAttendanceDate: Type.Optional({ ...DateString, description: 'BL-215: the last date the student attended, if known; the approval uses it unless the decider gives another' }),
        destinationProgrammeId: Type.Optional(Type.String()),
        destinationModeOfStudyCode: Type.Optional(Type.String()),
        destinationStudyIntensityPercent: Type.Optional(Type.Integer({ minimum: 1, maximum: 100 })),
        relatedCaseId: Type.Optional(Type.String()),
        institutionalOutcomeRef: Type.Optional(Type.String({ maxLength: 200 })),
      }),
      response: { 201: CaseSchema, 403: ErrorSchema, 404: ErrorSchema, 409: ErrorSchema, 422: ErrorSchema },
    },
    preHandler: [requireAnyPermission('status-case:write', 'status-case:request:own')],
  }, async (request, reply) => {
    const { enrolmentId } = request.params as { enrolmentId: string };
    const body = request.body as Omit<OpenStatusCaseInput, 'initiatedByCode'> & { initiatedByCode?: 'student' | 'institution' };
    const staff = hasPermission(request.user.roles, 'status-case:write');
    await assertEnrolmentAccess(fastify, request, enrolmentId, 'status-case:write');
    if (!staff && !(await fastify.statusCaseService.studentRequestableTypes(request.tenantId)).includes(body.caseTypeCode)) {
      throw new ForbiddenError(`A student cannot ask for a ${body.caseTypeCode} here: ask the registry`);
    }
    const input: OpenStatusCaseInput = { ...body, initiatedByCode: staff ? (body.initiatedByCode ?? 'institution') : 'student' };
    const created = await fastify.statusCaseService.openCase(request.tenantId, enrolmentId, input, request.user.sub);
    await audit(fastify, request, created.statusCaseId, 'create', `Opened ${created.caseTypeCode} case`);
    await reply.code(201).send(wireFor(request, created));
  });

  fastify.get('/status-cases/:statusCaseId', {
    schema: { params: Type.Object({ statusCaseId: Type.String() }), response: { 200: CaseSchema, 403: ErrorSchema, 404: ErrorSchema } },
    preHandler: [requireAnyPermission('status-case:read', 'status-case:request:own')],
  }, async (request, reply) => {
    const { statusCaseId } = request.params as { statusCaseId: string };
    const found = await fastify.statusCaseService.getCase(request.tenantId, statusCaseId);
    await assertEnrolmentAccess(fastify, request, found.enrolmentId, 'status-case:read');
    await audit(fastify, request, statusCaseId, 'read', 'Read the case');
    const subjects = await fastify.statusCaseService.subjects(request.tenantId, [found.enrolmentId]);
    await reply.send({ ...wireFor(request, found), subject: subjects.get(found.enrolmentId) });
  });

  fastify.post('/status-cases/:statusCaseId/assessments', {
    schema: {
      params: Type.Object({ statusCaseId: Type.String() }),
      body: Type.Object({ assessorRoleCode: Type.String(), outcomeCode: Type.String(), note: Type.Optional(Type.String({ maxLength: 2000 })) }),
      response: { 200: CaseSchema, 403: ErrorSchema, 404: ErrorSchema, 409: ErrorSchema, 422: ErrorSchema },
    },
    preHandler: [requirePermission('status-case:assess')],
  }, async (request, reply) => {
    const { statusCaseId } = request.params as { statusCaseId: string };
    const updated = await fastify.statusCaseService.addAssessment(request.tenantId, statusCaseId, request.body as never, request.user.sub, request.user.roles);
    await audit(fastify, request, statusCaseId, 'update', 'Recorded assessment');
    await reply.send(wireFor(request, updated));
  });

  fastify.post('/status-cases/:statusCaseId/conditions', {
    schema: {
      params: Type.Object({ statusCaseId: Type.String() }),
      body: Type.Object({ conditionTypeCode: Type.String(), description: Type.String({ minLength: 1, maxLength: 1000 }), dueDate: Type.Optional(DateString), ownerRoleCode: Type.Optional(Type.String()) }),
      response: { 200: CaseSchema, 404: ErrorSchema, 409: ErrorSchema, 422: ErrorSchema },
    },
    preHandler: [requireAnyPermission('status-case:write', 'status-case:decide')],
  }, async (request, reply) => {
    const { statusCaseId } = request.params as { statusCaseId: string };
    const updated = await fastify.statusCaseService.addCondition(request.tenantId, statusCaseId, request.body as never, request.user.sub);
    await audit(fastify, request, statusCaseId, 'update', 'Added condition');
    await reply.send(wireFor(request, updated));
  });

  // BL-230 (BP-02-012 F3): withdrawn and graduated enrolments whose closure is not approved, oldest first.
  fastify.get('/leaver-closures/unclosed', {
    schema: { response: { 200: Type.Array(UnclosedLeaverSchema) } },
    preHandler: [requirePermission('status-case:read')],
  }, async (request, reply) => {
    const rows = await fastify.statusCaseService.listUnclosedLeavers(request.tenantId);
    const subjects = await fastify.statusCaseService.subjects(request.tenantId, rows.map((r) => r.enrolmentId));
    await reply.send(rows.map((r) => ({ ...r, studentNumber: subjects.get(r.enrolmentId)?.studentNumber ?? null, studentName: subjects.get(r.enrolmentId)?.studentName ?? null })));
  });

  // BL-230 (F4): generate again, adding items for what has appeared since the closure opened.
  fastify.post('/status-cases/:statusCaseId/closure-items', {
    schema: {
      params: Type.Object({ statusCaseId: Type.String() }),
      response: { 200: CaseSchema, 404: ErrorSchema, 409: ErrorSchema },
    },
    preHandler: [requireAnyPermission('status-case:write', 'status-case:decide')],
  }, async (request, reply) => {
    const { statusCaseId } = request.params as { statusCaseId: string };
    const found = await fastify.statusCaseService.getCase(request.tenantId, statusCaseId);
    if (found.caseTypeCode !== 'leaver-closure' || found.statusCode !== 'requested') throw new ConflictError('Closure items are generated only for an open leaver closure');
    const added = await fastify.statusCaseService.generateClosureItems(request.tenantId, statusCaseId);
    if (added > 0) await audit(fastify, request, statusCaseId, 'update', `Generated ${added} closure items`);
    await reply.send(wireFor(request, await fastify.statusCaseService.getCase(request.tenantId, statusCaseId)));
  });

  fastify.post('/status-case-conditions/:conditionId/resolution', {
    schema: {
      params: Type.Object({ conditionId: Type.String() }),
      body: Type.Object({
        statusCode: Type.Union([Type.Literal('met'), Type.Literal('waived')]),
        note: Type.Optional(Type.String({ maxLength: 1000 })), evidenceRef: Type.Optional(Type.String({ maxLength: 200 })),
      }),
      response: { 200: ConditionSchema, 404: ErrorSchema, 409: ErrorSchema, 422: ErrorSchema },
    },
    preHandler: [requireAnyPermission('status-case:write', 'status-case:decide')],
  }, async (request, reply) => {
    const { conditionId } = request.params as { conditionId: string };
    const resolved = await fastify.statusCaseService.resolveCondition(request.tenantId, conditionId, request.body as never, request.user.sub);
    await audit(fastify, request, resolved.statusCaseId, 'update', `Condition ${resolved.statusCode}`);
    await reply.send(conditionToWire(resolved));
  });

  fastify.post('/status-cases/:statusCaseId/decision', {
    schema: {
      params: Type.Object({ statusCaseId: Type.String() }),
      body: Type.Object({
        decisionCode: Type.Union([Type.Literal('approved'), Type.Literal('rejected')]),
        reason: Type.String({ minLength: 1, maxLength: 2000 }),
        effectiveDate: Type.Optional(DateString), returnDate: Type.Optional(DateString),
        lastAttendanceDate: Type.Optional({ ...DateString, description: 'BL-215: the last date the student attended, on or before the effective date. Required to approve a withdrawal, interruption or suspension (except one opened by a non-registration decision); sent to SLC' }),
        expectedEndDate: Type.Optional({ ...DateString, description: 'BL-218: the new expected end date, after the effective date. Required to approve a return or transfer' }),
        retrospectiveReasonCode: Type.Optional(Type.String({ minLength: 1, maxLength: 80 })),
        studentReason: Type.Optional(Type.String({ minLength: 1, maxLength: 2000, description: 'The reason the student sees in their decision notice. Required to refuse, to decide a case the institution started, and to approve dates other than those requested; never the staff reason' })),
        sponsorAwareOn: Type.Optional({ ...DateString, description: 'Sponsored students (SME-80): the date the institution knew of, or agreed to, the change; the UKVI report is due 10 working days after it. Defaults to the date a student asked to withdraw, otherwise today; may be earlier, never later; required when the effective date is before the case was opened' }),
      }),
      response: { 200: CaseSchema, 404: ErrorSchema, 409: ErrorSchema, 422: ErrorSchema },
    },
    preHandler: [requirePermission('status-case:decide')],
  }, async (request, reply) => {
    const { statusCaseId } = request.params as { statusCaseId: string };
    const decided = await fastify.statusCaseService.decide(request.tenantId, statusCaseId, request.body as never, request.user.sub);
    const held = decided.statusCode === 'requested' && decided.retrospectiveProposedBy === request.user.sub;
    await audit(fastify, request, statusCaseId, 'update', held ? 'Retrospective approval proposed; a second decider must confirm' : `Case ${decided.statusCode}`);
    await reply.send(wireFor(request, decided));
  });

  // BL-216 (SME-30): how far back a date is against the limit, and its funding effect, before deciding.
  fastify.get('/status-cases/:statusCaseId/retrospective-check', {
    schema: {
      params: Type.Object({ statusCaseId: Type.String() }),
      querystring: Type.Object({ effectiveDate: DateString }),
      response: { 200: Type.Object({ daysBack: Type.Integer(), limitDays: Type.Integer(), beyondLimit: Type.Boolean(), effect: RetrospectiveEffectSchema }), 404: ErrorSchema },
    },
    preHandler: [requirePermission('status-case:decide')],
  }, async (request, reply) => {
    const { statusCaseId } = request.params as { statusCaseId: string };
    const { effectiveDate } = request.query as { effectiveDate: string };
    await reply.send(await fastify.statusCaseService.retrospectiveCheck(request.tenantId, statusCaseId, effectiveDate));
  });

  // BL-216: someone else, in a role the institution names (statusCase.retrospectiveConfirmerRoles), confirms an approval dated beyond the limit.
  fastify.post('/status-cases/:statusCaseId/retrospective-confirmation', {
    schema: {
      params: Type.Object({ statusCaseId: Type.String() }),
      response: { 200: CaseSchema, 403: ErrorSchema, 404: ErrorSchema, 409: ErrorSchema, 422: ErrorSchema },
    },
    // Seeing the case is the floor; the service checks the confirmer roles.
    preHandler: [requirePermission('status-case:read')],
  }, async (request, reply) => {
    const { statusCaseId } = request.params as { statusCaseId: string };
    const confirmed = await fastify.statusCaseService.confirmRetrospective(request.tenantId, statusCaseId, { actorId: request.user.sub, roles: request.user.roles });
    await audit(fastify, request, statusCaseId, 'update', 'Retrospective approval confirmed by a second decider');
    await reply.send(wireFor(request, confirmed));
  });

  // ADR-037 item 6 (BL-565): an approved change is rescinded before it takes effect.
  fastify.post('/status-cases/:statusCaseId/rescission', {
    schema: {
      params: Type.Object({ statusCaseId: Type.String() }),
      body: Type.Object({ reason: Type.String({ minLength: 1, maxLength: 2000 }) }),
      response: { 200: CaseSchema, 404: ErrorSchema, 409: ErrorSchema, 422: ErrorSchema },
    },
    preHandler: [requirePermission('status-case:decide')],
  }, async (request, reply) => {
    const { statusCaseId } = request.params as { statusCaseId: string };
    const { reason } = request.body as { reason: string };
    const rescinded = await fastify.statusCaseService.rescind(request.tenantId, statusCaseId, reason, request.user.sub);
    await audit(fastify, request, statusCaseId, 'update', 'Approved change rescinded before it took effect');
    await reply.send(wireFor(request, rescinded));
  });

  fastify.post('/status-cases/:statusCaseId/withdrawal', {
    schema: { params: Type.Object({ statusCaseId: Type.String() }), response: { 200: CaseSchema, 403: ErrorSchema, 404: ErrorSchema, 409: ErrorSchema } },
    preHandler: [requireAnyPermission('status-case:write', 'status-case:request:own')],
  }, async (request, reply) => {
    const { statusCaseId } = request.params as { statusCaseId: string };
    const found = await fastify.statusCaseService.getCase(request.tenantId, statusCaseId);
    await assertEnrolmentAccess(fastify, request, found.enrolmentId, 'status-case:write');
    if (!hasPermission(request.user.roles, 'status-case:write') && found.createdBy !== request.user.sub) {
      throw new ForbiddenError('Only the requester can withdraw this case');
    }
    const withdrawn = await fastify.statusCaseService.withdrawCase(request.tenantId, statusCaseId, request.user.sub);
    await audit(fastify, request, statusCaseId, 'update', 'Case withdrawn');
    await reply.send(wireFor(request, withdrawn));
  });
}

/** Staff with the staff permission see any enrolment; a student only their own. */
async function assertEnrolmentAccess(fastify: FastifyInstance, request: FastifyRequest, enrolmentId: string, staffPermission: string) {
  if (hasPermission(request.user.roles, staffPermission as never)) return;
  const enrolment = await fastify.enrolmentService.getEnrolment(enrolmentId, request.tenantId);
  if (!enrolment) throw new NotFoundError('Enrolment', enrolmentId);
  if (!request.user.srsPersonId || enrolment.personId !== request.user.srsPersonId) {
    throw new ForbiddenError('You can only see or request status changes for your own enrolment');
  }
}

async function audit(fastify: FastifyInstance, request: FastifyRequest, entityId: string, actionType: 'read' | 'create' | 'update', reasonText: string) {
  await fastify.audit.record({
    tenantId: request.tenantId, entityType: 'student_status_case', entityId, actionType, actorType: 'user',
    actorId: request.user.sub, actorDisplayName: request.user.displayName, correlationId: request.id, reasonText,
  });
}

function conditionToWire(c: StatusCaseConditionDto) {
  return { ...c, resolvedAt: c.resolvedAt?.toISOString() ?? null };
}

/**
 * SME-31 (BL-221): what each reader sees of a status case. A reason category
 * such as health is special-category data, and free-text notes say more.
 * - full: the registry (whoever may decide), everything;
 * - academic: the academic assessors (programme approver, PGR administrator),
 *   the category and the notes;
 * - regulatory: the category, not the notes (the UKVI row has its own route);
 * - finance: status and dates, neither category nor notes;
 * - own: the student, their own category and the reason written for them,
 *   no staff notes and no staff identifiers.
 * Personal tutors hold no status-case:read until a tutor's tutees are recorded
 * (SME-31 limits them to their own tutees; BL-718).
 */
type CaseView = 'full' | 'academic' | 'regulatory' | 'finance' | 'own';

function caseViewFor(request: FastifyRequest): CaseView {
  const roles = request.user.roles;
  if (hasPermission(roles, 'status-case:decide')) return 'full';
  if (roles.includes('programme-approver') || roles.includes('pgr-administrator')) return 'academic';
  if (roles.includes('regulatory-officer')) return 'regulatory';
  if (hasPermission(roles, 'status-case:read')) return 'finance';
  return 'own';
}

function wireFor(request: FastifyRequest, c: StatusCaseDto) {
  const wire = caseToWire(c);
  const view = caseViewFor(request);
  if (view === 'full' || view === 'academic') return wire;
  const noNotes = {
    ...wire,
    decisionReason: null,
    rescindReason: null,
    assessments: wire.assessments.map((a) => ({ ...a, note: null })),
    retrospectiveProposal: wire.retrospectiveProposal ? { ...wire.retrospectiveProposal, decisionReason: '' } : null,
    conditions: wire.conditions.map((x) => ({ ...x, resolutionNote: null })),
    outstandingReturnConditions: wire.outstandingReturnConditions.map((x) => ({ ...x, resolutionNote: null })),
  };
  if (view === 'regulatory') return noNotes;
  if (view === 'finance') return { ...noNotes, reasonCategoryCode: null };
  // The student's own case: their category and the student reason; nothing staff wrote for staff, and no staff names.
  const staffFree = (x: typeof wire.conditions[number]) => ({ ...x, resolutionNote: null, resolvedBy: null });
  return {
    ...noNotes,
    decidedBy: null, rescindedBy: null, retrospectiveProposedBy: null, retrospectiveConfirmedBy: null,
    retrospectiveProposal: null,
    assessments: [],
    conditions: wire.conditions.map(staffFree),
    outstandingReturnConditions: wire.outstandingReturnConditions.map(staffFree),
  };
}

function caseToWire(c: StatusCaseDto) {
  return {
    ...c,
    decidedAt: c.decidedAt?.toISOString() ?? null,
    rescindedAt: c.rescindedAt?.toISOString() ?? null,
    retrospectiveProposedAt: c.retrospectiveProposedAt?.toISOString() ?? null,
    retrospectiveConfirmedAt: c.retrospectiveConfirmedAt?.toISOString() ?? null,
    createdAt: c.createdAt.toISOString(),
    assessments: c.assessments.map((a) => ({ ...a, assessedAt: a.assessedAt.toISOString() })),
    conditions: c.conditions.map(conditionToWire),
    outstandingReturnConditions: c.outstandingReturnConditions.map(conditionToWire),
  };
}
