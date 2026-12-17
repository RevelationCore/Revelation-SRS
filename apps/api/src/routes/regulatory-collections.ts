import { Type } from '@sinclair/typebox';
import { requireAnyPermission, requirePermission } from '@revelation-srs/auth';
import type { FastifyInstance } from 'fastify';

const ErrorSchema = Type.Object({
  type:   Type.String(),
  title:  Type.String(),
  status: Type.Number(),
  detail: Type.Optional(Type.String()),
});

const DateString = Type.String({ pattern: '^\\d{4}-\\d{2}-\\d{2}$' });
const CreateCollectionBody = Type.Object({
  regulatorCode:      Type.String(),
  collectionTypeCode: Type.String(),
  academicYear:       Type.String(),
  specificationVersion: Type.Optional(Type.String({ minLength: 1, maxLength: 80, description: 'ADR-018: the specification or coding-manual version the return is made to' })),
  referencePeriodStart: Type.Optional(DateString),
  referencePeriodEnd:   Type.Optional(DateString),
  submissionDeadline:   Type.Optional(DateString),
});

const CreateSnapshotBody = Type.Object({
  sourceTransactionTime: Type.String(),
});

const AddRecordBody = Type.Object({
  enrolmentId:   Type.Optional(Type.String()),
  recordPayload: Type.Record(Type.String(), Type.Unknown()),
});

const AddValidationIssueBody = Type.Object({
  regulatoryRecordId: Type.Optional(Type.String()),
  severityCode:       Type.Union([Type.Literal('blocking'), Type.Literal('warning')]),
  fieldCode:          Type.Optional(Type.String()),
  message:            Type.String(),
});

const SignOffBody = Type.Object({
  collectionSnapshotId: Type.String({ description: 'BL-294: the snapshot being signed off; its records are hashed and frozen' }),
  commentary: Type.Optional(Type.String()),
});

const SubmitBody = Type.Object({
  collectionSnapshotId: Type.String(),
  submissionReference:  Type.Optional(Type.String()),
  channelCode:          Type.Optional(Type.String({ description: 'regulatory-submission-channel-code' })),
  amendsSubmissionId:   Type.Optional(Type.String({ description: 'An earlier submission of the same collection that this one amends' })),
});

const RegulatoryCollectionSchema = Type.Object({
  regulatoryCollectionId: Type.String(),
  regulatorCode:          Type.String(),
  collectionTypeCode:     Type.String(),
  academicYear:           Type.String(),
  statusCode:             Type.String(),
  createdAt:              Type.String(),
  createdBy:              Type.String(),
  specificationVersion:   Type.Union([Type.String(), Type.Null()]),
  referencePeriodStart:   Type.Union([Type.String(), Type.Null()]),
  referencePeriodEnd:     Type.Union([Type.String(), Type.Null()]),
  providerUkprn:          Type.Union([Type.String(), Type.Null()]),
  submissionDeadline:     Type.Union([Type.String(), Type.Null()]),
});

export function regulatoryCollectionsRoutes(fastify: FastifyInstance): void {
  fastify.get(
    '/regulatory/collections',
    {
      schema: {
        querystring: Type.Object({
          regulatorCode: Type.Optional(Type.String()),
          academicYear:  Type.Optional(Type.String()),
        }),
        response: { 200: Type.Array(RegulatoryCollectionSchema) },
      },
      preHandler: [requireAnyPermission('regulatory:read', 'regulatory:write')],
    },
    async (request, reply) => {
      const query = request.query as { regulatorCode?: string; academicYear?: string };
      const collections = await fastify.regulatoryCollectionService.listCollections(request.tenantId, query);
      await reply.send(collections.map((c) => ({ ...c, createdAt: c.createdAt.toISOString() })));
    },
  );

  // ADR-040 2.2 (BL-600): the records held back from submission by a processing restriction.
  fastify.get(
    '/regulatory/collections/:regulatoryCollectionId/restriction-held',
    {
      schema: {
        params: Type.Object({ regulatoryCollectionId: Type.String() }),
        response: { 200: Type.Array(Type.Object({ recordId: Type.String(), enrolmentId: Type.Union([Type.String(), Type.Null()]) })) },
      },
      preHandler: [requireAnyPermission('regulatory:read', 'regulatory:write')],
    },
    async (request, reply) => {
      const { regulatoryCollectionId } = request.params as { regulatoryCollectionId: string };
      await reply.send(await fastify.regulatoryCollectionService.restrictionHeldRecords(request.tenantId, regulatoryCollectionId));
    },
  );

  fastify.post(
    '/regulatory/collections',
    {
      schema: {
        body:     CreateCollectionBody,
        response: { 201: Type.Object({ regulatoryCollectionId: Type.String() }) },
      },
      preHandler: [requirePermission('regulatory:write')],
    },
    async (request, reply) => {
      const body = request.body as { regulatorCode: string; collectionTypeCode: string; academicYear: string; specificationVersion?: string; referencePeriodStart?: string; referencePeriodEnd?: string; submissionDeadline?: string };
      const regulatoryCollectionId = await fastify.regulatoryCollectionService.createCollection(request.tenantId, body, request.user.sub);
      await reply.code(201).send({ regulatoryCollectionId });
    },
  );

  fastify.post(
    '/regulatory/collections/:collectionId/snapshots',
    {
      schema: {
        params:   Type.Object({ collectionId: Type.String() }),
        body:     CreateSnapshotBody,
        response: { 201: Type.Object({ collectionSnapshotId: Type.String() }), 404: ErrorSchema },
      },
      preHandler: [requirePermission('regulatory:write')],
    },
    async (request, reply) => {
      const { collectionId } = request.params as { collectionId: string };
      const { sourceTransactionTime } = request.body as { sourceTransactionTime: string };
      const collectionSnapshotId = await fastify.regulatoryCollectionService.createSnapshot(
        request.tenantId,
        collectionId,
        { sourceTransactionTime: new Date(sourceTransactionTime) },
        request.user.sub,
      );
      await reply.code(201).send({ collectionSnapshotId });
    },
  );

  fastify.post(
    '/regulatory/snapshots/:snapshotId/records',
    {
      schema: {
        params:   Type.Object({ snapshotId: Type.String() }),
        body:     AddRecordBody,
        response: { 201: Type.Object({ regulatoryRecordId: Type.String() }) },
      },
      preHandler: [requirePermission('regulatory:write')],
    },
    async (request, reply) => {
      const { snapshotId } = request.params as { snapshotId: string };
      const body = request.body as { enrolmentId?: string; recordPayload: Record<string, unknown> };
      const regulatoryRecordId = await fastify.regulatoryCollectionService.addRecord(request.tenantId, snapshotId, body, request.user.sub);
      await reply.code(201).send({ regulatoryRecordId });
    },
  );

  fastify.post(
    '/regulatory/collections/:collectionId/validation-issues',
    {
      schema: {
        params:   Type.Object({ collectionId: Type.String() }),
        body:     AddValidationIssueBody,
        response: { 201: Type.Object({ issueId: Type.String() }) },
      },
      preHandler: [requirePermission('regulatory:write')],
    },
    async (request, reply) => {
      const { collectionId } = request.params as { collectionId: string };
      const body = request.body as { regulatoryRecordId?: string; severityCode: string; fieldCode?: string; message: string };
      const issueId = await fastify.regulatoryCollectionService.addValidationIssue(request.tenantId, collectionId, body);
      await reply.code(201).send({ issueId });
    },
  );

  fastify.post(
    '/regulatory/collections/:collectionId/signoff',
    {
      schema: {
        params:   Type.Object({ collectionId: Type.String() }),
        body:     SignOffBody,
        response: { 201: Type.Object({ signoffId: Type.String() }), 403: ErrorSchema, 404: ErrorSchema, 409: ErrorSchema, 422: ErrorSchema },
      },
      // BL-294: an accountable officer signs off, never the person who prepared the snapshot.
      preHandler: [requirePermission('regulatory:sign-off')],
    },
    async (request, reply) => {
      const { collectionId } = request.params as { collectionId: string };
      const { collectionSnapshotId, commentary } = request.body as { collectionSnapshotId: string; commentary?: string };
      const signoffId = await fastify.regulatoryCollectionService.signOff(request.tenantId, collectionId, collectionSnapshotId, request.user.sub, commentary);

      await fastify.audit.record({
        tenantId:         request.tenantId,
        entityType:       'regulatory_collection',
        entityId:         collectionId,
        actionType:       'update',
        actorType:        'user',
        actorId:          request.user.sub,
        actorDisplayName: request.user.displayName,
        correlationId:    request.id,
      });

      await reply.code(201).send({ signoffId });
    },
  );

  fastify.post(
    '/regulatory/collections/:collectionId/submit',
    {
      schema: {
        params:   Type.Object({ collectionId: Type.String() }),
        body:     SubmitBody,
        response: { 201: Type.Object({ submissionId: Type.String() }), 404: ErrorSchema, 409: ErrorSchema, 422: ErrorSchema },
      },
      preHandler: [requirePermission('regulatory:write')],
    },
    async (request, reply) => {
      const { collectionId } = request.params as { collectionId: string };
      const { collectionSnapshotId, submissionReference, channelCode, amendsSubmissionId } = request.body as { collectionSnapshotId: string; submissionReference?: string; channelCode?: string; amendsSubmissionId?: string };
      const submissionId = await fastify.regulatoryCollectionService.submit(request.tenantId, collectionId, collectionSnapshotId, request.user.sub, {
        ...(submissionReference ? { submissionReference } : {}), ...(channelCode ? { channelCode } : {}), ...(amendsSubmissionId ? { amendsSubmissionId } : {}),
      });

      await fastify.audit.record({
        tenantId:         request.tenantId,
        entityType:       'regulatory_submission',
        entityId:         submissionId,
        actionType:       'create',
        actorType:        'user',
        actorId:          request.user.sub,
        actorDisplayName: request.user.displayName,
        correlationId:    request.id,
      });

      await reply.code(201).send({ submissionId });
    },
  );

  // BL-294: the regulator's receipt for a submission.
  fastify.post('/regulatory/submissions/:submissionId/receipt', {
    schema: {
      params: Type.Object({ submissionId: Type.String() }),
      body: Type.Object({ receiptReference: Type.String({ minLength: 1, maxLength: 200, description: 'The regulator\'s acknowledgement reference' }) }),
      response: { 204: Type.Null(), 404: ErrorSchema, 409: ErrorSchema, 422: ErrorSchema },
    },
    preHandler: [requirePermission('regulatory:write')],
  }, async (request, reply) => {
    const { submissionId } = request.params as { submissionId: string };
    const { receiptReference } = request.body as { receiptReference: string };
    await fastify.regulatoryCollectionService.recordReceipt(request.tenantId, submissionId, receiptReference, request.user.sub);
    await fastify.audit.record({
      tenantId: request.tenantId, entityType: 'regulatory_submission', entityId: submissionId, fieldName: 'receipt_reference', afterValue: { receiptReference },
      actionType: 'update', actorType: 'user', actorId: request.user.sub, actorDisplayName: request.user.displayName, correlationId: request.id,
    });
    await reply.code(204).send();
  });

  // BL-294 (BP-07-008): the disposition of a validation issue.
  fastify.post('/regulatory/validation-issues/:issueId/disposition', {
    schema: {
      params: Type.Object({ issueId: Type.String() }),
      body: Type.Object({
        dispositionCode: Type.String({ description: 'regulatory-issue-disposition-code; only valid-exception lets a blocking issue through to sign-off, and it needs a note' }),
        note: Type.Optional(Type.String({ maxLength: 2000 })),
        ownerRoleCode: Type.Optional(Type.String()),
      }),
      response: { 204: Type.Null(), 404: ErrorSchema, 422: ErrorSchema },
    },
    preHandler: [requirePermission('regulatory:write')],
  }, async (request, reply) => {
    const { issueId } = request.params as { issueId: string };
    const body = request.body as { dispositionCode: string; note?: string; ownerRoleCode?: string };
    await fastify.regulatoryCollectionService.disposeIssue(request.tenantId, issueId, body, request.user.sub);
    await fastify.audit.record({
      tenantId: request.tenantId, entityType: 'regulatory_validation_issue', entityId: issueId, fieldName: 'disposition_code',
      afterValue: { dispositionCode: body.dispositionCode, ownerRoleCode: body.ownerRoleCode ?? null },
      actionType: 'update', actorType: 'user', actorId: request.user.sub, actorDisplayName: request.user.displayName, correlationId: request.id,
    });
    await reply.code(204).send();
  });
}
