import { randomUUID } from 'node:crypto';

import { and, desc, eq, isNotNull, isNull, sql } from 'drizzle-orm';
import {
  academicRuleProposals,
  academicRules,
  auditRecords,
  type AcademicRuleProposal,
  programmes,
  tenantJurisdictionDeclarations,
  tenants,
  type Db,
  type TenantJurisdictionDeclaration,
  withTenantContext,
} from '@revelation-srs/db';
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  RuleNotConfiguredError,
  ValidationError,
  SETTINGS_CATALOGUE,
  changedSettings,
  mergeConfigurationPatch,
  validateConfigurationPatch,
  type SettingProblem,
  type SettingSectionCode,
} from '@revelation-srs/domain';

import { assertChangeAfterCurrentVersion } from '../bitemporal-guard.js';
import { clockNow } from '../clock.js';
import { isDevOrTest } from '../rules-engine/engine.js';
import { readTenantSettings } from '../settings/tenant-settings.js';

export interface CreateTenantInput {
  code: string;
  name: string;
  configuration?: Record<string, unknown>;
  active?: boolean;
  /** SME-45 (BL-555): required for every tenant this route provisions. */
  declaration: JurisdictionDeclarationInput;
}

export type UkNationCode = 'england' | 'scotland' | 'wales' | 'northern-ireland';

/** A-85 and A-93: what an institution declares about its jurisdiction when its tenant is provisioned. */
export interface JurisdictionDeclarationInput {
  nationCode: UkNationCode;
  ofsRegistrationCategoryCode: 'approved-fee-cap' | 'approved' | 'not-registered';
  providerTypeCode: 'university' | 'alternative-provider' | 'further-education-college';
  franchisedOrSubcontractedProvision: boolean;
  apprenticeshipProvision: boolean;
  secondRegulatorProvision: boolean;
  teachingLocationsOutsideNation?: Array<{ name: string; nationCode: UkNationCode }>;
  partnersOutsideNation?: Array<{ name: string; nationCode: UkNationCode }>;
  productOwnerDecisionRef?: string;
}

export interface JurisdictionDeclarationDto extends Required<Omit<JurisdictionDeclarationInput, 'productOwnerDecisionRef'>> {
  declarationId: string;
  productOwnerDecisionRef: string | null;
  declaredBy: string;
  declaredAt: Date;
}

const NATION_LABEL: Record<UkNationCode, string> = {
  'england': 'England', 'scotland': 'Scotland', 'wales': 'Wales', 'northern-ireland': 'Northern Ireland',
};

/**
 * SME-45, SME-56, SME-57 (BL-555): the Beta scope for a production tenant.
 * An English provider registered with the OfS (Approved or Approved (fee
 * cap)), a university or alternative provider, without franchised or
 * subcontracted provision or apprenticeships. Another nation, or provision
 * under a second UK regulator, cannot be overridden; the other exclusions
 * need a recorded product-owner decision. Returns every problem, so the
 * refusal lists them all. The database holds the same rule (migration 0018).
 */
export function betaScopeProblems(d: JurisdictionDeclarationInput): SettingProblem[] {
  const problems: SettingProblem[] = [];
  const f = (field: string, message: string) => problems.push({ field: `declaration.${field}`, message });
  if (d.nationCode !== 'england') {
    f('nationCode', `${NATION_LABEL[d.nationCode]} is not supported for a production tenant: only England is supported during Beta. Its rules, ombudsman, freedom of information regime and statutory returns are not built, and a product-owner decision cannot supply them`);
  }
  if (d.secondRegulatorProvision) {
    f('secondRegulatorProvision', 'Provision registered with or funded by a second UK regulator cannot be served during Beta, and a product-owner decision cannot override this; a separate legal entity in another nation is a separate tenant');
  }
  const home = d.nationCode;
  (d.teachingLocationsOutsideNation ?? []).forEach((l, i) => {
    if (l.nationCode === home) f(`teachingLocationsOutsideNation.${i}.nationCode`, `List only locations outside ${NATION_LABEL[home]}`);
  });
  (d.partnersOutsideNation ?? []).forEach((p, i) => {
    if (p.nationCode === home) f(`partnersOutsideNation.${i}.nationCode`, `List only partners outside ${NATION_LABEL[home]}`);
  });
  if ((d.partnersOutsideNation ?? []).length > 0 && !d.franchisedOrSubcontractedProvision) {
    f('franchisedOrSubcontractedProvision', 'A partner delivering provision is franchised or subcontracted provision: declare it');
  }
  if (problems.length > 0 || d.productOwnerDecisionRef?.trim()) return problems;

  const needs = ' is outside the Beta scope: record the product owner\'s decision reference (productOwnerDecisionRef) to provision it';
  if (d.ofsRegistrationCategoryCode === 'not-registered') f('ofsRegistrationCategoryCode', `A provider not registered with the OfS (Approved or Approved (fee cap))${needs}`);
  if (d.providerTypeCode === 'further-education-college') f('providerTypeCode', `A further education college${needs}`);
  if (d.franchisedOrSubcontractedProvision) f('franchisedOrSubcontractedProvision', `Franchised or subcontracted provision${needs}`);
  if (d.apprenticeshipProvision) f('apprenticeshipProvision', `Apprenticeship provision${needs}`);
  return problems;
}

function declarationToDto(r: TenantJurisdictionDeclaration): JurisdictionDeclarationDto {
  return {
    declarationId: r.id,
    nationCode: r.nationCode as UkNationCode,
    ofsRegistrationCategoryCode: r.ofsRegistrationCategoryCode as JurisdictionDeclarationInput['ofsRegistrationCategoryCode'],
    providerTypeCode: r.providerTypeCode as JurisdictionDeclarationInput['providerTypeCode'],
    franchisedOrSubcontractedProvision: r.franchisedOrSubcontractedProvision,
    apprenticeshipProvision: r.apprenticeshipProvision,
    secondRegulatorProvision: r.secondRegulatorProvision,
    teachingLocationsOutsideNation: r.teachingLocationsOutsideNation as Array<{ name: string; nationCode: UkNationCode }>,
    partnersOutsideNation: r.partnersOutsideNation as Array<{ name: string; nationCode: UkNationCode }>,
    productOwnerDecisionRef: r.productOwnerDecisionRef,
    declaredBy: r.declaredBy,
    declaredAt: r.declaredAt,
  };
}

export interface UpdateTenantInput {
  name?: string;
  configuration?: Record<string, unknown>;
  active?: boolean;
}

export interface TenantDto {
  tenantId: string;
  code: string;
  name: string;
  configuration: Record<string, unknown>;
  active: boolean;
  createdAt: Date;
}

export interface CreateAcademicRuleInput {
  programmeId?: string;
  ruleTypeCode: string;
  ruleKey: string;
  ruleValue: Record<string, unknown>;
  description?: string;
  appliesToLevel?: number;
  validFrom?: Date;
}

export interface UpdateAcademicRuleInput extends Partial<CreateAcademicRuleInput> {
  validFrom?: Date;
}

export interface AcademicRuleDto {
  academicRuleId: string;
  programmeId: string | null;
  ruleTypeCode: string;
  ruleKey: string;
  ruleValue: Record<string, unknown>;
  description: string | null;
  appliesToLevel: number | null;
  validFrom: Date;
  validTo: Date | null;
  recordedAt: Date;
  recordedUntil: Date | null;
}

/** Reads a programme's pass mark, to keep a resit cap from being set below it (SME-59). */
export interface PassMarkReader {
  getPassMark(ctx: { tenantId: string; programmeId: string; asOfDate?: Date }): Promise<number>;
}

/** SME-16 (BL-467): a proposed academic rule change and its second-person decision. */
export interface AcademicRuleProposalDto {
  proposalId: string;
  changeKindCode: 'create' | 'update';
  academicRuleId: string | null;
  proposedValue: Record<string, unknown>;
  proposedBy: string;
  proposedAt: Date;
  statusCode: 'proposed' | 'approved' | 'rejected';
  decidedBy: string | null;
  decidedAt: Date | null;
  decisionNote: string | null;
  appliedRuleId: string | null;
}

type Uuid = `${string}-${string}-${string}-${string}-${string}`;

function proposalToDto(row: AcademicRuleProposal): AcademicRuleProposalDto {
  return {
    proposalId: row.id, changeKindCode: row.changeKindCode, academicRuleId: row.academicRuleId, proposedValue: row.proposedValue,
    proposedBy: row.proposedBy, proposedAt: row.proposedAt, statusCode: row.statusCode, decidedBy: row.decidedBy, decidedAt: row.decidedAt,
    decisionNote: row.decisionNote, appliedRuleId: row.appliedRuleId,
  };
}

/** A rule input as stored on a proposal (dates as ISO strings), and back. */
function toProposedValue(input: UpdateAcademicRuleInput): Record<string, unknown> {
  return { ...input, ...(input.validFrom ? { validFrom: input.validFrom.toISOString() } : {}) };
}
function fromProposedValue(value: Record<string, unknown>): CreateAcademicRuleInput {
  const v = value as unknown as CreateAcademicRuleInput & { validFrom?: string };
  return { ...v, ...(v.validFrom ? { validFrom: new Date(v.validFrom) } : {}) };
}

export class TenantAdminService {
  constructor(private readonly db: Db, private readonly rules?: PassMarkReader, private readonly opts: { nodeEnv?: string } = {}) {}

  /**
   * SME-16 (BL-467): whether an academic rule change waits for a second
   * person. `none` is honoured only on a demonstration tenant and in
   * development and test; anywhere else a change is a proposal.
   */
  async ruleChangeNeedsApproval(tenantId: string): Promise<boolean> {
    const settings = await readTenantSettings(this.db, tenantId);
    const stored = settings.stored<'second-person' | 'none'>('rules.changeApproval');
    return !(stored === 'none' && (settings.demoMode || isDevOrTest(this.opts.nodeEnv)));
  }

  /**
   * Records a proposed rule change, checked as the change itself would be
   * (the rule exists, the programme exists, caps and limits are valid), so a
   * proposal that could never be applied is refused now, not at approval.
   */
  async proposeAcademicRule(
    tenantId: string,
    change: { kind: 'create'; input: CreateAcademicRuleInput } | { kind: 'update'; academicRuleId: string; input: UpdateAcademicRuleInput },
    actorId: string,
  ): Promise<AcademicRuleProposalDto> {
    if (change.kind === 'create') {
      await this.#assertCapRule(tenantId, change.input.ruleTypeCode, change.input.ruleValue, change.input.programmeId ?? null, change.input.validFrom ?? clockNow());
      if (change.input.programmeId) await this.#ensureProgrammeExists(change.input.programmeId, tenantId);
    } else {
      const before = await this.getAcademicRule(change.academicRuleId, tenantId);
      if (!before) throw new NotFoundError('AcademicRule', change.academicRuleId);
      if (change.input.programmeId) await this.#ensureProgrammeExists(change.input.programmeId, tenantId);
      await this.#assertCapRule(tenantId, change.input.ruleTypeCode ?? before.ruleTypeCode, change.input.ruleValue ?? before.ruleValue,
        change.input.programmeId ?? before.programmeId, change.input.validFrom ?? clockNow());
    }
    const [row] = await withTenantContext(this.db, tenantId, (tx) => tx.insert(academicRuleProposals).values({
      tenantId: tenantId as Uuid, changeKindCode: change.kind,
      academicRuleId: change.kind === 'update' ? change.academicRuleId as Uuid : null,
      proposedValue: toProposedValue(change.input), proposedBy: actorId,
    }).returning());
    return proposalToDto(row!);
  }

  async listAcademicRuleProposals(tenantId: string, statusCode?: string): Promise<AcademicRuleProposalDto[]> {
    const rows = await withTenantContext(this.db, tenantId, (tx) => tx.select().from(academicRuleProposals).where(and(
      eq(academicRuleProposals.tenantId, tenantId as Uuid),
      ...(statusCode ? [eq(academicRuleProposals.statusCode, statusCode as 'proposed')] : []),
    )).orderBy(desc(academicRuleProposals.proposedAt)));
    return rows.map(proposalToDto);
  }

  /**
   * SME-16: a rules approver who did not propose the change approves it
   * (which writes the rule) or rejects it with a note. The proposal is
   * claimed before the rule is written, so it is applied once.
   */
  async decideAcademicRuleProposal(
    tenantId: string, proposalId: string, decision: { decisionCode: 'approved' | 'rejected'; note?: string }, actorId: string,
  ): Promise<AcademicRuleProposalDto> {
    const [row] = await withTenantContext(this.db, tenantId, (tx) => tx.select().from(academicRuleProposals)
      .where(and(eq(academicRuleProposals.tenantId, tenantId as Uuid), eq(academicRuleProposals.id, proposalId as Uuid))).limit(1));
    if (!row) throw new NotFoundError('AcademicRuleProposal', proposalId);
    if (row.proposedBy === actorId) throw new ForbiddenError('You proposed this rule change, so another rules approver must decide it');
    if (row.statusCode !== 'proposed') throw new ConflictError(`This proposal is already ${row.statusCode}`);
    const note = decision.note?.trim() || null;
    if (decision.decisionCode === 'rejected' && !note) throw new ValidationError('Say why the change is rejected', [{ field: 'note', message: 'Required to reject' }]);

    const claim = (statusCode: 'proposed' | 'approved' | 'rejected', from: 'proposed' | 'approved', extra: Partial<AcademicRuleProposal> = {}) =>
      withTenantContext(this.db, tenantId, (tx) => tx.update(academicRuleProposals).set({ statusCode, ...extra })
        .where(and(eq(academicRuleProposals.id, proposalId as Uuid), eq(academicRuleProposals.statusCode, from))).returning());
    const now = clockNow();
    const [claimed] = await claim(decision.decisionCode, 'proposed', { decidedBy: actorId, decidedAt: now, decisionNote: note });
    if (!claimed) throw new ConflictError('This proposal was decided by someone else');
    if (decision.decisionCode === 'rejected') return proposalToDto(claimed);

    let appliedRuleId: string;
    try {
      const input = fromProposedValue(row.proposedValue);
      if (row.changeKindCode === 'create') {
        appliedRuleId = await this.createAcademicRule(tenantId, input);
      } else {
        await this.updateAcademicRule(row.academicRuleId!, tenantId, input);
        appliedRuleId = row.academicRuleId!;
      }
    } catch (err) {
      // The rule could not be written (it changed since, say): the proposal waits again.
      await claim('proposed', 'approved', { decidedBy: null, decidedAt: null, decisionNote: null });
      throw err;
    }
    const [applied] = await withTenantContext(this.db, tenantId, (tx) => tx.update(academicRuleProposals)
      .set({ appliedRuleId: appliedRuleId }).where(eq(academicRuleProposals.id, proposalId as Uuid)).returning());
    return proposalToDto(applied!);
  }

  /**
   * Provisions a production tenant (demo tenants come from the demo-data
   * CLI). SME-45 (BL-555): only inside the Beta scope, with the declaration
   * stored with the tenant in one transaction.
   */
  async createTenant(input: CreateTenantInput, declaredBy: string): Promise<string> {
    if (input.configuration) assertValidConfiguration(input.configuration);
    const problems = betaScopeProblems(input.declaration);
    if (problems.length > 0) {
      throw new ValidationError(`This tenant cannot be provisioned: ${problems.map((p) => p.message).join('; ')}`, problems);
    }
    const existing = await this.db
      .select({ id: tenants.id })
      .from(tenants)
      .where(eq(tenants.code, input.code))
      .limit(1);

    if (existing.length > 0) {
      throw new ConflictError(`Tenant code '${input.code}' already exists`);
    }

    const d = input.declaration;
    return this.db.transaction(async (tx) => {
      const [row] = await tx
        .insert(tenants)
        .values({
          code: input.code,
          name: input.name,
          configuration: input.configuration ?? {},
          active: input.active ?? true,
        })
        .returning({ id: tenants.id });
      const tenantId = row!.id;
      await tx.execute(sql`SELECT set_config('app.current_tenant_id', ${tenantId}, true)`);
      await tx.insert(tenantJurisdictionDeclarations).values({
        tenantId,
        nationCode: d.nationCode,
        ofsRegistrationCategoryCode: d.ofsRegistrationCategoryCode,
        providerTypeCode: d.providerTypeCode,
        franchisedOrSubcontractedProvision: d.franchisedOrSubcontractedProvision,
        apprenticeshipProvision: d.apprenticeshipProvision,
        secondRegulatorProvision: d.secondRegulatorProvision,
        teachingLocationsOutsideNation: d.teachingLocationsOutsideNation ?? [],
        partnersOutsideNation: d.partnersOutsideNation ?? [],
        productOwnerDecisionRef: d.productOwnerDecisionRef?.trim() || null,
        declaredBy,
      });
      return tenantId;
    });
  }

  /** A-85 and A-93: the jurisdiction declarations a tenant has made, latest first. */
  async listJurisdictionDeclarations(tenantId: string): Promise<JurisdictionDeclarationDto[]> {
    const rows = await withTenantContext(this.db, tenantId, (tx) => tx.select().from(tenantJurisdictionDeclarations)
      .where(eq(tenantJurisdictionDeclarations.tenantId, tenantId as Uuid))
      .orderBy(desc(tenantJurisdictionDeclarations.declaredAt)));
    return rows.map(declarationToDto);
  }

  async listTenants(): Promise<TenantDto[]> {
    const rows = await this.db.select().from(tenants).orderBy(tenants.code);
    return rows.map(tenantToDto);
  }

  async getTenant(tenantId: string): Promise<TenantDto | null> {
    const rows = await this.db
      .select()
      .from(tenants)
      .where(eq(tenants.id, tenantId as `${string}-${string}-${string}-${string}-${string}`))
      .limit(1);

    return rows[0] ? tenantToDto(rows[0]) : null;
  }

  async updateTenant(tenantId: string, input: UpdateTenantInput): Promise<void> {
    if (input.configuration) assertValidConfiguration(input.configuration);
    await this.#write(tenantId, input);
  }

  async #write(tenantId: string, input: UpdateTenantInput): Promise<void> {
    const current = await this.getTenant(tenantId);
    if (!current) throw new NotFoundError('Tenant', tenantId);

    await this.db
      .update(tenants)
      .set({
        name: input.name ?? current.name,
        configuration: input.configuration ?? current.configuration,
        active: input.active ?? current.active,
      })
      .where(eq(tenants.id, tenantId as `${string}-${string}-${string}-${string}-${string}`));
  }

  /**
   * BL-632: change some settings. Every key must be in the settings catalogue
   * and every value must fit its type; `null` puts a setting (or a group)
   * back to the product default. Settings not named are kept. Returns the
   * configuration and each setting that changed, for the audit.
   */
  async mergeTenantConfiguration(
    tenantId: string,
    patch: Record<string, unknown>,
  ): Promise<{ configuration: Record<string, unknown>; changes: Array<{ key: string; before: unknown; after: unknown }> }> {
    const current = await this.getTenant(tenantId);
    if (!current) throw new NotFoundError('Tenant', tenantId);
    assertValidConfiguration(patch);

    // SME-9 (BL-391): a production tenant never uses the built-in rule
    // defaults; only a demo tenant may allow them.
    const rules = patch['rules'];
    if (typeof rules === 'object' && rules !== null && (rules as Record<string, unknown>)['builtInDefaults'] === 'allow') {
      const [row] = await this.db.select({ demoMode: tenants.demoMode }).from(tenants)
        .where(eq(tenants.id, tenantId as `${string}-${string}-${string}-${string}-${string}`)).limit(1);
      if (row?.demoMode !== true) {
        throw new ValidationError("rules.builtInDefaults = 'allow' is only for demo tenants: configure the pass-mark, boundary and algorithm rules for each programme instead", [
          { field: 'rules.builtInDefaults', message: "Must be 'refuse' (or unset) on a tenant that is not a demo tenant" },
        ]);
      }
    }

    // SME-27 (BL-206): identity verification at initial registration is
    // switched off only on a demonstration site.
    const identity = ((patch['registration'] as Record<string, unknown> | undefined)?.['identityVerification']) as Record<string, unknown> | undefined;
    if (identity?.['scope'] === 'none') {
      const [row] = await this.db.select({ demoMode: tenants.demoMode }).from(tenants)
        .where(eq(tenants.id, tenantId as `${string}-${string}-${string}-${string}-${string}`)).limit(1);
      if (row?.demoMode !== true) {
        throw new ValidationError('Identity verification before first registration can be switched off only on a demonstration site; an institution that verifies identity in another system records the outcomes through the identity-verification flow', [
          { field: 'registration.identityVerification.scope', message: "Must be 'all-new-entrants' or 'sponsored-only' on a site that is not a demonstration site" },
        ]);
      }
    }

    // BL-650 C3: the UCAS simulator marks decisions as matched with UCAS, so a
    // live institution would see decisions confirmed that UCAS never received.
    const ucas = patch['ucas'] as Record<string, unknown> | undefined;
    const outbound = ucas?.['outbound'] as Record<string, unknown> | undefined;
    if (outbound?.['transport'] === 'simulator') {
      const [row] = await this.db.select({ demoMode: tenants.demoMode }).from(tenants)
        .where(eq(tenants.id, tenantId as `${string}-${string}-${string}-${string}-${string}`)).limit(1);
      if (row?.demoMode !== true) {
        throw new ValidationError('The UCAS simulator is only for test and demonstration sites: decisions would show as confirmed by UCAS when UCAS has not received them', [
          { field: 'ucas.outbound.transport', message: "Must be 'manual-file' on a site that is not a demonstration site" },
        ]);
      }
    }
    // BL-650 C2 (SME-26, ADR-043 §3): the CAS second-person check cannot be
    // switched off until the system records the Authorising Officer's reason
    // and lists the CAS assigned while it is off (BL-454).
    const cas = patch['cas'] as Record<string, unknown> | undefined;
    if (cas?.['approverMustDiffer'] === false) {
      throw new ValidationError('A second person must assign each CAS: switching this off needs the Authorising Officer’s recorded reason, which the system cannot record yet (BL-454)', [
        { field: 'cas.approverMustDiffer', message: 'Cannot be switched off yet' },
      ]);
    }

    const configuration = mergeConfigurationPatch(current.configuration, patch);
    assertConsistent(configuration);
    const changes = changedSettings(current.configuration, configuration);
    if (changes.length > 0) await this.#write(tenantId, { configuration });
    return { configuration, changes };
  }

  /**
   * BL-633: the programmes a setting that lists programmes (Clearing) can
   * name, as code and title, so the settings screen needs no curriculum
   * permission to show them.
   */
  async programmeOptions(tenantId: string): Promise<Array<{ code: string; label: string }>> {
    const rows = await withTenantContext(this.db, tenantId, (tx) => tx
      .select({ id: programmes.id, code: programmes.code, title: programmes.title })
      .from(programmes)
      .where(and(eq(programmes.tenantId, tenantId as `${string}-${string}-${string}-${string}-${string}`), isNull(programmes.recordedUntil)))
      .orderBy(programmes.code));
    return rows.map((r) => ({ code: r.id, label: `${r.code} ${r.title}` }));
  }

  /**
   * BL-633: who last changed each setting and when, from the per-setting
   * audit rows (BL-632). Settings never changed through the API are absent.
   */
  async lastSettingChanges(tenantId: string): Promise<Map<string, { changedBy: string; changedAt: Date }>> {
    const rows = await withTenantContext(this.db, tenantId, (tx) => tx
      .selectDistinctOn([auditRecords.fieldName], {
        key: auditRecords.fieldName, actorId: auditRecords.actorId, actorDisplayName: auditRecords.actorDisplayName, at: auditRecords.occurredAt,
      })
      .from(auditRecords)
      .where(and(
        eq(auditRecords.tenantId, tenantId as `${string}-${string}-${string}-${string}-${string}`),
        eq(auditRecords.entityType, 'tenant_configuration'),
        isNotNull(auditRecords.fieldName),
      ))
      .orderBy(auditRecords.fieldName, desc(auditRecords.occurredAt)));
    return new Map(rows.map((r) => [r.key!, { changedBy: r.actorDisplayName ?? r.actorId, changedAt: r.at }]));
  }

  /**
   * BL-632: set one section of the settings. Every setting in the section
   * is replaced: those in `values` take the value given, the rest go back to
   * the product default. Keys are full setting keys from that section.
   */
  async replaceSettingsSection(
    tenantId: string,
    section: SettingSectionCode,
    values: Record<string, unknown>,
  ): Promise<{ configuration: Record<string, unknown>; changes: Array<{ key: string; before: unknown; after: unknown }> }> {
    const inSection = SETTINGS_CATALOGUE.filter((s) => s.section === section);
    if (inSection.length === 0) throw new NotFoundError('SettingsSection', section);
    const problems: SettingProblem[] = Object.keys(values)
      .filter((k) => !inSection.some((s) => s.key === k))
      .map((k) => ({ field: k, message: `Not a setting in the ${section} section` }));
    if (problems.length > 0) throw configurationError(problems);
    const patch: Record<string, unknown> = {};
    for (const s of inSection) setPath(patch, s.key, Object.hasOwn(values, s.key) ? values[s.key] : null);
    return this.mergeTenantConfiguration(tenantId, patch);
  }

  async createAcademicRule(tenantId: string, input: CreateAcademicRuleInput): Promise<string> {
    await this.#assertCapRule(tenantId, input.ruleTypeCode, input.ruleValue, input.programmeId ?? null, input.validFrom ?? clockNow());
    if (input.programmeId) await this.#ensureProgrammeExists(input.programmeId, tenantId);

    const academicRuleId = randomUUID();
    const now = clockNow();
    await withTenantContext(this.db, tenantId, async (tx) => {
      await tx.insert(academicRules).values({
        versionId: randomUUID(),
        id: academicRuleId,
        tenantId: tenantId as `${string}-${string}-${string}-${string}-${string}`,
        programmeId: input.programmeId as `${string}-${string}-${string}-${string}-${string}` | undefined ?? null,
        ruleTypeCode: input.ruleTypeCode,
        ruleKey: input.ruleKey,
        ruleValue: input.ruleValue,
        description: input.description ?? null,
        appliesToLevel: input.appliesToLevel ?? null,
        validFrom: input.validFrom ?? now,
        validTo: null,
        recordedAt: now,
        recordedUntil: null,
      });
    });

    return academicRuleId;
  }

  async listAcademicRules(
    tenantId: string,
    opts: { ruleTypeCode?: string; ruleKey?: string; programmeId?: string } = {},
  ): Promise<AcademicRuleDto[]> {
    const rows = await withTenantContext(this.db, tenantId, async (tx) =>
      tx
        .select()
        .from(academicRules)
        .where(
          and(
            eq(academicRules.tenantId, tenantId as `${string}-${string}-${string}-${string}-${string}`),
            isNull(academicRules.recordedUntil),
            ...(opts.ruleTypeCode ? [eq(academicRules.ruleTypeCode, opts.ruleTypeCode)] : []),
            ...(opts.ruleKey ? [eq(academicRules.ruleKey, opts.ruleKey)] : []),
            ...(opts.programmeId ? [eq(academicRules.programmeId, opts.programmeId as `${string}-${string}-${string}-${string}-${string}`)] : []),
          ),
        )
        .orderBy(academicRules.ruleTypeCode, academicRules.ruleKey),
    );

    return rows.map(academicRuleToDto);
  }

  async getAcademicRule(academicRuleId: string, tenantId: string): Promise<AcademicRuleDto | null> {
    const rows = await this.#selectAcademicRule(academicRuleId, tenantId, true);
    return rows[0] ? academicRuleToDto(rows[0]) : null;
  }

  async updateAcademicRule(
    academicRuleId: string,
    tenantId: string,
    input: UpdateAcademicRuleInput,
  ): Promise<void> {
    if (input.programmeId) await this.#ensureProgrammeExists(input.programmeId, tenantId);
    const before = await this.getAcademicRule(academicRuleId, tenantId);
    if (before) {
      await this.#assertCapRule(tenantId, input.ruleTypeCode ?? before.ruleTypeCode, input.ruleValue ?? before.ruleValue,
        input.programmeId ?? before.programmeId, input.validFrom ?? clockNow());
    }

    await withTenantContext(this.db, tenantId, async (tx) => {
      const currentRows = await tx
        .select()
        .from(academicRules)
        .where(
          and(
            eq(academicRules.id, academicRuleId as `${string}-${string}-${string}-${string}-${string}`),
            eq(academicRules.tenantId, tenantId as `${string}-${string}-${string}-${string}-${string}`),
            isNull(academicRules.recordedUntil),
          ),
        )
        .limit(1);

      const current = currentRows[0];
      if (!current) throw new NotFoundError('AcademicRule', academicRuleId);

      const now = clockNow();
      const validFrom = input.validFrom ?? now;
      assertChangeAfterCurrentVersion(current.validFrom, validFrom);
      await tx
        .update(academicRules)
        .set({ recordedUntil: now, validTo: validFrom })
        .where(eq(academicRules.versionId, current.versionId));

      await tx.insert(academicRules).values({
        versionId: randomUUID(),
        id: current.id,
        tenantId: current.tenantId,
        programmeId: input.programmeId as `${string}-${string}-${string}-${string}-${string}` | undefined ?? current.programmeId,
        ruleTypeCode: input.ruleTypeCode ?? current.ruleTypeCode,
        ruleKey: input.ruleKey ?? current.ruleKey,
        ruleValue: input.ruleValue ?? current.ruleValue,
        description: input.description ?? current.description,
        appliesToLevel: input.appliesToLevel ?? current.appliesToLevel,
        validFrom,
        validTo: null,
        recordedAt: now,
        recordedUntil: null,
      });
    });
  }

  async getAcademicRuleHistory(academicRuleId: string, tenantId: string): Promise<AcademicRuleDto[]> {
    const rows = await this.#selectAcademicRule(academicRuleId, tenantId, false);
    return rows.map(academicRuleToDto);
  }

  async #selectAcademicRule(academicRuleId: string, tenantId: string, currentOnly: boolean) {
    return withTenantContext(this.db, tenantId, async (tx) =>
      tx
        .select()
        .from(academicRules)
        .where(
          and(
            eq(academicRules.id, academicRuleId as `${string}-${string}-${string}-${string}-${string}`),
            eq(academicRules.tenantId, tenantId as `${string}-${string}-${string}-${string}-${string}`),
            ...(currentOnly ? [isNull(academicRules.recordedUntil)] : []),
          ),
        )
        .orderBy(academicRules.recordedAt),
    );
  }

  /**
   * SME-59 (BL-180): a resit cap is a whole mark from 0 to 100 and never
   * below the programme's pass mark in force on its valid-from date (such a
   * cap makes the reassessment impossible to pass); a repeat-stage cap is a
   * mark or null (uncapped by decision).
   */
  async #assertCapRule(tenantId: string, ruleTypeCode: string, value: Record<string, unknown>, programmeId: string | null, validFrom: Date): Promise<void> {
    // SME-21 (BL-181): an attempt limit counts the first attempt, so at least one; a repeat limit may be none.
    if (ruleTypeCode === 'reassessment-attempt-limit') {
      const n = value['attempts'];
      if (!Number.isInteger(n) || (n as number) < 1 || (n as number) > 10) throw new ValidationError('An attempt limit is a whole number of attempts from 1 to 10, the first attempt included', [{ field: 'ruleValue.attempts', message: 'A whole number from 1 to 10' }]);
      return;
    }
    if (ruleTypeCode === 'repeat-stage-limit') {
      const n = value['repeats'];
      if (!Number.isInteger(n) || (n as number) < 0 || (n as number) > 5) throw new ValidationError('A repeat limit is a whole number of repeats from 0 to 5', [{ field: 'ruleValue.repeats', message: 'A whole number from 0 to 5' }]);
      return;
    }
    if (ruleTypeCode !== 'resit-mark-cap' && ruleTypeCode !== 'repeat-stage-mark-cap') return;
    const cap = value['cap'];
    const isMark = typeof cap === 'number' && Number.isFinite(cap) && cap >= 0 && cap <= 100;
    if (ruleTypeCode === 'repeat-stage-mark-cap') {
      if (cap !== null && !isMark) throw new ValidationError('A repeat-stage mark cap is a mark from 0 to 100, or null for no cap', [{ field: 'ruleValue.cap', message: 'A mark from 0 to 100, or null' }]);
      return;
    }
    if (!isMark) throw new ValidationError('A resit mark cap is a mark from 0 to 100', [{ field: 'ruleValue.cap', message: 'A mark from 0 to 100' }]);
    if (!this.rules) return;
    let passMark: number;
    try {
      passMark = await this.rules.getPassMark({ tenantId, programmeId: programmeId ?? '', asOfDate: validFrom });
    } catch (err) {
      if (err instanceof RuleNotConfiguredError) return; // No pass mark in force yet: nothing to compare against.
      throw err;
    }
    if (cap < passMark) {
      const message = `A resit mark cap of ${cap} is below the pass mark of ${passMark} in force from that date, so the reassessment could not be passed`;
      throw new ValidationError(message, [{ field: 'ruleValue.cap', message: `Must be at least the pass mark (${passMark})` }]);
    }
  }

  async #ensureProgrammeExists(programmeId: string, tenantId: string): Promise<void> {
    const rows = await withTenantContext(this.db, tenantId, async (tx) =>
      tx
        .select({ id: programmes.id })
        .from(programmes)
        .where(
          and(
            eq(programmes.id, programmeId as `${string}-${string}-${string}-${string}-${string}`),
            eq(programmes.tenantId, tenantId as `${string}-${string}-${string}-${string}-${string}`),
            isNull(programmes.recordedUntil),
          ),
        )
        .limit(1),
    );

    if (rows.length === 0) throw new NotFoundError('Programme', programmeId);
  }
}

function configurationError(problems: SettingProblem[]): ValidationError {
  const summary = problems.map((p) => `${p.field}: ${p.message}`).join('; ');
  return new ValidationError(`The settings were not saved. ${summary}`, problems);
}

/** BL-632: refuse unknown keys and values of the wrong type, listing every problem. */
function assertValidConfiguration(configuration: Record<string, unknown>): void {
  const problems = validateConfigurationPatch(configuration);
  if (problems.length > 0) throw configurationError(problems);
}

/** Rules that span more than one setting, checked on the result of a change. */
function assertConsistent(configuration: Record<string, unknown>): void {
  // F-5 (BL-182): a sponsor-licence holder must check every entrant's right
  // to study, so 'none' needs the tenant to record that it holds no licence.
  const rts = configuration['rightToStudy'] as Record<string, unknown> | undefined;
  const ukvi = configuration['ukvi'] as Record<string, unknown> | undefined;
  if (rts?.['scope'] === 'none' && ukvi?.['holdsSponsorLicence'] !== false) {
    throw new ValidationError("rightToStudy.scope = 'none' is only for an institution with no sponsor licence: set ukvi.holdsSponsorLicence to false, or use 'all' or 'sponsored'", [
      { field: 'rightToStudy.scope', message: "A sponsor-licence holder checks right to study; 'none' needs ukvi.holdsSponsorLicence = false" },
    ]);
  }
  // SME-27 (BL-206): limiting identity verification to sponsored students needs a recorded reason.
  const identity = ((configuration['registration'] as Record<string, unknown> | undefined)?.['identityVerification']) as Record<string, unknown> | undefined;
  const reason = identity?.['sponsoredOnlyReason'];
  if (identity?.['scope'] === 'sponsored-only' && (typeof reason !== 'string' || reason.trim() === '')) {
    throw new ValidationError("registration.identityVerification.scope = 'sponsored-only' needs the institution's reason in registration.identityVerification.sponsoredOnlyReason", [
      { field: 'registration.identityVerification.sponsoredOnlyReason', message: 'Give the reason for verifying sponsored students only' },
    ]);
  }
  // BL-576: not confirming attendance to SLC at re-registration needs the institution's alternative.
  const slc = configuration['slc'] as Record<string, unknown> | undefined;
  const alternative = slc?.['reRegistrationAlternative'];
  if (slc?.['confirmOnReRegistration'] === false && (typeof alternative !== 'string' || alternative.trim() === '')) {
    throw new ValidationError('slc.confirmOnReRegistration = false needs the way attendance is confirmed to SLC instead, in slc.reRegistrationAlternative', [
      { field: 'slc.reRegistrationAlternative', message: 'Say how continuing students’ attendance is confirmed to SLC instead' },
    ]);
  }
  const clearing = configuration['clearing'] as Record<string, unknown> | undefined;
  const opens = clearing?.['opensAt'];
  const closes = clearing?.['closesAt'];
  if (typeof opens === 'string' && typeof closes === 'string' && Date.parse(closes) <= Date.parse(opens)) {
    throw new ValidationError('Clearing must close after it opens', [{ field: 'clearing.closesAt', message: 'Must be after clearing.opensAt' }]);
  }
}

function setPath(target: Record<string, unknown>, key: string, value: unknown): void {
  const parts = key.split('.');
  let node = target;
  for (const part of parts.slice(0, -1)) {
    const next = node[part];
    if (typeof next !== 'object' || next === null || Array.isArray(next)) node[part] = {};
    node = node[part] as Record<string, unknown>;
  }
  node[parts.at(-1)!] = value;
}

function tenantToDto(row: typeof tenants.$inferSelect): TenantDto {
  return {
    tenantId: row.id,
    code: row.code,
    name: row.name,
    configuration: row.configuration,
    active: row.active,
    createdAt: row.createdAt,
  };
}

function academicRuleToDto(row: typeof academicRules.$inferSelect): AcademicRuleDto {
  return {
    academicRuleId: row.id,
    programmeId: row.programmeId,
    ruleTypeCode: row.ruleTypeCode,
    ruleKey: row.ruleKey,
    ruleValue: row.ruleValue,
    description: row.description,
    appliesToLevel: row.appliesToLevel,
    validFrom: row.validFrom,
    validTo: row.validTo,
    recordedAt: row.recordedAt,
    recordedUntil: row.recordedUntil,
  };
}
