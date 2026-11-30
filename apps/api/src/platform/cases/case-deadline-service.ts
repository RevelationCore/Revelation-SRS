import { caseDeadlines, valueSetMembers, valueSets, withTenantContext, type CaseDeadline, type Db, type TenantScopedDb } from '@revelation-srs/db';
import { EVENT_TYPES, NotFoundError, ROLES, ValidationError, type CaseDeadlineMissedV1Payload } from '@revelation-srs/domain';
import { and, eq, sql } from 'drizzle-orm';

import type { AuditService } from '../audit/service.js';
import { workingDaysBeforeFor } from '../calendar/working-days.js';
import { clockNow } from '../clock.js';
import type { EventOutbox } from '../integration-bus/event-outbox.js';

type Uuid = `${string}-${string}-${string}-${string}-${string}`;

export const DEADLINE_TYPE_SET = 'case-deadline-type-code';

/** A case-deadline-type-code member's metadata (ADR-039 decision 3). */
export interface DeadlineTypeRules {
  statutory:             boolean;
  escalateToRoleCode:    string | null;
  warnBeforeWorkingDays: number;
}

export interface SetDeadlineInput {
  tenantId:         string;
  subjectType:      string;
  subjectId:        string;
  /** The business process reference, for example BP-08-004. */
  processId:        string;
  deadlineTypeCode: string;
  dueAt:            Date;
  ownerRoleCode:    string;
  ownerActorId?:    string | null;
  businessCaseId?:  string | null;
  actorId:          string;
}

export interface DeadlineCaller { sub: string; roles: readonly string[] }

export interface CaseDeadlineDto {
  id:                  string;
  processId:           string;
  deadlineTypeCode:    string;
  statutory:           boolean;
  subjectType:         string;
  subjectId:           string;
  businessCaseId:      string | null;
  dueAt:               string;
  warnAt:              string | null;
  statusCode:          'open' | 'missed';
  warnedAt:            string | null;
  missedAt:            string | null;
  ownerRoleCode:       string;
  ownerActorId:        string | null;
  escalatedToRoleCode: string | null;
  needsAttention:      boolean;
}

export interface ListDeadlinesOptions {
  scope?:            'mine' | 'team' | 'all';
  attention?:        boolean;
  statusCode?:       'open' | 'missed';
  processId?:        string;
  deadlineTypeCode?: string;
  limit?:            number;
  /** The last row's `dueAt|id` from the previous page. */
  cursor?:           string;
}

const SWEEP_BATCH = 500;
const ROLE_SET = new Set<string>(ROLES);

/**
 * Case deadlines (ADR-039 decision 3, ADR-041; BL-581). A domain service
 * sets, moves and closes its deadline in the transaction of the case change
 * that sets, extends or meets it; a deadline is never inferred later. The
 * sweep warns at warn_at and marks a deadline missed at due_at, publishing
 * srs.case.deadline-missed through the event outbox. It changes no case and
 * no domain record, and writes no notification: the rows are the staff
 * role queue (ADR-041).
 */
export class CaseDeadlineService {
  constructor(
    private readonly db: Db,
    private readonly events: EventOutbox,
    private readonly audit: AuditService,
  ) {}

  /** A deadline type's rules, from its value-set member's metadata. */
  async rules(tenantId: string, deadlineTypeCode: string): Promise<DeadlineTypeRules> {
    const [member] = await withTenantContext(this.db, tenantId, (tx) => tx.select({ metadata: valueSetMembers.sourceMetadata })
      .from(valueSetMembers).innerJoin(valueSets, eq(valueSets.id, valueSetMembers.valueSetId))
      .where(and(eq(valueSets.setCode, DEADLINE_TYPE_SET), eq(valueSetMembers.code, deadlineTypeCode))).limit(1));
    if (!member) throw new ValidationError(`'${deadlineTypeCode}' is not a case deadline type`, [{ field: 'deadlineTypeCode', message: 'Not in case-deadline-type-code' }]);
    const m = (member.metadata ?? {}) as Record<string, unknown>;
    return {
      statutory:             m['statutory'] === true,
      escalateToRoleCode:    typeof m['escalateToRoleCode'] === 'string' ? m['escalateToRoleCode'] : null,
      warnBeforeWorkingDays: typeof m['warnBeforeWorkingDays'] === 'number' ? m['warnBeforeWorkingDays'] : 0,
    };
  }

  /** Sets a deadline in the caller's transaction. Returns its id. */
  async set(tx: TenantScopedDb, input: SetDeadlineInput): Promise<string> {
    assertRole(input.ownerRoleCode);
    const rules = await this.rules(input.tenantId, input.deadlineTypeCode);
    const warnAt = await this.#warnAt(input.tenantId, input.dueAt, rules);
    const [row] = await tx.insert(caseDeadlines).values({
      tenantId:         input.tenantId as Uuid,
      businessCaseId:   (input.businessCaseId ?? null) as Uuid | null,
      subjectType:      input.subjectType,
      subjectId:        input.subjectId as Uuid,
      processId:        input.processId,
      deadlineTypeCode: input.deadlineTypeCode,
      dueAt:            input.dueAt,
      warnAt,
      ownerRoleCode:    input.ownerRoleCode,
      ownerActorId:     input.ownerActorId ?? null,
    }).returning({ id: caseDeadlines.id });
    await this.audit.record({
      tenantId: input.tenantId, entityType: 'case_deadline', entityId: row!.id, actionType: 'create', actorType: 'user', actorId: input.actorId,
      afterValue: { deadlineTypeCode: input.deadlineTypeCode, dueAt: input.dueAt.toISOString(), ownerRoleCode: input.ownerRoleCode },
      source: { entityType: input.subjectType, entityId: input.subjectId },
    }, tx);
    return row!.id;
  }

  /** The open (or missed) deadline of a type for a subject, if any. */
  async findOpen(tx: TenantScopedDb, tenantId: string, subjectType: string, subjectId: string, deadlineTypeCode: string): Promise<CaseDeadline | null> {
    const [row] = await tx.select().from(caseDeadlines).where(and(
      eq(caseDeadlines.tenantId, tenantId as Uuid), eq(caseDeadlines.subjectType, subjectType), eq(caseDeadlines.subjectId, subjectId as Uuid),
      eq(caseDeadlines.deadlineTypeCode, deadlineTypeCode), sql`${caseDeadlines.statusCode} IN ('open', 'missed')`,
    )).limit(1);
    return row ?? null;
  }

  /**
   * Moves a deadline (an extension, a pause) in the caller's transaction. A
   * missed deadline moved later is open again; the miss stays in the audit
   * trail and the event already published (ADR-041 decision 3).
   */
  async move(tx: TenantScopedDb, tenantId: string, deadlineId: string, dueAt: Date, actorId: string): Promise<void> {
    const current = await this.#current(tx, tenantId, deadlineId);
    if (current.statusCode !== 'open' && current.statusCode !== 'missed') throw new ValidationError(`A ${current.statusCode} deadline cannot be moved`);
    const warnAt = await this.#warnAt(tenantId, dueAt, await this.rules(tenantId, current.deadlineTypeCode));
    await tx.update(caseDeadlines).set({ dueAt, warnAt, statusCode: 'open', warnedAt: null, missedAt: null, escalatedToRoleCode: null })
      .where(eq(caseDeadlines.id, deadlineId as Uuid));
    await this.audit.record({
      tenantId, entityType: 'case_deadline', entityId: deadlineId, fieldName: 'due_at', actionType: 'update', actorType: 'user', actorId,
      beforeValue: { dueAt: current.dueAt.toISOString(), statusCode: current.statusCode }, afterValue: { dueAt: dueAt.toISOString(), statusCode: 'open' },
    }, tx);
  }

  /** Closes a deadline as met or cancelled in the caller's transaction. A late `met` keeps its missed_at. */
  async close(tx: TenantScopedDb, tenantId: string, deadlineId: string, statusCode: 'met' | 'cancelled', actorId: string): Promise<void> {
    const current = await this.#current(tx, tenantId, deadlineId);
    if (current.statusCode !== 'open' && current.statusCode !== 'missed') return; // already closed: closing again changes nothing
    await tx.update(caseDeadlines).set({ statusCode, closedAt: clockNow(), closedBy: actorId }).where(eq(caseDeadlines.id, deadlineId as Uuid));
    await this.audit.record({
      tenantId, entityType: 'case_deadline', entityId: deadlineId, fieldName: 'status_code', actionType: 'update', actorType: 'user', actorId,
      beforeValue: { statusCode: current.statusCode }, afterValue: { statusCode },
    }, tx);
  }

  /**
   * The sweep, for every tenant: warn, then mark missed. Each step is one
   * transaction per tenant under a transaction advisory lock, claiming rows
   * with SKIP LOCKED and repeating the state condition in the update, so two
   * workers or a rerun act once (P-11).
   */
  async sweep(): Promise<{ warned: number; missed: number }> {
    const tenants = await this.db.execute(sql`SELECT id::text AS id FROM tenant`) as unknown as Array<{ id: string }>;
    let warned = 0;
    let missed = 0;
    for (const { id } of tenants) {
      warned += await this.#warn(id);
      const r = await this.#miss(id);
      missed += r.missed;
      await this.events.publishNow(id, r.eventIds);
    }
    return { warned, missed };
  }

  async #warn(tenantId: string): Promise<number> {
    return withTenantContext(this.db, tenantId, async (tx) => {
      if (!await this.#lock(tx, 'warn')) return 0;
      const rows = await tx.execute(sql`
        UPDATE case_deadline SET warned_at = now()
        WHERE id IN (
          SELECT id FROM case_deadline
          WHERE tenant_id = ${tenantId}::uuid AND status_code = 'open' AND warned_at IS NULL AND warn_at <= now() AND due_at > now()
          ORDER BY warn_at LIMIT ${SWEEP_BATCH} FOR UPDATE SKIP LOCKED)
          AND status_code = 'open' AND warned_at IS NULL
        RETURNING id`) as unknown as Array<{ id: string }>;
      return rows.length;
    });
  }

  async #miss(tenantId: string): Promise<{ missed: number; eventIds: string[] }> {
    return withTenantContext(this.db, tenantId, async (tx) => {
      if (!await this.#lock(tx, 'miss')) return { missed: 0, eventIds: [] };
      const rows = await tx.execute(sql`
        UPDATE case_deadline d SET status_code = 'missed', missed_at = now(),
          escalated_to_role_code = (
            SELECT m.source_metadata ->> 'escalateToRoleCode' FROM value_set_member m JOIN value_set vs ON vs.id = m.value_set_id
            WHERE vs.set_code = ${DEADLINE_TYPE_SET} AND m.code = d.deadline_type_code LIMIT 1)
        WHERE d.id IN (
          SELECT id FROM case_deadline
          WHERE tenant_id = ${tenantId}::uuid AND status_code = 'open' AND due_at <= now()
          ORDER BY due_at LIMIT ${SWEEP_BATCH} FOR UPDATE SKIP LOCKED)
          AND d.status_code = 'open'
        RETURNING d.id::text, d.process_id, d.deadline_type_code, d.subject_type, d.subject_id::text, d.business_case_id::text,
          d.due_at, d.missed_at, d.owner_role_code, d.escalated_to_role_code,
          COALESCE((SELECT (m.source_metadata ->> 'statutory')::boolean FROM value_set_member m JOIN value_set vs ON vs.id = m.value_set_id
            WHERE vs.set_code = ${DEADLINE_TYPE_SET} AND m.code = d.deadline_type_code LIMIT 1), false) AS statutory`) as unknown as Array<{
          id: string; process_id: string; deadline_type_code: string; subject_type: string; subject_id: string; business_case_id: string | null;
          due_at: Date | string; missed_at: Date | string; owner_role_code: string; escalated_to_role_code: string | null; statutory: boolean;
        }>;
      const eventIds: string[] = [];
      for (const r of rows) {
        const payload: CaseDeadlineMissedV1Payload = {
          deadlineId: r.id, processId: r.process_id, deadlineTypeCode: r.deadline_type_code, statutory: r.statutory,
          subjectType: r.subject_type, subjectId: r.subject_id, businessCaseId: r.business_case_id,
          dueAt: new Date(r.due_at).toISOString(), missedAt: new Date(r.missed_at).toISOString(),
          ownerRoleCode: r.owner_role_code, escalatedToRoleCode: r.escalated_to_role_code,
        };
        eventIds.push(await this.events.enqueue(tx, {
          tenantId, type: EVENT_TYPES.CASE_DEADLINE_MISSED, correlationId: r.id, dataClassification: 'personal',
          partitionKey: r.subject_id, payload: payload as unknown as Record<string, unknown>,
        }));
      }
      return { missed: rows.length, eventIds };
    });
  }

  /** One sweep step per tenant at a time; another worker skips it rather than waits. */
  async #lock(tx: TenantScopedDb, step: string): Promise<boolean> {
    const [row] = await tx.execute(sql`SELECT pg_try_advisory_xact_lock(hashtext(${`case-deadlines:${step}`}), hashtext(current_setting('app.current_tenant_id', true))) AS ok`) as unknown as Array<{ ok: boolean }>;
    return row?.ok === true;
  }

  /**
   * The caller's queue (ADR-041 decision 4): rows not closed that are theirs
   * by actor, by owner role when no actor is named, or by escalation role
   * once missed. `team` adds their owner roles' rows assigned to others;
   * `all` is every row (the route checks case-deadline:read:all).
   */
  async list(tenantId: string, caller: DeadlineCaller, opts: ListDeadlinesOptions = {}): Promise<{ items: CaseDeadlineDto[]; nextCursor: string | null }> {
    const limit = Math.min(Math.max(opts.limit ?? 50, 1), 200);
    const roles = caller.roles.join(',');
    const scope = opts.scope ?? 'mine';
    const visible = scope === 'all' ? sql`true`
      : scope === 'team' ? sql`(d.owner_actor_id = ${caller.sub} OR d.owner_role_code = ANY(string_to_array(${roles}, ',')) OR (d.status_code = 'missed' AND d.escalated_to_role_code = ANY(string_to_array(${roles}, ','))))`
        : sql`(d.owner_actor_id = ${caller.sub} OR (d.owner_actor_id IS NULL AND d.owner_role_code = ANY(string_to_array(${roles}, ','))) OR (d.status_code = 'missed' AND d.escalated_to_role_code = ANY(string_to_array(${roles}, ','))))`;
    const conditions = [sql`d.tenant_id = ${tenantId}::uuid`, sql`d.status_code IN ('open', 'missed')`, visible];
    if (opts.attention) conditions.push(sql`(d.status_code = 'missed' OR d.warned_at IS NOT NULL)`);
    if (opts.statusCode) conditions.push(sql`d.status_code = ${opts.statusCode}`);
    if (opts.processId) conditions.push(sql`d.process_id = ${opts.processId}`);
    if (opts.deadlineTypeCode) conditions.push(sql`d.deadline_type_code = ${opts.deadlineTypeCode}`);
    if (opts.cursor) {
      const [at, id] = opts.cursor.split('|');
      if (!at || !id || Number.isNaN(Date.parse(at))) throw new ValidationError('Invalid cursor', [{ field: 'cursor', message: 'Use the nextCursor of the previous page' }]);
      conditions.push(sql`(d.due_at, d.id) > (${new Date(at).toISOString()}::timestamptz, ${id}::uuid)`);
    }
    const rows = await withTenantContext(this.db, tenantId, (tx) => tx.execute(sql`
      SELECT d.*, COALESCE((m.source_metadata ->> 'statutory')::boolean, false) AS statutory
      FROM case_deadline d
      LEFT JOIN value_set vs ON vs.set_code = ${DEADLINE_TYPE_SET}
      LEFT JOIN value_set_member m ON m.value_set_id = vs.id AND m.code = d.deadline_type_code
      WHERE ${sql.join(conditions, sql` AND `)}
      ORDER BY d.due_at, d.id
      LIMIT ${limit + 1}`)) as unknown as RawDeadline[];
    const page = rows.slice(0, limit).map(toDto);
    const last = page.at(-1);
    return { items: page, nextCursor: rows.length > limit && last ? `${last.dueAt}|${last.id}` : null };
  }

  /** The navigation count: the caller's own queue, needing attention. */
  async attentionCount(tenantId: string, caller: DeadlineCaller): Promise<{ count: number; missed: number }> {
    const roles = caller.roles.join(',');
    const [row] = await withTenantContext(this.db, tenantId, (tx) => tx.execute(sql`
      SELECT count(*)::int AS count, count(*) FILTER (WHERE d.status_code = 'missed')::int AS missed
      FROM case_deadline d
      WHERE d.tenant_id = ${tenantId}::uuid AND d.status_code IN ('open', 'missed')
        AND (d.status_code = 'missed' OR d.warned_at IS NOT NULL)
        AND (d.owner_actor_id = ${caller.sub} OR (d.owner_actor_id IS NULL AND d.owner_role_code = ANY(string_to_array(${roles}, ',')))
             OR (d.status_code = 'missed' AND d.escalated_to_role_code = ANY(string_to_array(${roles}, ','))))`)) as unknown as Array<{ count: number; missed: number }>;
    return { count: row?.count ?? 0, missed: row?.missed ?? 0 };
  }

  async #current(tx: TenantScopedDb, tenantId: string, deadlineId: string): Promise<CaseDeadline> {
    const [row] = await tx.select().from(caseDeadlines).where(and(eq(caseDeadlines.id, deadlineId as Uuid), eq(caseDeadlines.tenantId, tenantId as Uuid))).limit(1);
    if (!row) throw new NotFoundError('CaseDeadline', deadlineId);
    return row;
  }

  async #warnAt(tenantId: string, dueAt: Date, rules: DeadlineTypeRules): Promise<Date | null> {
    if (rules.warnBeforeWorkingDays <= 0) return null;
    return workingDaysBeforeFor(this.db, tenantId, dueAt, rules.warnBeforeWorkingDays, rules.statutory ? 'statutory' : 'institutional');
  }
}

function assertRole(roleCode: string): void {
  if (!ROLE_SET.has(roleCode)) throw new ValidationError(`'${roleCode}' is not a role`, [{ field: 'ownerRoleCode', message: 'Not a known role' }]);
}

interface RawDeadline {
  id: string; process_id: string; deadline_type_code: string; statutory: boolean; subject_type: string; subject_id: string;
  business_case_id: string | null; due_at: Date | string; warn_at: Date | string | null; status_code: 'open' | 'missed';
  warned_at: Date | string | null; missed_at: Date | string | null; owner_role_code: string; owner_actor_id: string | null;
  escalated_to_role_code: string | null;
}

const iso = (v: Date | string | null): string | null => (v === null ? null : new Date(v).toISOString());

function toDto(r: RawDeadline): CaseDeadlineDto {
  return {
    id: r.id, processId: r.process_id, deadlineTypeCode: r.deadline_type_code, statutory: r.statutory,
    subjectType: r.subject_type, subjectId: r.subject_id, businessCaseId: r.business_case_id,
    dueAt: iso(r.due_at)!, warnAt: iso(r.warn_at), statusCode: r.status_code, warnedAt: iso(r.warned_at), missedAt: iso(r.missed_at),
    ownerRoleCode: r.owner_role_code, ownerActorId: r.owner_actor_id, escalatedToRoleCode: r.escalated_to_role_code,
    needsAttention: r.status_code === 'missed' || r.warned_at !== null,
  };
}
