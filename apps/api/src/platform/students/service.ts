import { randomUUID } from 'node:crypto';

import { and, desc, eq, ilike, isNull, or, sql } from 'drizzle-orm';
import {
  disabilityDeclarations,
  identityVerificationChecks,
  personIdentities,
  persons,
  studentAddresses,
  workflowDefinitions,
  workflowDefinitionVersions,
  workflowInstances,
  workflowTasks,
  type Db,
  withTenantContext,
  type TenantScopedDb,
} from '@revelation-srs/db';
import { ConflictError, EVENT_TYPES, NotFoundError, ValidationError, type DataClassification } from '@revelation-srs/domain';

import type { WorkflowBridgeService } from '../platform-controls/workflow-bridge-service.js';
import { GovernedReview, type ReviewDecisionResult, type ReviewEffectInput } from '../platform-controls/governed-review.js';
import type { ReviewActivitiesService } from '../platform-controls/review-activities.js';
import type { ReviewExecutionService } from '../platform-controls/review-execution-service.js';
import type { ValueSetService } from '../value-sets/service.js';
import { assertChangeAfterCurrentVersion } from '../bitemporal-guard.js';
import { clockNow } from '../clock.js';
import { dateInZone, tenantTimeZone } from '../calendar/day-boundary.js';
import type { DeliveryService } from '../delivery/delivery-service.js';
import type { EventOutbox } from '../integration-bus/event-outbox.js';
import { OIV_FLOW, requestIdentityVerification, requestItsmSnapshot } from '../delivery/producers/person-flows.js';

type Uuid = `${string}-${string}-${string}-${string}-${string}`;

const IDENTITY_CHANGE_WORKFLOW_CODE = 'legal-identity-change-approval';
const IDENTITY_CHANGE_DECISION_STEP_KEY = 'approve-or-reject-identity-change';
const IDENTITY_CHANGE_GATEWAY_KEY = 'G01';

// ── Input / output types ─────────────────────────────────────────────────────

export interface CreatePersonInput {
  legalFirstName:   string;
  legalFamilyName:  string;
  preferredName?:   string;
  dateOfBirth?:     string;  // ISO date 'YYYY-MM-DD'
  genderCode?:      string;
  nationalityCode?: string;
  domicileCode?:    string;
  emailInstitutional?: string;
  emailPersonal?:   string;
  phoneMobile?:     string;
  sourceSystem?:    string;
  sourceReference?: string;
}

export interface PersonIdentityPatch {
  legalFirstName?:     string;
  legalFamilyName?:    string;
  preferredName?:      string;
  preferredPronouns?:  string | null;
  dateOfBirth?:        string;
  genderCode?:         string;
  nationalityCode?:    string;
  domicileCode?:       string;
  emailInstitutional?: string;
  emailPersonal?:      string;
  phoneMobile?:        string;
}

export interface AddressInput {
  addressTypeCode: string;
  line1:           string;
  line2?:          string;
  city?:           string;
  postcode?:       string;
  countryCode?:    string;
  validFrom?:      Date;
}

export interface DisabilityDeclarationInput {
  disabilityCategoryCode: string;
  declarationStatusCode?: string;
  notes?: string | null;
}

export interface IdentityVerificationRequestInput {
  providerReference?: string;
}

export interface IdentityVerificationCompletionInput {
  statusCode:         'verified' | 'failed' | 'fraud-flagged';
  confidenceScore?:   number;
  fraudFlag?:         boolean;
  providerReference?: string;
  completedAt?:       Date;
}

export interface PersonDto {
  personId:       string;
  studentNumber:  string;
  hesaId:         string | null;
  personStatusCode: string;
  sourceSystem:   string | null;
  createdAt:      Date;
  identity:       PersonIdentityDto | null;
}

export interface PersonIdentityDto {
  versionId:           string;
  legalFirstName:      string;
  legalFamilyName:     string;
  preferredName:       string | null;
  preferredPronouns:   string | null;
  dateOfBirth:         string | null;
  genderCode:          string | null;
  nationalityCode:     string | null;
  domicileCode:        string | null;
  emailInstitutional:  string | null;
  emailPersonal:       string | null;
  phoneMobile:         string | null;
  validFrom:           Date;
  recordedAt:          Date;
}

export interface PersonSummaryDto {
  personId:      string;
  studentNumber: string;
  legalFirstName: string;
  legalFamilyName: string;
  /** ADR-031 item 6: merged-away people this search matched, now this survivor. */
  mergedFrom?:   string[];
}

export interface DisabilityDeclarationDto {
  declarationId:          string;
  disabilityCategoryCode: string;
  declarationStatusCode:  string;
  declaredAt:             Date;
  validFrom:              Date;
  notes:                  string | null;
}

export interface IdentityVerificationCheckDto {
  verificationCheckId: string;
  statusCode:          string;
  confidenceScore:     number | null;
  fraudFlag:           boolean;
  providerReference:   string | null;
  requestedAt:         Date;
  completedAt:         Date | null;
  validFrom:           Date;
  recordedAt:          Date;
}

export interface IdentityChangeRequestInput {
  genderCode?:      string;
  nationalityCode?: string;
}

export interface IdentityChangeRequestDto {
  workflowInstanceId: string;
  workflowTaskId:      string;
  statusCode:          string;
  context:             Record<string, unknown>;
  startedAt:           Date;
}

/**
 * Asks a StudentService change to raise its domain event, in the change's
 * transaction (ADR-038). The staff and self-service routes do; internal
 * callers (HESA identifier assignment, applicant conversion, demo data) do not.
 */
export interface RaiseEvent { correlationId: string }

// ── Service ──────────────────────────────────────────────────────────────────

export class StudentService {
  constructor(
    private readonly db: Db,
    private readonly valueSets: ValueSetService,
    private readonly workflowBridge?: WorkflowBridgeService,
    /** F-SIS-ITSM-01 and F-SIS-OIV-01 follow the person. */
    private readonly delivery?: DeliveryService,
    private readonly reviewExecution?: ReviewExecutionService,
    /** Domain events, saved in the change's transaction (ADR-038, BL-608). */
    private readonly events?: EventOutbox,
  ) {}

  /** Saves the event in the change's transaction when the caller asks for it (`raise`). */
  async #raise(
    tx: TenantScopedDb, tenantId: string, raise: RaiseEvent | undefined,
    type: string, dataClassification: DataClassification, payload: Record<string, unknown>,
  ): Promise<string[]> {
    if (!raise || !this.events) return [];
    return [await this.events.enqueue(tx, { tenantId, type, correlationId: raise.correlationId, dataClassification, partitionKey: payload['personId'] as string, payload })];
  }

  #identityChangeReview(): GovernedReview {
    if (!this.workflowBridge) throw new ValidationError('Legal identity change workflow is not configured');
    return new GovernedReview(this.workflowBridge, this.reviewExecution, {
      workflowCode: IDENTITY_CHANGE_WORKFLOW_CODE,
      stepKey: IDENTITY_CHANGE_DECISION_STEP_KEY,
      gatewayKey: IDENTITY_CHANGE_GATEWAY_KEY,
      outcomeStepKey: 'request-closed',
      assigneeRoleCode: 'personal-tutor',
      subjectEntityType: 'person_identity',
      effectDecisionCodes: ['approved'],
    });
  }

  /** On Temporal-run requests the worker applies the approved identity change before the review closes. */
  registerWorkflowEffects(activities: ReviewActivitiesService): void {
    if (!this.workflowBridge) return;
    this.#identityChangeReview().register(activities, (input) => this.#applyIdentityChange(input));
  }

  async #applyIdentityChange(input: ReviewEffectInput): Promise<Record<string, unknown>> {
    const context = input.context as { personId: string; patch: PersonIdentityPatch };
    // A retried effect finds the identity already changed and adds no second version.
    const current = await withTenantContext(this.db, input.tenantId, async (tx) =>
      tx.select().from(personIdentities).where(and(
        eq(personIdentities.personId, context.personId as Uuid),
        eq(personIdentities.tenantId, input.tenantId as Uuid),
        isNull(personIdentities.recordedUntil),
      )).limit(1),
    );
    const already = current[0]
      && (context.patch.genderCode === undefined || current[0].genderCode === context.patch.genderCode)
      && (context.patch.nationalityCode === undefined || current[0].nationalityCode === context.patch.nationalityCode);
    if (!already) await this.updatePersonIdentity(context.personId, input.tenantId, context.patch);
    return { personId: context.personId };
  }

  async #validateFieldValue(
    tenantId:   string,
    entityName: string,
    fieldName:  string,
    value:      string | null | undefined,
  ): Promise<void> {
    if (value === undefined || value === null || value === '') return;

    const isValid = await this.valueSets.validateFieldValue(entityName, fieldName, value, tenantId);
    if (isValid === false) {
      throw new ValidationError(
        `Invalid value '${value}' for ${entityName}.${fieldName}`,
        [{ field: fieldName, message: `Value '${value}' is not active in the configured value set` }],
      );
    }
  }

  async #ensurePersonExists(personId: string, tenantId: string): Promise<void> {
    const rows = await withTenantContext(this.db, tenantId, async (tx) =>
      tx
        .select({ id: persons.id })
        .from(persons)
        .where(
          and(
            eq(persons.id, personId as `${string}-${string}-${string}-${string}-${string}`),
            eq(persons.tenantId, tenantId as `${string}-${string}-${string}-${string}-${string}`),
          ),
        )
        .limit(1),
    );

    if (rows.length === 0) {
      throw new NotFoundError('Person', personId);
    }
  }

  /**
   * BL-520: a date of birth cannot be later than today in the institution's
   * time zone. Every create and identity update path goes through here
   * (staff entry, self-service, admissions conversion, UCAS intake).
   */
  async #assertBirthDateNotFuture(tenantId: string, dateOfBirth: string | undefined): Promise<void> {
    if (!dateOfBirth) return;
    const today = dateInZone(clockNow(), await tenantTimeZone(this.db, tenantId));
    if (dateOfBirth.slice(0, 10) > today) {
      const message = 'Date of birth cannot be in the future.';
      throw new ValidationError(message, [{ field: 'dateOfBirth', message }]);
    }
  }

  /**
   * Create a new person record with an initial person_identity version.
   * Uses the platform student_number_seq for institution-assigned number.
   */
  async createPerson(
    tenantId: string,
    input: CreatePersonInput,
    raise?: RaiseEvent,
  ): Promise<{ personId: string; studentNumber: string }> {
    await this.#assertBirthDateNotFuture(tenantId, input.dateOfBirth);
    await this.#validateFieldValue(tenantId, 'person_identity', 'gender_code', input.genderCode);
    await this.#validateFieldValue(tenantId, 'person_identity', 'nationality_code', input.nationalityCode);
    await this.#validateFieldValue(tenantId, 'person_identity', 'domicile_code', input.domicileCode);

    const created = await withTenantContext(this.db, tenantId, async (tx) => {
      const sequenceRows = await tx.execute(
        sql`SELECT nextval('student_number_seq') AS nextval`,
      ) as unknown as Array<{ nextval: string }>;
      const sequenceRow = sequenceRows[0];
      if (!sequenceRow) {
        throw new Error('Student number sequence did not return a value');
      }

      const studentNumber = String(sequenceRow.nextval);
      const personId      = randomUUID();
      const identityId    = randomUUID();
      const now           = clockNow();

      await tx.insert(persons).values({
        id:              personId,
        tenantId:        tenantId as `${string}-${string}-${string}-${string}-${string}`,
        studentNumber,
        personStatusCode: 'prospective',
        sourceSystem:    input.sourceSystem ?? null,
        sourceReference: input.sourceReference ?? null,
      });

      await tx.insert(personIdentities).values({
        versionId:          randomUUID(),
        id:                 identityId,
        tenantId:           tenantId as `${string}-${string}-${string}-${string}-${string}`,
        personId:           personId,
        legalFirstName:     input.legalFirstName,
        legalFamilyName:    input.legalFamilyName,
        preferredName:      input.preferredName ?? null,
        dateOfBirth:        input.dateOfBirth ?? null,
        genderCode:         input.genderCode ?? null,
        nationalityCode:    input.nationalityCode ?? null,
        domicileCode:       input.domicileCode ?? null,
        ethnicityCode:      null,
        emailInstitutional: input.emailInstitutional ?? null,
        emailPersonal:      input.emailPersonal ?? null,
        phoneMobile:        input.phoneMobile ?? null,
        validFrom:          now,
        validTo:            null,
        recordedAt:         now,
        recordedUntil:      null,
      });

      const eventIds = await this.#raise(tx, tenantId, raise, EVENT_TYPES.STUDENT_CREATED, 'personal', {
        personId, studentNumber, tenantId, sourceSystem: input.sourceSystem,
      });
      return { personId, studentNumber, eventIds };
    });
    await this.events?.publishNow(tenantId, created.eventIds);
    await this.#afterPersonCreated(tenantId, created.personId);
    return { personId: created.personId, studentNumber: created.studentNumber };
  }

  /** createPerson, then tell the service desk (F-SIS-ITSM-01). */
  async #afterPersonCreated(tenantId: string, personId: string): Promise<void> {
    if (this.delivery) await requestItsmSnapshot(this.delivery, this.db, tenantId, personId, `person-created:${personId}`);
  }

  /**
   * Retrieve a person with their current identity snapshot.
   */
  async getPerson(personId: string, tenantId: string): Promise<PersonDto | null> {
    const results = await withTenantContext(this.db, tenantId, async (tx) => {
      return tx
        .select()
        .from(persons)
        .leftJoin(
          personIdentities,
          and(
            eq(personIdentities.personId, persons.id),
            isNull(personIdentities.recordedUntil),
          ),
        )
        .where(
          and(
            eq(persons.id, personId as `${string}-${string}-${string}-${string}-${string}`),
            eq(persons.tenantId, tenantId as `${string}-${string}-${string}-${string}-${string}`),
          ),
        )
        .limit(1);
    });

    if (results.length === 0) return null;
    const row = results[0]!;

    return {
      personId:        row.person.id,
      studentNumber:   row.person.studentNumber,
      hesaId:          row.person.hesaId,
      personStatusCode: row.person.personStatusCode,
      sourceSystem:    row.person.sourceSystem,
      createdAt:       row.person.createdAt,
      identity: row.person_identity ? {
        versionId:           row.person_identity.versionId,
        legalFirstName:      row.person_identity.legalFirstName,
        legalFamilyName:     row.person_identity.legalFamilyName,
        preferredName:       row.person_identity.preferredName,
        preferredPronouns:   row.person_identity.preferredPronouns,
        dateOfBirth:         row.person_identity.dateOfBirth,
        genderCode:          row.person_identity.genderCode,
        nationalityCode:     row.person_identity.nationalityCode,
        domicileCode:        row.person_identity.domicileCode,
        emailInstitutional:  row.person_identity.emailInstitutional,
        emailPersonal:       row.person_identity.emailPersonal,
        phoneMobile:         row.person_identity.phoneMobile,
        validFrom:           row.person_identity.validFrom,
        recordedAt:          row.person_identity.recordedAt,
      } : null,
    };
  }

  /**
   * List person summaries for a tenant (paginated, with optional search/filter).
   */
  async listPersons(
    tenantId: string,
    opts: { limit?: number; offset?: number; search?: string; statusCode?: string } = {},
  ): Promise<PersonSummaryDto[]> {
    const limit  = opts.limit  ?? 20;
    const offset = opts.offset ?? 0;
    const tokens = opts.search
      ? opts.search.trim().split(/\s+/).map(t => `%${t}%`)
      : [];

    // ADR-031 item 6: a student number, HUSID or alias value of a merged-away
    // person finds the survivor, with mergedFrom. A token matches the names,
    // student number and HUSID, or is exactly an identifier alias.
    const raw = opts.search ? opts.search.trim().split(/\s+/) : [];
    const summary = (tx: TenantScopedDb, where: ReturnType<typeof and>) => tx
      .select({
        personId:        persons.id,
        studentNumber:   persons.studentNumber,
        statusCode:      persons.personStatusCode,
        legalFirstName:  personIdentities.legalFirstName,
        legalFamilyName: personIdentities.legalFamilyName,
      })
      .from(persons)
      .leftJoin(personIdentities, and(eq(personIdentities.personId, persons.id), isNull(personIdentities.recordedUntil)))
      .where(where);

    const result = await withTenantContext(this.db, tenantId, async (tx) => {
      const rows = await summary(tx, and(
        eq(persons.tenantId, tenantId as `${string}-${string}-${string}-${string}-${string}`),
        ...(opts.statusCode ? [eq(persons.personStatusCode, opts.statusCode)] : []),
        ...tokens.map((pat, i) => or(
          ilike(personIdentities.legalFirstName,  pat),
          ilike(personIdentities.legalFamilyName, pat),
          ilike(persons.studentNumber,             pat),
          ilike(persons.hesaId,                    pat),
          sql`${persons.id} IN (SELECT person_id FROM person_identifier_alias WHERE tenant_id = ${tenantId}::uuid AND value = ${raw[i]})`,
        )),
      )).limit(limit).offset(offset);

      // Replace each merged-away person by the survivor its current redirect names.
      const merged = rows.filter((r) => r.statusCode === 'merged').map((r) => r.personId);
      const redirects = merged.length === 0 ? [] : await tx.execute(sql`SELECT old_person_id::text AS old_id, new_person_id::text AS new_id FROM identity_redirect
        WHERE tenant_id = ${tenantId}::uuid AND ended_at IS NULL AND old_person_id IN (${sql.join(merged.map((m) => sql`${m}::uuid`), sql`, `)})`) as unknown as Array<{ old_id: string; new_id: string }>;
      const survivorOf = new Map(redirects.map((r) => [r.old_id, r.new_id]));
      const missing = [...new Set(redirects.map((r) => r.new_id))].filter((id) => !rows.some((r) => r.personId === id));
      const survivors = missing.length === 0 ? [] : await summary(tx, and(
        eq(persons.tenantId, tenantId as `${string}-${string}-${string}-${string}-${string}`),
        sql`${persons.id} IN (${sql.join(missing.map((m) => sql`${m}::uuid`), sql`, `)})`,
      ));
      return { rows, survivorOf, survivors };
    });

    const out = new Map<string, PersonSummaryDto>();
    const add = (r: { personId: string; studentNumber: string; legalFirstName: string | null; legalFamilyName: string | null }) => {
      if (!out.has(r.personId)) out.set(r.personId, { personId: r.personId, studentNumber: r.studentNumber, legalFirstName: r.legalFirstName ?? '', legalFamilyName: r.legalFamilyName ?? '' });
      return out.get(r.personId)!;
    };
    const byId = new Map([...result.rows, ...result.survivors].map((r) => [r.personId, r]));
    for (const r of result.rows) {
      const survivorId = result.survivorOf.get(r.personId);
      const survivor = survivorId ? byId.get(survivorId) : undefined;
      if (!survivor) { add(r); continue; }
      const dto = add(survivor);
      dto.mergedFrom = [...(dto.mergedFrom ?? []), r.personId];
    }
    return [...out.values()];
  }

  /**
   * Update personal identity by closing the current version and inserting
   * a new bitemporal record with patched fields.
   */
  async updatePersonIdentity(
    personId: string,
    tenantId: string,
    patch: PersonIdentityPatch,
    validFrom: Date = clockNow(),
    raise?: RaiseEvent & { effectiveDate: string },
  ): Promise<void> {
    await this.#assertBirthDateNotFuture(tenantId, patch.dateOfBirth);
    await this.#validateFieldValue(tenantId, 'person_identity', 'gender_code', patch.genderCode);
    await this.#validateFieldValue(tenantId, 'person_identity', 'nationality_code', patch.nationalityCode);
    await this.#validateFieldValue(tenantId, 'person_identity', 'domicile_code', patch.domicileCode);

    const eventIds = await withTenantContext(this.db, tenantId, async (tx) => {
      // Find current identity version
      const current = await tx
        .select()
        .from(personIdentities)
        .where(
          and(
            eq(personIdentities.personId, personId as `${string}-${string}-${string}-${string}-${string}`),
            eq(personIdentities.tenantId, tenantId as `${string}-${string}-${string}-${string}-${string}`),
            isNull(personIdentities.recordedUntil),
          ),
        )
        .limit(1);

      if (current.length === 0) {
        throw new NotFoundError('PersonIdentity', personId);
      }

      const existing = current[0]!;
      assertChangeAfterCurrentVersion(existing.validFrom, validFrom);
      const now = clockNow();

      // Close current version (both record-time and valid-time axes)
      await tx
        .update(personIdentities)
        .set({ recordedUntil: now, validTo: validFrom })
        .where(eq(personIdentities.versionId, existing.versionId));

      // Insert new version
      await tx.insert(personIdentities).values({
        versionId:          randomUUID(),
        id:                 existing.id,
        tenantId:           existing.tenantId,
        personId:           existing.personId,
        legalFirstName:     patch.legalFirstName  ?? existing.legalFirstName,
        legalFamilyName:    patch.legalFamilyName ?? existing.legalFamilyName,
        preferredName:      patch.preferredName   ?? existing.preferredName,
        preferredPronouns:  'preferredPronouns' in patch ? (patch.preferredPronouns ?? null) : existing.preferredPronouns,
        dateOfBirth:        patch.dateOfBirth     ?? existing.dateOfBirth,
        genderCode:         patch.genderCode      ?? existing.genderCode,
        nationalityCode:    patch.nationalityCode ?? existing.nationalityCode,
        domicileCode:       patch.domicileCode    ?? existing.domicileCode,
        ethnicityCode:      existing.ethnicityCode,
        emailInstitutional: patch.emailInstitutional ?? existing.emailInstitutional,
        emailPersonal:      patch.emailPersonal      ?? existing.emailPersonal,
        phoneMobile:        patch.phoneMobile         ?? existing.phoneMobile,
        validFrom,
        validTo:        null,
        recordedAt:     now,
        recordedUntil:  null,
      });
      const changedFields = Object.keys(patch).filter((k) => (patch as Record<string, unknown>)[k] !== undefined);
      return this.#raise(tx, tenantId, raise, EVENT_TYPES.STUDENT_IDENTITY_UPDATED, 'personal', {
        personId, changedFields, effectiveDate: raise?.effectiveDate,
      });
    });
    await this.events?.publishNow(tenantId, eventIds);
    if (this.delivery) {
      await requestItsmSnapshot(this.delivery, this.db, tenantId, personId, `identity-updated:${personId}:${validFrom.toISOString()}:${clockNow().toISOString()}`);
    }
  }

  async requestIdentityChange(
    tenantId: string,
    personId: string,
    input: IdentityChangeRequestInput,
    requesterId: string,
    reason?: string,
  ): Promise<IdentityChangeRequestDto> {
    if (!this.workflowBridge) throw new ValidationError('Legal identity change workflow is not configured');
    if (!input.genderCode && !input.nationalityCode) {
      throw new ValidationError('At least one of genderCode or nationalityCode is required');
    }
    await this.#validateFieldValue(tenantId, 'person_identity', 'gender_code', input.genderCode);
    await this.#validateFieldValue(tenantId, 'person_identity', 'nationality_code', input.nationalityCode);
    await this.#ensurePersonExists(personId, tenantId);

    const context: Record<string, unknown> = {
      personId,
      patch: { ...(input.genderCode ? { genderCode: input.genderCode } : {}), ...(input.nationalityCode ? { nationalityCode: input.nationalityCode } : {}) },
      ...(reason ? { reason } : {}),
    };

    const workflowDefinitionVersionId = await this.#getActiveIdentityChangeWorkflowVersionId(tenantId);
    return this.#identityChangeReview().start(tenantId, {
      workflowDefinitionVersionId, subjectEntityId: personId, startedBy: requesterId, context,
    });
  }

  async listPendingIdentityChangeRequests(tenantId: string): Promise<IdentityChangeRequestDto[]> {
    const rows = await withTenantContext(this.db, tenantId, async (tx) =>
      tx.select({ instance: workflowInstances, task: workflowTasks })
        .from(workflowInstances)
        .innerJoin(workflowTasks, and(
          eq(workflowTasks.workflowInstanceId, workflowInstances.id),
          eq(workflowTasks.stepKey, IDENTITY_CHANGE_DECISION_STEP_KEY),
        ))
        .where(and(
          eq(workflowInstances.tenantId, tenantId as Uuid),
          eq(workflowInstances.workflowCode, IDENTITY_CHANGE_WORKFLOW_CODE),
          eq(workflowInstances.statusCode, 'running'),
        ))
        .orderBy(desc(workflowInstances.startedAt)),
    );
    return rows.map((r) => identityChangeRequestToDto(r.instance, r.task));
  }

  /** Self-service "my requests" list — any status, scoped to one person. */
  async listIdentityChangeRequestsForPerson(tenantId: string, personId: string): Promise<IdentityChangeRequestDto[]> {
    const rows = await withTenantContext(this.db, tenantId, async (tx) =>
      tx.select({ instance: workflowInstances, task: workflowTasks })
        .from(workflowInstances)
        .innerJoin(workflowTasks, and(
          eq(workflowTasks.workflowInstanceId, workflowInstances.id),
          eq(workflowTasks.stepKey, IDENTITY_CHANGE_DECISION_STEP_KEY),
        ))
        .where(and(
          eq(workflowInstances.tenantId, tenantId as Uuid),
          eq(workflowInstances.workflowCode, IDENTITY_CHANGE_WORKFLOW_CODE),
          eq(workflowInstances.subjectEntityId, personId as Uuid),
        ))
        .orderBy(desc(workflowInstances.startedAt)),
    );
    return rows.map((r) => identityChangeRequestToDto(r.instance, r.task));
  }

  async decideIdentityChangeRequest(
    tenantId: string,
    workflowInstanceId: string,
    decisionCode: 'approved' | 'rejected',
    actorId: string,
    reason?: string,
  ): Promise<ReviewDecisionResult> {
    const review = this.#identityChangeReview();
    const instance = await this.#getIdentityChangeInstance(tenantId, workflowInstanceId);
    if (instance.statusCode !== 'running') {
      throw new ValidationError(`Cannot decide an identity change request in status '${instance.statusCode}'`);
    }
    const task = await this.#findIdentityChangeDecisionTask(tenantId, workflowInstanceId);
    return review.decide(tenantId, {
      instance, legacyTaskId: task?.id ?? null, decisionCode, actorId, ...(reason ? { reason } : {}),
      effect: (input) => this.#applyIdentityChange(input),
    });
  }

  async #getActiveIdentityChangeWorkflowVersionId(tenantId: string): Promise<string> {
    const rows = await withTenantContext(this.db, tenantId, async (tx) =>
      tx.select({ versionId: workflowDefinitionVersions.id })
        .from(workflowDefinitions)
        .innerJoin(
          workflowDefinitionVersions,
          and(
            eq(workflowDefinitionVersions.workflowDefinitionId, workflowDefinitions.id),
            eq(workflowDefinitionVersions.versionNumber, workflowDefinitions.currentVersionNumber),
          ),
        )
        .where(and(
          eq(workflowDefinitions.definitionCode, IDENTITY_CHANGE_WORKFLOW_CODE),
          eq(workflowDefinitions.statusCode, 'active'),
          eq(workflowDefinitionVersions.statusCode, 'active'),
        ))
        .limit(1),
    );
    if (!rows[0]) throw new NotFoundError('WorkflowDefinition', IDENTITY_CHANGE_WORKFLOW_CODE);
    return rows[0].versionId;
  }

  async #getIdentityChangeInstance(tenantId: string, workflowInstanceId: string) {
    const rows = await withTenantContext(this.db, tenantId, async (tx) =>
      tx.select().from(workflowInstances).where(and(
        eq(workflowInstances.id, workflowInstanceId as Uuid),
        eq(workflowInstances.tenantId, tenantId as Uuid),
        eq(workflowInstances.workflowCode, IDENTITY_CHANGE_WORKFLOW_CODE),
      )).limit(1),
    );
    if (!rows[0]) throw new NotFoundError('WorkflowInstance', workflowInstanceId);
    return rows[0];
  }

  async #findIdentityChangeDecisionTask(tenantId: string, workflowInstanceId: string) {
    const rows = await withTenantContext(this.db, tenantId, async (tx) =>
      tx.select().from(workflowTasks).where(and(
        eq(workflowTasks.workflowInstanceId, workflowInstanceId as Uuid),
        eq(workflowTasks.tenantId, tenantId as Uuid),
        eq(workflowTasks.stepKey, IDENTITY_CHANGE_DECISION_STEP_KEY),
      )).limit(1),
    );
    return rows[0] ?? null;
  }

  /**
   * Return all identity versions for a person, ordered by recorded_at.
   */
  async getIdentityHistory(personId: string, tenantId: string): Promise<PersonIdentityDto[]> {
    const rows = await withTenantContext(this.db, tenantId, async (tx) => {
      return tx
        .select()
        .from(personIdentities)
        .where(
          and(
            eq(personIdentities.personId, personId as `${string}-${string}-${string}-${string}-${string}`),
            eq(personIdentities.tenantId, tenantId as `${string}-${string}-${string}-${string}-${string}`),
          ),
        )
        .orderBy(personIdentities.recordedAt);
    });

    return rows.map((r) => ({
      versionId:           r.versionId,
      legalFirstName:      r.legalFirstName,
      legalFamilyName:     r.legalFamilyName,
      preferredName:       r.preferredName,
      preferredPronouns:   r.preferredPronouns,
      dateOfBirth:         r.dateOfBirth,
      genderCode:          r.genderCode,
      nationalityCode:     r.nationalityCode,
      domicileCode:        r.domicileCode,
      emailInstitutional:  r.emailInstitutional,
      emailPersonal:       r.emailPersonal,
      phoneMobile:         r.phoneMobile,
      validFrom:           r.validFrom,
      recordedAt:          r.recordedAt,
    }));
  }

  /**
   * Add or update an address.  Closes the existing current address of the
   * same type (if any) before inserting the new version.
   */
  async addAddress(
    personId: string,
    tenantId: string,
    input: AddressInput,
  ): Promise<string> {
    await this.#validateFieldValue(tenantId, 'student_address', 'address_type_code', input.addressTypeCode);
    await this.#ensurePersonExists(personId, tenantId);

    return withTenantContext(this.db, tenantId, async (tx) => {
      const now      = clockNow();
      const validFrom = input.validFrom ?? now;

      const currentOfType = await tx
        .select({ validFrom: studentAddresses.validFrom })
        .from(studentAddresses)
        .where(
          and(
            eq(studentAddresses.personId, personId as `${string}-${string}-${string}-${string}-${string}`),
            eq(studentAddresses.tenantId, tenantId as `${string}-${string}-${string}-${string}-${string}`),
            eq(studentAddresses.addressTypeCode, input.addressTypeCode),
            isNull(studentAddresses.recordedUntil),
          ),
        );
      for (const row of currentOfType) assertChangeAfterCurrentVersion(row.validFrom, validFrom);

      // Close any existing current address of this type
      await tx
        .update(studentAddresses)
        .set({ recordedUntil: now, validTo: validFrom })
        .where(
          and(
            eq(studentAddresses.personId, personId as `${string}-${string}-${string}-${string}-${string}`),
            eq(studentAddresses.tenantId, tenantId as `${string}-${string}-${string}-${string}-${string}`),
            eq(studentAddresses.addressTypeCode, input.addressTypeCode),
            isNull(studentAddresses.recordedUntil),
          ),
        );

      const addressId = randomUUID();

      await tx.insert(studentAddresses).values({
        versionId:       randomUUID(),
        id:              addressId,
        tenantId:        tenantId as `${string}-${string}-${string}-${string}-${string}`,
        personId:        personId as `${string}-${string}-${string}-${string}-${string}`,
        addressTypeCode: input.addressTypeCode,
        line1:           input.line1,
        line2:           input.line2 ?? null,
        city:            input.city  ?? null,
        postcode:        input.postcode    ?? null,
        countryCode:     input.countryCode ?? null,
        validFrom,
        validTo:       null,
        recordedAt:    now,
        recordedUntil: null,
      });

      return addressId;
    });
  }

  /**
   * List current addresses for a person.
   */
  async listAddresses(personId: string, tenantId: string) {
    return withTenantContext(this.db, tenantId, async (tx) => {
      return tx
        .select()
        .from(studentAddresses)
        .where(
          and(
            eq(studentAddresses.personId, personId as `${string}-${string}-${string}-${string}-${string}`),
            eq(studentAddresses.tenantId, tenantId as `${string}-${string}-${string}-${string}-${string}`),
            isNull(studentAddresses.recordedUntil),
          ),
        );
    });
  }

  /**
   * Fetch a single current address by id, for pre-populating the edit form.
   */
  async getAddress(personId: string, addressId: string, tenantId: string) {
    const rows = await withTenantContext(this.db, tenantId, async (tx) =>
      tx
        .select()
        .from(studentAddresses)
        .where(
          and(
            eq(studentAddresses.id,       addressId as `${string}-${string}-${string}-${string}-${string}`),
            eq(studentAddresses.personId, personId  as `${string}-${string}-${string}-${string}-${string}`),
            eq(studentAddresses.tenantId, tenantId   as `${string}-${string}-${string}-${string}-${string}`),
            isNull(studentAddresses.recordedUntil),
          ),
        )
        .limit(1),
    );
    return rows[0] ?? null;
  }

  /**
   * Remove an address. Closes the current bitemporal record without
   * inserting a replacement — unlike addAddress's upsert-by-type behaviour,
   * this is a genuine removal (history is preserved via recordedUntil/validTo).
   */
  async deleteAddress(personId: string, addressId: string, tenantId: string): Promise<void> {
    const now = clockNow();
    const result = await withTenantContext(this.db, tenantId, async (tx) =>
      tx
        .update(studentAddresses)
        .set({ recordedUntil: now, validTo: now })
        .where(
          and(
            eq(studentAddresses.id,       addressId as `${string}-${string}-${string}-${string}-${string}`),
            eq(studentAddresses.personId, personId  as `${string}-${string}-${string}-${string}-${string}`),
            eq(studentAddresses.tenantId, tenantId   as `${string}-${string}-${string}-${string}-${string}`),
            isNull(studentAddresses.recordedUntil),
          ),
        )
        .returning({ id: studentAddresses.id }),
    );
    if (result.length === 0) throw new NotFoundError('StudentAddress', addressId);
  }

  /**
   * Add a disability declaration.  Each declaration is a new bitemporal record.
   * Returns the logical declaration id.
   */
  async addDisabilityDeclaration(
    personId: string,
    tenantId: string,
    input: DisabilityDeclarationInput,
    raise?: RaiseEvent,
  ): Promise<string> {
    await this.#validateFieldValue(tenantId, 'disability_declaration', 'disability_category_code', input.disabilityCategoryCode);
    await this.#validateFieldValue(tenantId, 'disability_declaration', 'declaration_status_code', input.declarationStatusCode ?? 'declared');
    await this.#ensurePersonExists(personId, tenantId);

    const added = await withTenantContext(this.db, tenantId, async (tx) => {
      const now           = clockNow();
      const declarationId = randomUUID();

      await tx.insert(disabilityDeclarations).values({
        versionId:              randomUUID(),
        id:                     declarationId,
        tenantId:               tenantId as `${string}-${string}-${string}-${string}-${string}`,
        personId:               personId as `${string}-${string}-${string}-${string}-${string}`,
        disabilityCategoryCode: input.disabilityCategoryCode,
        declarationStatusCode:  input.declarationStatusCode ?? 'declared',
        declaredAt:             now,
        notes:                  input.notes ?? null,
        validFrom:              now,
        validTo:                null,
        recordedAt:             now,
        recordedUntil:          null,
      });

      const eventIds = await this.#raise(tx, tenantId, raise, EVENT_TYPES.STUDENT_DISABILITY_DECLARATION_UPDATED, 'special-category', {
        personId, declarationId, disabilityCategoryCode: input.disabilityCategoryCode, declarationStatusCode: input.declarationStatusCode ?? 'declared',
      });
      return { declarationId, eventIds };
    });
    await this.events?.publishNow(tenantId, added.eventIds);
    return added.declarationId;
  }

  /**
   * List current disability declarations for a person.
   */
  async listDisabilityDeclarations(
    personId: string,
    tenantId: string,
  ): Promise<DisabilityDeclarationDto[]> {
    const rows = await withTenantContext(this.db, tenantId, async (tx) => {
      return tx
        .select()
        .from(disabilityDeclarations)
        .where(
          and(
            eq(disabilityDeclarations.personId, personId as `${string}-${string}-${string}-${string}-${string}`),
            eq(disabilityDeclarations.tenantId, tenantId as `${string}-${string}-${string}-${string}-${string}`),
            isNull(disabilityDeclarations.recordedUntil),
          ),
        );
    });

    return rows.map((r) => ({
      declarationId:          r.id,
      disabilityCategoryCode: r.disabilityCategoryCode,
      declarationStatusCode:  r.declarationStatusCode,
      declaredAt:             r.declaredAt,
      validFrom:              r.validFrom,
      notes:                  r.notes ?? null,
    }));
  }

  /**
   * Update the notes on a declaration. Inserts a new bitemporal version with
   * declarationStatusCode 'updated' (distinct from the original 'declared'
   * state, per the declaration-status-code value set), closing the current one.
   */
  async updateDisabilityDeclaration(
    personId: string,
    declarationId: string,
    tenantId: string,
    notes: string | null,
  ): Promise<void> {
    await this.#transitionDisabilityDeclaration(personId, declarationId, tenantId, 'updated', notes);
  }

  /** Withdraws (retracts) a declaration by inserting a 'withdrawn' version. */
  async withdrawDisabilityDeclaration(
    personId: string,
    declarationId: string,
    tenantId: string,
  ): Promise<void> {
    await this.#transitionDisabilityDeclaration(personId, declarationId, tenantId, 'withdrawn', undefined);
  }

  async #transitionDisabilityDeclaration(
    personId: string,
    declarationId: string,
    tenantId: string,
    declarationStatusCode: 'updated' | 'withdrawn',
    notes: string | null | undefined,
  ): Promise<void> {
    await withTenantContext(this.db, tenantId, async (tx) => {
      const current = await tx
        .select()
        .from(disabilityDeclarations)
        .where(
          and(
            eq(disabilityDeclarations.id,       declarationId as `${string}-${string}-${string}-${string}-${string}`),
            eq(disabilityDeclarations.personId, personId       as `${string}-${string}-${string}-${string}-${string}`),
            eq(disabilityDeclarations.tenantId, tenantId       as `${string}-${string}-${string}-${string}-${string}`),
            isNull(disabilityDeclarations.recordedUntil),
          ),
        )
        .limit(1);

      const existing = current[0];
      if (!existing) throw new NotFoundError('DisabilityDeclaration', declarationId);
      if (existing.declarationStatusCode === 'withdrawn') {
        throw new ValidationError('Cannot modify a withdrawn declaration');
      }

      const now = clockNow();

      await tx
        .update(disabilityDeclarations)
        .set({ recordedUntil: now, validTo: now })
        .where(
          and(
            eq(disabilityDeclarations.id, declarationId as `${string}-${string}-${string}-${string}-${string}`),
            eq(disabilityDeclarations.tenantId, tenantId as `${string}-${string}-${string}-${string}-${string}`),
            isNull(disabilityDeclarations.recordedUntil),
          ),
        );

      await tx.insert(disabilityDeclarations).values({
        versionId:              randomUUID(),
        id:                     declarationId as `${string}-${string}-${string}-${string}-${string}`,
        tenantId:               tenantId as `${string}-${string}-${string}-${string}-${string}`,
        personId:               personId as `${string}-${string}-${string}-${string}-${string}`,
        disabilityCategoryCode: existing.disabilityCategoryCode,
        declarationStatusCode,
        declaredAt:             existing.declaredAt,
        notes:                  notes !== undefined ? notes : existing.notes,
        validFrom:              now,
        validTo:                null,
        recordedAt:             now,
        recordedUntil:          null,
      });
    });
  }

  async updateHesaId(personId: string, tenantId: string, hesaId: string, raise?: RaiseEvent): Promise<void> {
    await this.#ensurePersonExists(personId, tenantId);

    const [holder] = await withTenantContext(this.db, tenantId, (tx) => tx.select({ id: persons.id }).from(persons)
      .where(and(eq(persons.tenantId, tenantId as `${string}-${string}-${string}-${string}-${string}`), eq(persons.hesaId, hesaId))).limit(1));
    if (holder && holder.id !== personId) throw new ConflictError('Another student already has this HESA identifier (BL-736)');

    const eventIds = await withTenantContext(this.db, tenantId, async (tx) => {
      await tx
        .update(persons)
        .set({ hesaId })
        .where(
          and(
            eq(persons.id, personId as `${string}-${string}-${string}-${string}-${string}`),
            eq(persons.tenantId, tenantId as `${string}-${string}-${string}-${string}-${string}`),
          ),
        );
      return this.#raise(tx, tenantId, raise, EVENT_TYPES.STUDENT_IDENTITY_UPDATED, 'personal', {
        personId, changedFields: ['hesaId'], effectiveDate: clockNow().toISOString(),
      });
    });
    await this.events?.publishNow(tenantId, eventIds);
  }

  async requestIdentityVerification(
    personId: string,
    tenantId: string,
    input: IdentityVerificationRequestInput = {},
    raise?: RaiseEvent,
  ): Promise<string> {
    await this.#ensurePersonExists(personId, tenantId);

    const { verificationCheckId, eventIds } = await withTenantContext(this.db, tenantId, async (tx) => {
      const now = clockNow();
      const verificationCheckId = randomUUID();

      await tx.insert(identityVerificationChecks).values({
        versionId:         randomUUID(),
        id:                verificationCheckId,
        tenantId:          tenantId as `${string}-${string}-${string}-${string}-${string}`,
        personId:          personId as `${string}-${string}-${string}-${string}-${string}`,
        statusCode:        'requested',
        confidenceScore:   null,
        fraudFlag:         false,
        providerReference: input.providerReference ?? null,
        requestedAt:       now,
        completedAt:       null,
        validFrom:         now,
        validTo:           null,
        recordedAt:        now,
        recordedUntil:     null,
      });

      const eventIds = await this.#raise(tx, tenantId, raise, EVENT_TYPES.IDENTITY_VERIFICATION_REQUESTED, 'personal', { personId, verificationCheckId });
      return { verificationCheckId, eventIds };
    });
    await this.events?.publishNow(tenantId, eventIds);
    // F-SIS-OIV-01: ask the verification provider (manual by default).
    if (this.delivery) await requestIdentityVerification(this.delivery, this.db, tenantId, personId, verificationCheckId);
    return verificationCheckId;
  }

  async completeIdentityVerification(
    personId: string,
    tenantId: string,
    verificationCheckId: string,
    input: IdentityVerificationCompletionInput,
    raise?: RaiseEvent,
  ): Promise<void> {
    const currentRows = await withTenantContext(this.db, tenantId, async (tx) =>
      tx
        .select()
        .from(identityVerificationChecks)
        .where(
          and(
            eq(identityVerificationChecks.id, verificationCheckId as `${string}-${string}-${string}-${string}-${string}`),
            eq(identityVerificationChecks.personId, personId as `${string}-${string}-${string}-${string}-${string}`),
            eq(identityVerificationChecks.tenantId, tenantId as `${string}-${string}-${string}-${string}-${string}`),
            isNull(identityVerificationChecks.recordedUntil),
          ),
        )
        .limit(1),
    );

    const current = currentRows[0];
    if (!current) {
      throw new NotFoundError('IdentityVerificationCheck', verificationCheckId);
    }
    if (current.statusCode !== 'requested') {
      throw new ValidationError(`Identity verification check '${verificationCheckId}' has already been completed`);
    }

    const now = clockNow();
    const completedAt = input.completedAt ?? now;

    const eventIds = await withTenantContext(this.db, tenantId, async (tx) => {
      await tx
        .update(identityVerificationChecks)
        .set({ recordedUntil: now, validTo: completedAt })
        .where(eq(identityVerificationChecks.versionId, current.versionId));

      await tx.insert(identityVerificationChecks).values({
        versionId:         randomUUID(),
        id:                current.id,
        tenantId:          current.tenantId,
        personId:          current.personId,
        statusCode:        input.statusCode,
        confidenceScore:   input.confidenceScore ?? current.confidenceScore,
        fraudFlag:         input.fraudFlag ?? input.statusCode === 'fraud-flagged',
        providerReference: input.providerReference ?? current.providerReference,
        requestedAt:       current.requestedAt,
        completedAt,
        validFrom:         completedAt,
        validTo:           null,
        recordedAt:        now,
        recordedUntil:     null,
      });
      return this.#raise(tx, tenantId, raise, EVENT_TYPES.IDENTITY_VERIFICATION_COMPLETED, input.statusCode === 'fraud-flagged' ? 'special-category' : 'personal', {
        personId, verificationCheckId, statusCode: input.statusCode, fraudFlag: input.fraudFlag ?? input.statusCode === 'fraud-flagged',
      });
    });
    await this.events?.publishNow(tenantId, eventIds);
    // The provider's outcome answers the F-SIS-OIV-01 request.
    if (this.delivery) await this.delivery.completeForSubject(tenantId, OIV_FLOW, verificationCheckId);
  }

  async updatePersonStatus(
    personId: string,
    tenantId: string,
    statusCode: 'prospective' | 'student' | 'alumnus' | 'deceased' | 'merged',
  ): Promise<void> {
    await this.#ensurePersonExists(personId, tenantId);

    await withTenantContext(this.db, tenantId, async (tx) => {
      await tx
        .update(persons)
        .set({ personStatusCode: statusCode })
        .where(
          and(
            eq(persons.id, personId as `${string}-${string}-${string}-${string}-${string}`),
            eq(persons.tenantId, tenantId as `${string}-${string}-${string}-${string}-${string}`),
          ),
        );
    });
  }

  async listIdentityVerificationChecks(
    personId: string,
    tenantId: string,
  ): Promise<IdentityVerificationCheckDto[]> {
    await this.#ensurePersonExists(personId, tenantId);

    const rows = await withTenantContext(this.db, tenantId, async (tx) =>
      tx
        .select()
        .from(identityVerificationChecks)
        .where(
          and(
            eq(identityVerificationChecks.personId, personId as `${string}-${string}-${string}-${string}-${string}`),
            eq(identityVerificationChecks.tenantId, tenantId as `${string}-${string}-${string}-${string}-${string}`),
            isNull(identityVerificationChecks.recordedUntil),
          ),
        ),
    );

    return rows.map((r) => ({
      verificationCheckId: r.id,
      statusCode:          r.statusCode,
      confidenceScore:     r.confidenceScore,
      fraudFlag:           r.fraudFlag,
      providerReference:   r.providerReference,
      requestedAt:         r.requestedAt,
      completedAt:         r.completedAt,
      validFrom:           r.validFrom,
      recordedAt:          r.recordedAt,
    }));
  }
}

function identityChangeRequestToDto(
  instance: typeof workflowInstances.$inferSelect,
  task: typeof workflowTasks.$inferSelect,
): IdentityChangeRequestDto {
  return {
    workflowInstanceId: instance.id,
    workflowTaskId:      task.id,
    statusCode:          instance.statusCode,
    context:             instance.context,
    startedAt:           instance.startedAt,
  };
}
