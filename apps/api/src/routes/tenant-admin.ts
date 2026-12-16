import { Type } from '@sinclair/typebox';
import { requirePermission } from '@revelation-srs/auth';
import {
  SETTING_SECTIONS,
  SETTINGS_CATALOGUE,
  storedSettingValue,
  unrecognisedSettings,
  type SettingSectionCode,
} from '@revelation-srs/domain';
import type { FastifyInstance, FastifyRequest } from 'fastify';

import type {
  AcademicRuleDto,
  AcademicRuleProposalDto,
  CreateAcademicRuleInput,
  CreateTenantInput,
  TenantDto,
  UpdateAcademicRuleInput,
  UpdateTenantInput,
} from '../platform/tenant-admin/service.js';

const JsonRecord = Type.Record(Type.String(), Type.Unknown());

const TenantSchema = Type.Object({
  tenantId: Type.String(),
  code: Type.String(),
  name: Type.String(),
  configuration: JsonRecord,
  active: Type.Boolean(),
  createdAt: Type.String(),
});

const AcademicRuleSchema = Type.Object({
  academicRuleId: Type.String(),
  programmeId: Type.Union([Type.String(), Type.Null()]),
  ruleTypeCode: Type.String(),
  ruleKey: Type.String(),
  ruleValue: JsonRecord,
  description: Type.Union([Type.String(), Type.Null()]),
  appliesToLevel: Type.Union([Type.Number(), Type.Null()]),
  validFrom: Type.String(),
  validTo: Type.Union([Type.String(), Type.Null()]),
  recordedAt: Type.String(),
  recordedUntil: Type.Union([Type.String(), Type.Null()]),
});

const ErrorSchema = Type.Object({
  type: Type.String(),
  title: Type.String(),
  status: Type.Number(),
  detail: Type.Optional(Type.String()),
});

/** A 422 that names each setting at fault (BL-632). */
const SettingsErrorSchema = Type.Object({
  ...ErrorSchema.properties,
  errors: Type.Optional(Type.Array(Type.Object({ field: Type.String(), message: Type.String() }))),
});

const SettingOptionSchema = Type.Object({ code: Type.String(), label: Type.String() });

const SettingTypeSchema = Type.Object({
  kind:        Type.Union(['boolean', 'integer', 'text', 'choice', 'choice-list', 'date-time', 'id-list', 'time-zone'].map((k) => Type.Literal(k))),
  min:         Type.Optional(Type.Number()),
  max:         Type.Optional(Type.Number()),
  unit:        Type.Optional(Type.String()),
  maxLength:   Type.Optional(Type.Number()),
  pattern:     Type.Optional(Type.String()),
  patternHint: Type.Optional(Type.String()),
  options:     Type.Optional(Type.Array(SettingOptionSchema)),
  minItems:    Type.Optional(Type.Number()),
});

const SettingsCatalogueSchema = Type.Object({
  sections: Type.Array(Type.Object({ code: Type.String(), title: Type.String(), description: Type.String() })),
  settings: Type.Array(Type.Object({
    key:              Type.String(),
    section:          Type.String(),
    label:            Type.String(),
    type:             SettingTypeSchema,
    default:          Type.Unknown(),
    defaultRationale: Type.String(),
    purpose:          Type.String(),
    effect:           Type.String(),
    consequence:      Type.String(),
    owner:            Type.String(),
    setupDecision:    Type.Boolean(),
    checklistItem:    Type.Union([Type.String(), Type.Null()]),
    reference:        Type.String(),
    value:            Type.Unknown({ description: 'The value in force: the institution’s, or the product default' }),
    source:           Type.Union([Type.Literal('institution'), Type.Literal('product-default'), Type.Literal('not-set')]),
    lastChange:       Type.Union([Type.Object({ changedBy: Type.String(), changedAt: Type.String() }), Type.Null()], { description: 'Who last changed it through the API, and when' }),
  })),
  unrecognised: Type.Array(Type.String(), { description: 'Stored keys the catalogue does not know; they have no effect' }),
});

const UkNation = Type.Union([Type.Literal('england'), Type.Literal('scotland'), Type.Literal('wales'), Type.Literal('northern-ireland')]);
const PlaceOutsideNation = Type.Object({ name: Type.String({ minLength: 1, maxLength: 200 }), nationCode: UkNation });

/** SME-45, SME-56, SME-57 (BL-555): the A-85 and A-93 declaration a production tenant is provisioned on. */
const JurisdictionDeclarationBody = Type.Object({
  nationCode: UkNation,
  ofsRegistrationCategoryCode: Type.Union([Type.Literal('approved-fee-cap'), Type.Literal('approved'), Type.Literal('not-registered')]),
  providerTypeCode: Type.Union([Type.Literal('university'), Type.Literal('alternative-provider'), Type.Literal('further-education-college')]),
  franchisedOrSubcontractedProvision: Type.Boolean(),
  apprenticeshipProvision: Type.Boolean(),
  secondRegulatorProvision: Type.Boolean(),
  teachingLocationsOutsideNation: Type.Optional(Type.Array(PlaceOutsideNation, { maxItems: 100 })),
  partnersOutsideNation: Type.Optional(Type.Array(PlaceOutsideNation, { maxItems: 100 })),
  productOwnerDecisionRef: Type.Optional(Type.String({ minLength: 1, maxLength: 200 })),
});

const JurisdictionDeclarationSchema = Type.Intersect([
  Type.Omit(JurisdictionDeclarationBody, ['teachingLocationsOutsideNation', 'partnersOutsideNation', 'productOwnerDecisionRef']),
  Type.Object({
    declarationId: Type.String(),
    teachingLocationsOutsideNation: Type.Array(PlaceOutsideNation),
    partnersOutsideNation: Type.Array(PlaceOutsideNation),
    productOwnerDecisionRef: Type.Union([Type.String(), Type.Null()]),
    declaredBy: Type.String(),
    declaredAt: Type.String(),
  }),
]);

const TenantBody = Type.Object({
  code: Type.String({ minLength: 1, maxLength: 50 }),
  name: Type.String({ minLength: 1, maxLength: 200 }),
  configuration: Type.Optional(JsonRecord),
  active: Type.Optional(Type.Boolean()),
  declaration: JurisdictionDeclarationBody,
});

const TenantPatchBody = Type.Object({
  name: Type.Optional(Type.String({ minLength: 1, maxLength: 200 })),
  configuration: Type.Optional(JsonRecord),
  active: Type.Optional(Type.Boolean()),
});

const AcademicRuleBody = Type.Object({
  programmeId: Type.Optional(Type.String()),
  ruleTypeCode: Type.String({ minLength: 1, maxLength: 100 }),
  ruleKey: Type.String({ minLength: 1, maxLength: 100 }),
  ruleValue: JsonRecord,
  description: Type.Optional(Type.String()),
  appliesToLevel: Type.Optional(Type.Integer({ minimum: 0 })),
  validFrom: Type.Optional(Type.String({ format: 'date-time' })),
});

const AcademicRulePatchBody = Type.Partial(AcademicRuleBody);

/** SME-16 (BL-467): a proposed academic rule change. */
const RuleProposalSchema = Type.Object({
  proposalId: Type.String(),
  changeKindCode: Type.Union([Type.Literal('create'), Type.Literal('update')]),
  academicRuleId: Type.Union([Type.String(), Type.Null()]),
  proposedValue: Type.Record(Type.String(), Type.Unknown()),
  proposedBy: Type.String(), proposedAt: Type.String(),
  statusCode: Type.Union([Type.Literal('proposed'), Type.Literal('approved'), Type.Literal('rejected')]),
  decidedBy: Type.Union([Type.String(), Type.Null()]), decidedAt: Type.Union([Type.String(), Type.Null()]),
  decisionNote: Type.Union([Type.String(), Type.Null()]), appliedRuleId: Type.Union([Type.String(), Type.Null()]),
});
const proposalWire = (p: AcademicRuleProposalDto) => ({ ...p, proposedAt: p.proposedAt.toISOString(), decidedAt: p.decidedAt?.toISOString() ?? null });

export function tenantAdminRoutes(fastify: FastifyInstance): void {
  fastify.get(
    '/tenants',
    {
      schema: { response: { 200: Type.Array(TenantSchema) } },
      preHandler: [requirePermission('tenant:manage')],
    },
    async (_request, reply) => {
      const tenants = await fastify.tenantAdminService.listTenants();
      await reply.send(tenants.map(tenantToWire));
    },
  );

  fastify.post(
    '/tenants',
    {
      schema: {
        body: TenantBody,
        response: { 201: Type.Object({ tenantId: Type.String() }), 409: ErrorSchema, 422: SettingsErrorSchema },
      },
      preHandler: [requirePermission('tenant:manage')],
    },
    async (request, reply) => {
      const body = request.body as CreateTenantInput;
      const tenantId = await fastify.tenantAdminService.createTenant(body, request.user.sub);

      await fastify.audit.record({
        entityType: 'tenant',
        entityId: tenantId,
        afterValue: { code: body.code, name: body.name, declaration: body.declaration },
        actionType: 'create',
        actorType: 'user',
        actorId: request.user.sub,
        actorDisplayName: request.user.displayName,
        correlationId: request.id,
      });

      await reply.code(201).send({ tenantId });
    },
  );

  fastify.get(
    '/tenants/:tenantId',
    {
      schema: {
        params: Type.Object({ tenantId: Type.String() }),
        response: { 200: TenantSchema, 404: ErrorSchema },
      },
      preHandler: [requirePermission('tenant:manage')],
    },
    async (request, reply) => {
      const { tenantId } = request.params as { tenantId: string };
      const tenant = await fastify.tenantAdminService.getTenant(tenantId);
      if (!tenant) {
        return reply.code(404).send({
          type: 'https://srs.example.com/errors/not-found',
          title: 'Not Found',
          status: 404,
          detail: `Tenant '${tenantId}' not found`,
        });
      }
      await reply.send(tenantToWire(tenant));
    },
  );

  fastify.get(
    '/tenants/:tenantId/jurisdiction-declarations',
    {
      schema: {
        params: Type.Object({ tenantId: Type.String() }),
        response: { 200: Type.Array(JurisdictionDeclarationSchema) },
      },
      preHandler: [requirePermission('tenant:manage')],
    },
    async (request, reply) => {
      const { tenantId } = request.params as { tenantId: string };
      const rows = await fastify.tenantAdminService.listJurisdictionDeclarations(tenantId);
      await reply.send(rows.map((d) => ({ ...d, declaredAt: d.declaredAt.toISOString() })));
    },
  );

  fastify.patch(
    '/tenants/:tenantId',
    {
      schema: {
        params: Type.Object({ tenantId: Type.String() }),
        body: TenantPatchBody,
        response: { 204: Type.Null(), 404: ErrorSchema, 422: SettingsErrorSchema },
      },
      preHandler: [requirePermission('tenant:manage')],
    },
    async (request, reply) => {
      const { tenantId } = request.params as { tenantId: string };
      const body = request.body as UpdateTenantInput;
      await fastify.tenantAdminService.updateTenant(tenantId, body);

      await fastify.audit.record({
        entityType: 'tenant',
        entityId: tenantId,
        afterValue: body,
        actionType: 'update',
        actorType: 'user',
        actorId: request.user.sub,
        actorDisplayName: request.user.displayName,
        correlationId: request.id,
      });

      await reply.code(204).send();
    },
  );

  fastify.get(
    '/tenant/configuration',
    {
      schema: { response: { 200: JsonRecord } },
      preHandler: [requirePermission('config:read')],
    },
    async (request, reply) => {
      const tenant = await fastify.tenantAdminService.getTenant(request.tenantId);
      await reply.send(tenant?.configuration ?? {});
    },
  );

  // BL-399: go-live readiness, per tenant. A failing check is data (200), not an error.
  const ReadinessSchema = Type.Object({
    tenantId: Type.String(),
    ready:    Type.Boolean(),
    checks:   Type.Array(Type.Object({
      checkId:                Type.Literal('adjustments.recording-route'),
      status:                 Type.Union([Type.Literal('pass'), Type.Literal('fail')]),
      manualProposalsEnabled: Type.Boolean(),
      wellbeing: Type.Object({
        evidence:                 Type.Union([Type.Literal('none'), Type.Literal('declared'), Type.Literal('exercised')], { description: 'declared: an enabled hand-off registration that nothing has come through yet' }),
        registrationId:           Type.Union([Type.String(), Type.Null()]),
        lastSuccessfulExchangeAt: Type.Union([Type.String(), Type.Null()]),
      }),
      detail: Type.String(),
    })),
  });

  fastify.get(
    '/tenant/readiness',
    {
      schema: { summary: 'Go-live readiness checks for this institution', response: { 200: ReadinessSchema } },
      preHandler: [requirePermission('config:read')],
    },
    async (request, reply) => {
      await reply.send(await fastify.tenantReadinessService.getReadiness(request.tenantId));
    },
  );

  /** BL-632: one audit row per changed setting, with its value before and after. */
  const auditSettingChanges = async (request: FastifyRequest, changes: Array<{ key: string; before: unknown; after: unknown }>) => {
    for (const c of changes) {
      await fastify.audit.record({
        tenantId: request.tenantId,
        entityType: 'tenant_configuration',
        entityId: request.tenantId,
        fieldName: c.key,
        beforeValue: c.before,
        afterValue: c.after,
        actionType: 'update',
        actorType: 'user',
        actorId: request.user.sub,
        actorDisplayName: request.user.displayName,
        correlationId: request.id,
      });
    }
  };

  fastify.patch(
    '/tenant/configuration',
    {
      schema: {
        summary: 'Change some institution settings',
        description: 'Every key must be a setting in the catalogue (GET /tenant/configuration/catalogue) and every value must fit its type; '
          + 'otherwise 422 lists each problem. Nested groups merge: settings not named are kept. null puts a setting, or a group, back to the product default.',
        body: JsonRecord,
        response: { 200: JsonRecord, 422: SettingsErrorSchema },
      },
      preHandler: [requirePermission('config:write')],
    },
    async (request, reply) => {
      const patch = request.body as Record<string, unknown>;
      const { configuration, changes } = await fastify.tenantAdminService.mergeTenantConfiguration(request.tenantId, patch);
      await auditSettingChanges(request, changes);
      await reply.send(configuration);
    },
  );

  fastify.put(
    '/tenant/configuration/sections/:section',
    {
      schema: {
        summary: 'Set one section of the institution settings',
        description: 'Replaces every setting in the section: those in `values` (full setting keys) take the value given, the rest go back to the product default.',
        params: Type.Object({ section: Type.Union(SETTING_SECTIONS.map((s) => Type.Literal(s.code))) }),
        body: Type.Object({ values: JsonRecord }),
        response: { 200: JsonRecord, 404: ErrorSchema, 422: SettingsErrorSchema },
      },
      preHandler: [requirePermission('config:write')],
    },
    async (request, reply) => {
      const { section } = request.params as { section: SettingSectionCode };
      const { values } = request.body as { values: Record<string, unknown> };
      const { configuration, changes } = await fastify.tenantAdminService.replaceSettingsSection(request.tenantId, section, values);
      await auditSettingChanges(request, changes);
      await reply.send(configuration);
    },
  );

  fastify.get(
    '/tenant/configuration/catalogue',
    {
      schema: {
        summary: 'Every institution setting, what it is for, and the value in force',
        response: { 200: SettingsCatalogueSchema },
      },
      preHandler: [requirePermission('config:read')],
    },
    async (request, reply) => {
      const configuration = (await fastify.tenantAdminService.getTenant(request.tenantId))?.configuration ?? {};
      const changes = await fastify.tenantAdminService.lastSettingChanges(request.tenantId);
      // Settings that list programmes are offered the tenant's programmes by name (BL-633).
      const programmeOptions = SETTINGS_CATALOGUE.some((s) => s.type.kind === 'id-list')
        ? await fastify.tenantAdminService.programmeOptions(request.tenantId) : [];
      await reply.send({
        sections: SETTING_SECTIONS,
        settings: SETTINGS_CATALOGUE.map((s) => {
          const stored = storedSettingValue(configuration, s.key);
          return {
            ...s,
            type: s.type.kind === 'id-list' ? { ...s.type, options: programmeOptions } : { ...s.type },
            value: stored !== undefined ? stored : s.default,
            source: stored !== undefined ? 'institution' : s.default !== null ? 'product-default' : 'not-set',
            lastChange: changes.has(s.key) ? { changedBy: changes.get(s.key)!.changedBy, changedAt: changes.get(s.key)!.changedAt.toISOString() } : null,
          };
        }),
        unrecognised: unrecognisedSettings(configuration),
      });
    },
  );

  // ── SME-16 (BL-467): rule change proposals and their second-person decision ──
  const auditProposal = (request: FastifyRequest, proposalId: string, reasonText: string, actionType: 'create' | 'update' = 'create') =>
    fastify.audit.record({
      tenantId: request.tenantId, entityType: 'academic_rule_proposal', entityId: proposalId, actionType, actorType: 'user',
      actorId: request.user.sub, actorDisplayName: request.user.displayName, correlationId: request.id, reasonText,
    });

  fastify.get(
    '/academic-rule-proposals',
    {
      schema: {
        summary: 'Proposed academic rule changes and their decisions (SME-16)',
        querystring: Type.Object({ statusCode: Type.Optional(Type.String()) }),
        response: { 200: Type.Array(RuleProposalSchema) },
      },
      preHandler: [requirePermission('rule:read')],
    },
    async (request, reply) => {
      const { statusCode } = request.query as { statusCode?: string };
      await reply.send((await fastify.tenantAdminService.listAcademicRuleProposals(request.tenantId, statusCode)).map(proposalWire));
    },
  );

  fastify.post(
    '/academic-rule-proposals/:proposalId/decision',
    {
      schema: {
        summary: 'Approve (which writes the rule) or reject a proposed rule change; never its own author (SME-16)',
        params: Type.Object({ proposalId: Type.String() }),
        body: Type.Object({
          decisionCode: Type.Union([Type.Literal('approved'), Type.Literal('rejected')]),
          note: Type.Optional(Type.String({ maxLength: 1000, description: 'Required to reject' })),
        }),
        response: { 200: RuleProposalSchema, 403: ErrorSchema, 404: ErrorSchema, 409: ErrorSchema, 422: ErrorSchema },
      },
      preHandler: [requirePermission('rule:approve')],
    },
    async (request, reply) => {
      const { proposalId } = request.params as { proposalId: string };
      const body = request.body as { decisionCode: 'approved' | 'rejected'; note?: string };
      const decided = await fastify.tenantAdminService.decideAcademicRuleProposal(request.tenantId, proposalId, body, request.user.sub);
      if (decided.statusCode === 'approved') fastify.rules.invalidateTenant(request.tenantId);
      await auditProposal(request, proposalId, decided.statusCode === 'approved' ? 'Approved an academic rule change' : 'Rejected an academic rule change', 'update');
      await reply.send(proposalWire(decided));
    },
  );

  fastify.get(
    '/academic-rules',
    {
      schema: {
        querystring: Type.Object({
          ruleTypeCode: Type.Optional(Type.String()),
          ruleKey: Type.Optional(Type.String()),
          programmeId: Type.Optional(Type.String()),
        }),
        response: { 200: Type.Array(AcademicRuleSchema) },
      },
      preHandler: [requirePermission('rule:read')],
    },
    async (request, reply) => {
      const query = request.query as { ruleTypeCode?: string; ruleKey?: string; programmeId?: string };
      const opts: { ruleTypeCode?: string; ruleKey?: string; programmeId?: string } = {};
      if (query.ruleTypeCode !== undefined) opts.ruleTypeCode = query.ruleTypeCode;
      if (query.ruleKey !== undefined) opts.ruleKey = query.ruleKey;
      if (query.programmeId !== undefined) opts.programmeId = query.programmeId;
      const rules = await fastify.tenantAdminService.listAcademicRules(request.tenantId, opts);
      await reply.send(rules.map(academicRuleToWire));
    },
  );

  fastify.post(
    '/academic-rules',
    {
      schema: {
        description: 'Enters a rule. Where a second person must approve rule changes (rules.changeApproval, SME-16), the rule is proposed (202) and used only once approved; otherwise it is written at once (201).',
        body: AcademicRuleBody,
        response: { 201: Type.Object({ academicRuleId: Type.String() }), 202: RuleProposalSchema, 404: ErrorSchema, 422: ErrorSchema },
      },
      preHandler: [requirePermission('rule:write')],
    },
    async (request, reply) => {
      const body = academicRuleBodyToCreateInput(request.body as RequiredAcademicRuleBodyShape);
      if (await fastify.tenantAdminService.ruleChangeNeedsApproval(request.tenantId)) {
        const proposal = await fastify.tenantAdminService.proposeAcademicRule(request.tenantId, { kind: 'create', input: body }, request.user.sub);
        await auditProposal(request, proposal.proposalId, 'Proposed a new academic rule');
        return reply.code(202).send(proposalWire(proposal));
      }
      const academicRuleId = await fastify.tenantAdminService.createAcademicRule(request.tenantId, body);
      fastify.rules.invalidateTenant(request.tenantId);

      await fastify.audit.record({
        tenantId: request.tenantId,
        entityType: 'academic_rule',
        entityId: academicRuleId,
        actionType: 'create',
        actorType: 'user',
        actorId: request.user.sub,
        actorDisplayName: request.user.displayName,
        correlationId: request.id,
      });

      await reply.code(201).send({ academicRuleId });
    },
  );

  fastify.get(
    '/academic-rules/:academicRuleId/history',
    {
      schema: {
        params: Type.Object({ academicRuleId: Type.String() }),
        response: { 200: Type.Array(AcademicRuleSchema) },
      },
      preHandler: [requirePermission('rule:read')],
    },
    async (request, reply) => {
      const { academicRuleId } = request.params as { academicRuleId: string };
      const history = await fastify.tenantAdminService.getAcademicRuleHistory(academicRuleId, request.tenantId);
      await reply.send(history.map(academicRuleToWire));
    },
  );

  fastify.get(
    '/academic-rules/:academicRuleId',
    {
      schema: {
        params: Type.Object({ academicRuleId: Type.String() }),
        response: { 200: AcademicRuleSchema, 404: ErrorSchema },
      },
      preHandler: [requirePermission('rule:read')],
    },
    async (request, reply) => {
      const { academicRuleId } = request.params as { academicRuleId: string };
      const rule = await fastify.tenantAdminService.getAcademicRule(academicRuleId, request.tenantId);
      if (!rule) {
        return reply.code(404).send({
          type: 'https://srs.example.com/errors/not-found',
          title: 'Not Found',
          status: 404,
          detail: `AcademicRule '${academicRuleId}' not found`,
        });
      }
      await reply.send(academicRuleToWire(rule));
    },
  );

  fastify.patch(
    '/academic-rules/:academicRuleId',
    {
      schema: {
        params: Type.Object({ academicRuleId: Type.String() }),
        body: AcademicRulePatchBody,
        response: { 202: RuleProposalSchema, 204: Type.Null(), 404: ErrorSchema, 422: ErrorSchema },
      },
      preHandler: [requirePermission('rule:write')],
    },
    async (request, reply) => {
      const { academicRuleId } = request.params as { academicRuleId: string };
      const body = academicRuleBodyToInput(request.body as AcademicRuleBodyShape);
      if (await fastify.tenantAdminService.ruleChangeNeedsApproval(request.tenantId)) {
        const proposal = await fastify.tenantAdminService.proposeAcademicRule(request.tenantId, { kind: 'update', academicRuleId, input: body }, request.user.sub);
        await auditProposal(request, proposal.proposalId, 'Proposed a change to an academic rule');
        return reply.code(202).send(proposalWire(proposal));
      }
      await fastify.tenantAdminService.updateAcademicRule(academicRuleId, request.tenantId, body);
      fastify.rules.invalidateTenant(request.tenantId);

      await fastify.audit.record({
        tenantId: request.tenantId,
        entityType: 'academic_rule',
        entityId: academicRuleId,
        afterValue: body,
        actionType: 'update',
        actorType: 'user',
        actorId: request.user.sub,
        actorDisplayName: request.user.displayName,
        correlationId: request.id,
      });

      await reply.code(204).send();
    },
  );
}

interface AcademicRuleBodyShape {
  programmeId?: string;
  ruleTypeCode?: string;
  ruleKey?: string;
  ruleValue?: Record<string, unknown>;
  description?: string;
  appliesToLevel?: number;
  validFrom?: string;
}

interface RequiredAcademicRuleBodyShape extends AcademicRuleBodyShape {
  ruleTypeCode: string;
  ruleKey: string;
  ruleValue: Record<string, unknown>;
}

function academicRuleBodyToCreateInput(body: RequiredAcademicRuleBodyShape): CreateAcademicRuleInput {
  return {
    ruleTypeCode: body.ruleTypeCode,
    ruleKey: body.ruleKey,
    ruleValue: body.ruleValue,
    ...(body.programmeId !== undefined ? { programmeId: body.programmeId } : {}),
    ...(body.description !== undefined ? { description: body.description } : {}),
    ...(body.appliesToLevel !== undefined ? { appliesToLevel: body.appliesToLevel } : {}),
    ...(body.validFrom !== undefined ? { validFrom: new Date(body.validFrom) } : {}),
  };
}

function academicRuleBodyToInput(body: AcademicRuleBodyShape): UpdateAcademicRuleInput {
  return {
    ...(body.programmeId !== undefined ? { programmeId: body.programmeId } : {}),
    ...(body.ruleTypeCode !== undefined ? { ruleTypeCode: body.ruleTypeCode } : {}),
    ...(body.ruleKey !== undefined ? { ruleKey: body.ruleKey } : {}),
    ...(body.ruleValue !== undefined ? { ruleValue: body.ruleValue } : {}),
    ...(body.description !== undefined ? { description: body.description } : {}),
    ...(body.appliesToLevel !== undefined ? { appliesToLevel: body.appliesToLevel } : {}),
    ...(body.validFrom !== undefined ? { validFrom: new Date(body.validFrom) } : {}),
  };
}

function tenantToWire(tenant: TenantDto) {
  return {
    ...tenant,
    createdAt: tenant.createdAt.toISOString(),
  };
}

function academicRuleToWire(rule: AcademicRuleDto) {
  return {
    ...rule,
    validFrom: rule.validFrom.toISOString(),
    validTo: rule.validTo?.toISOString() ?? null,
    recordedAt: rule.recordedAt.toISOString(),
    recordedUntil: rule.recordedUntil?.toISOString() ?? null,
  };
}
