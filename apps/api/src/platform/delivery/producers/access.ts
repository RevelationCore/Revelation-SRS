import { and, eq, sql } from 'drizzle-orm';
import { enrolments, persons, tenants, type Db, withTenantContext, enrolmentCurrentSql, enrolmentCurrent } from '@revelation-srs/db';

import { canonicalHash } from '../../canonical-hash.js';
import { clockNow } from '../../clock.js';
import type { DeliveryService } from '../delivery-service.js';

type Uuid = `${string}-${string}-${string}-${string}-${string}`;

export const IAM_FLOW = 'F-SIS-IAM-01';

/** The institutional account (IAM, email, portal login): identity-level entitlements (D-19). */
export type AccountAccess = 'limited' | 'full' | 'suspended' | 'ended';
/** Study entitlements (VLE modules, library, accommodation, CMS cohorts), which follow status directly. */
export type StudyAccess = 'none' | 'full' | 'suspended' | 'revoked';

/**
 * The default entitlement matrix (Phase 3 D-19). Study access follows the
 * enrolment status from its effective date; the account outlives a withdrawal
 * or graduation until the leaver closure (plus a grace period), so the
 * student can still see results and appeal.
 */
export const ACCESS_MATRIX: Record<string, { study: StudyAccess; account: AccountAccess }> = {
  'pre-registration': { study: 'none',      account: 'limited' },
  enrolled:           { study: 'full',      account: 'full' },
  intermitting:       { study: 'suspended', account: 'full' },
  suspended:          { study: 'suspended', account: 'limited' },
  withdrawn:          { study: 'revoked',   account: 'limited' },
  graduated:          { study: 'revoked',   account: 'limited' },
};

const RANK: Record<AccountAccess, number> = { ended: 0, suspended: 1, limited: 2, full: 3 };
// SME-38 (BL-186): 90 days for both; a withdrawn student is the one most likely to appeal.
export const DEFAULT_GRACE_DAYS: Record<'withdrawn' | 'graduated', number> = { withdrawn: 90, graduated: 90 };
/** SME-38: the account stays limited until this many days after an appeal, complaint or ombudsman case closes. */
export const DEFAULT_AFTER_CASE_DAYS = 30;
/** Record-hold reasons for cases the SRS does not hold that keep a leaver's account (BL-464, BL-186). */
export const ACCOUNT_KEEPING_HOLDS = ['academic-appeal', 'complaint', 'ombudsman-case'] as const;
const APPEAL_CLOSED = ['upheld', 'not-upheld', 'withdrawn', 'dismissed', 'not-eligible'];

/** Which kind of institutional account a person needs (F-SIS-IAM-01 contract v2, D-38). */
export type AccountKind = 'student' | 'applicant' | 'external';

export interface AccountState {
  accountKind: AccountKind | null;
  /** Portal roles the person's records entitle them to (student, applicant, research-supervisor, pgr-examiner). */
  roles: string[];
  accessLevel: AccountAccess;
  enrolmentStatuses: string[];
  studentNumber: string | null;
}

const TERMINAL_APPLICATION = ['rejected', 'withdrawn'];

/**
 * Works out a person's account from everything that entitles them to one
 * (D-38): enrolments (the D-19 matrix), applications bound to them with a
 * certain identity match, current supervision assignments, and examiner
 * appointments. An applicant keeps access for access.applicantAccountEndDays
 * after their last application ends; an examiner for pgr.examinerAccess.graceDays
 * after their examination closes.
 */
export async function computeAccountState(db: Db, tenantId: string, personId: string): Promise<AccountState> {
  const { studentNumber, statuses } = await personEnrolments(db, tenantId, personId);
  const config = await accessConfig(db, tenantId);
  const now = clockNow();
  const rows = await withTenantContext(db, tenantId, async (tx) => ({
    applications: await tx.execute(sql`
      SELECT status_code, updated_at FROM student_application
      WHERE tenant_id = ${tenantId}::uuid AND person_id = ${personId}::uuid AND identity_match_code IN ('matched', 'created')`) as unknown as Array<{ status_code: string; updated_at: Date }>,
    supervision: await tx.execute(sql`
      SELECT 1 FROM staff_assignment
      WHERE tenant_id = ${tenantId}::uuid AND person_id = ${personId}::uuid AND assignment_type_code = 'supervisor'
        AND recorded_until IS NULL AND valid_from <= ${now.toISOString()}::timestamptz AND (valid_to IS NULL OR valid_to > ${now.toISOString()}::timestamptz)
      LIMIT 1`) as unknown as unknown[],
    examining: await tx.execute(sql`
      SELECT bc.status_code, bc.recorded_at AS updated_at FROM examiner_appointment ea
      JOIN pgr_examination_case ec ON ec.id = ea.examination_case_id
      LEFT JOIN business_case bc ON bc.id = ec.business_case_id AND bc.recorded_until IS NULL
      WHERE ea.tenant_id = ${tenantId}::uuid AND ea.person_id = ${personId}::uuid AND ea.recused_at IS NULL AND ea.confirmed_at IS NOT NULL`) as unknown as Array<{ status_code: string | null; updated_at: Date | null }>,
  }));
  const within = (at: Date | null, days: number) => at !== null && new Date(at).getTime() + days * 86_400_000 > now.getTime();
  const roles = new Set<string>();
  const studying = statuses.some((s) => (ACCESS_MATRIX[s]?.account ?? 'limited') !== 'ended');
  if (statuses.length > 0) roles.add('student');
  if (statuses.length === 0 && rows.applications.some((a) => !TERMINAL_APPLICATION.includes(a.status_code) || within(a.updated_at, config.applicantAccountEndDays))) roles.add('applicant');
  if (rows.supervision.length > 0) roles.add('research-supervisor');
  const examinationOpen = (code: string | null) => code !== 'closed' && code !== 'withdrawn';
  if (rows.examining.some((e) => examinationOpen(e.status_code) || within(e.updated_at, config.examinerGraceDays))) roles.add('pgr-examiner');

  const studentLevel = statuses.map((s) => ACCESS_MATRIX[s]?.account ?? 'limited').reduce((a, b) => (RANK[b] > RANK[a] ? b : a), 'ended' as AccountAccess);
  const accessLevel: AccountAccess = statuses.length > 0
    ? (roles.size > 1 && RANK[studentLevel] < RANK.full ? 'full' : studentLevel)
    : roles.size > 0 ? 'full' : 'ended';
  const accountKind: AccountKind | null = statuses.length > 0 && studying ? 'student' : roles.has('applicant') ? 'applicant' : roles.size > 0 ? 'external' : null;
  return { accountKind, roles: [...roles].sort(), accessLevel, enrolmentStatuses: statuses, studentNumber };
}

/**
 * Sends the person's account to IAM (F-SIS-IAM-01 contract v2): its kind,
 * portal roles and access level. State sync: a later item supersedes an
 * undelivered one, so IAM always receives the whole picture. The payload
 * carries a hash of the state, so IAM can tell a repeat from a change.
 */
export async function requestAccountAccess(delivery: DeliveryService, db: Db, tenantId: string, input: { personId: string; changeKey: string; effectiveFrom?: Date }): Promise<void> {
  const state = await computeAccountState(db, tenantId, input.personId);
  if (state.accountKind === null && state.enrolmentStatuses.length === 0) return;
  const effectiveFrom = (input.effectiveFrom ?? clockNow()).toISOString();
  const stateHash = canonicalHash({ accountKind: state.accountKind, roles: state.roles, accessLevel: state.accessLevel, enrolmentStatuses: state.enrolmentStatuses });
  await delivery.request(tenantId, {
    flowCode: IAM_FLOW, subjectType: 'person', subjectId: input.personId, personId: input.personId, idempotencyKey: input.changeKey,
    payload: {
      contractVersion: 2, personId: input.personId, studentNumber: state.studentNumber, accountKind: state.accountKind, roles: state.roles,
      accessLevel: state.accessLevel, effectiveFrom, enrolmentStatuses: state.enrolmentStatuses, stateHash,
    },
    summary: `Set the institutional account to ${state.accessLevel}${state.roles.length > 0 ? ` (${state.roles.join(', ')})` : ''} from ${effectiveFrom.slice(0, 10)}`,
  });
}

/**
 * An approved leaver closure ends the account after the grace period for the
 * end state, unless the person still has an enrolment in progress.
 *
 * SME-38 (BL-186): while an academic appeal, a complaint or an ombudsman
 * case is open, the account is kept at limited (portal and email) instead,
 * and ends no sooner than 30 days after the last such case closes.
 * reviewLeaverAccount re-runs this when one opens or closes.
 */
export async function requestAccountClosure(delivery: DeliveryService, db: Db, tenantId: string, input: { personId: string; enrolmentId: string; endStatus: string; decidedAt: Date; changeKey: string }): Promise<{ endsOn: string | null; keptFor?: string[] } | null> {
  const { studentNumber, statuses } = await personEnrolments(db, tenantId, input.personId);
  if (statuses.some((s) => !['withdrawn', 'graduated'].includes(s))) return null;
  const grace = await graceFor(db, tenantId);
  const cases = await casesKeepingAccount(db, tenantId, input.personId);
  if (cases.open.length > 0) {
    const effectiveFrom = clockNow().toISOString();
    await delivery.request(tenantId, {
      flowCode: IAM_FLOW, subjectType: 'person', subjectId: input.personId, personId: input.personId, idempotencyKey: `${input.changeKey}:kept:${cases.open.join(',')}`,
      payload: {
        contractVersion: 2, personId: input.personId, studentNumber, accountKind: 'student', roles: ['student'], accessLevel: 'limited',
        effectiveFrom, enrolmentStatuses: statuses, leaverClosureEnrolmentId: input.enrolmentId,
      },
      summary: `Keep the institutional account limited while ${cases.open.length === 1 ? 'a case is' : 'cases are'} open (${cases.open.join(', ')})`,
    });
    return { endsOn: null, keptFor: cases.open };
  }
  const graceDays = grace[input.endStatus === 'graduated' ? 'graduated' : 'withdrawn'];
  const byGrace = input.decidedAt.getTime() + graceDays * 86_400_000;
  const byCase = cases.lastClosedAt ? cases.lastClosedAt.getTime() + grace.afterCase * 86_400_000 : 0;
  const endsOn = new Date(Math.max(byGrace, byCase)).toISOString().slice(0, 10);
  await delivery.request(tenantId, {
    flowCode: IAM_FLOW, subjectType: 'person', subjectId: input.personId, personId: input.personId, idempotencyKey: input.changeKey,
    payload: {
      contractVersion: 2, personId: input.personId, studentNumber, accountKind: 'student', roles: [], accessLevel: 'ended',
      effectiveFrom: `${endsOn}T00:00:00.000Z`, enrolmentStatuses: statuses, leaverClosureEnrolmentId: input.enrolmentId,
    },
    summary: byCase > byGrace
      ? `End the institutional account on ${endsOn} (${grace.afterCase} days after the last appeal, complaint or ombudsman case closed)`
      : `End the institutional account on ${endsOn} (leaver closure plus ${graceDays} days)`,
  });
  return { endsOn };
}

/**
 * The cases that keep a leaver's account (SME-38): an academic appeal against
 * a ratified result, and an appeal, complaint or ombudsman case recorded as a
 * hold on the person or an enrolment. Which are open, and when the last of
 * the closed ones closed.
 */
export async function casesKeepingAccount(db: Db, tenantId: string, personId: string): Promise<{ open: string[]; lastClosedAt: Date | null }> {
  const rows = await withTenantContext(db, tenantId, (tx) => tx.execute(sql`
    SELECT 'appeal:' || pc.id::text AS ref, pc.status_code NOT IN (${sql.join(APPEAL_CLOSED.map((c) => sql`${c}`), sql`, `)}) AS open,
           pc.valid_from AS changed_at
    FROM post_ratification_case pc
    JOIN enrolment e ON e.id = pc.enrolment_id AND e.tenant_id = pc.tenant_id AND ${enrolmentCurrentSql('e')}
    WHERE pc.tenant_id = ${tenantId}::uuid AND e.person_id = ${personId}::uuid AND pc.recorded_until IS NULL AND pc.case_type_code = 'appeal'
    UNION ALL
    SELECT h.hold_reason_code || ':' || h.id::text, h.lifted_at IS NULL, h.lifted_at
    FROM record_hold h
    JOIN retention_assignment ra ON ra.id = h.retention_assignment_id AND ra.tenant_id = h.tenant_id
    WHERE h.tenant_id = ${tenantId}::uuid
      AND h.hold_reason_code IN (${sql.join(ACCOUNT_KEEPING_HOLDS.map((c) => sql`${c}`), sql`, `)})
      AND (ra.entity_id = ${personId}::uuid
           OR ra.entity_id IN (SELECT e2.id FROM enrolment e2 WHERE e2.person_id = ${personId}::uuid AND e2.tenant_id = ${tenantId}::uuid))
  `)) as unknown as Array<{ ref: string; open: boolean | string; changed_at: Date | string | null }>;
  const isOpen = (v: boolean | string) => v === true || v === 't';
  const closed = rows.filter((r) => !isOpen(r.open) && r.changed_at).map((r) => new Date(r.changed_at!).getTime());
  return {
    open: rows.filter((r) => isOpen(r.open)).map((r) => r.ref).sort(),
    lastClosedAt: closed.length > 0 ? new Date(Math.max(...closed)) : null,
  };
}

/**
 * Re-decides a leaver's account after an appeal, complaint or ombudsman case
 * opens or closes (SME-38, BL-186): kept limited while one is open, else
 * ended no sooner than its grace periods. Nothing for someone with no
 * approved leaver closure: their account follows their status as usual.
 */
export async function reviewLeaverAccount(delivery: DeliveryService, db: Db, tenantId: string, personId: string, changeKey: string): Promise<{ endsOn: string | null; keptFor?: string[] } | null> {
  const [closure] = await withTenantContext(db, tenantId, (tx) => tx.execute(sql`
    SELECT sc.enrolment_id::text, sc.decided_at, e.status_code
    FROM student_status_case sc
    JOIN enrolment e ON e.id = sc.enrolment_id AND e.tenant_id = sc.tenant_id AND ${enrolmentCurrentSql('e')}
    WHERE sc.tenant_id = ${tenantId}::uuid AND sc.person_id = ${personId}::uuid
      AND sc.case_type_code = 'leaver-closure' AND sc.status_code = 'approved' AND sc.decided_at IS NOT NULL
    ORDER BY sc.decided_at DESC LIMIT 1`)) as unknown as Array<{ enrolment_id: string; decided_at: Date | string; status_code: string }>;
  if (!closure) return null;
  return requestAccountClosure(delivery, db, tenantId, {
    personId, enrolmentId: closure.enrolment_id, endStatus: closure.status_code, decidedAt: new Date(closure.decided_at), changeKey,
  });
}

async function personEnrolments(db: Db, tenantId: string, personId: string): Promise<{ studentNumber: string | null; statuses: string[] }> {
  return withTenantContext(db, tenantId, async (tx) => {
    const rows = await tx.select({ statusCode: enrolments.statusCode }).from(enrolments)
      .where(and(eq(enrolments.tenantId, tenantId as Uuid), eq(enrolments.personId, personId as Uuid), enrolmentCurrent()));
    const [person] = await tx.select({ studentNumber: persons.studentNumber }).from(persons).where(eq(persons.id, personId as Uuid)).limit(1);
    return { studentNumber: person?.studentNumber ?? null, statuses: rows.map((r) => r.statusCode) };
  });
}

async function graceFor(db: Db, tenantId: string): Promise<{ withdrawn: number; graduated: number; afterCase: number }> {
  const [row] = await db.select({ configuration: tenants.configuration }).from(tenants).where(eq(tenants.id, tenantId as Uuid)).limit(1);
  const access = (row?.configuration?.['access'] ?? {}) as Record<string, unknown>;
  const g = access['graceDays'] as Record<string, unknown> | undefined;
  const pick = (k: 'withdrawn' | 'graduated') => (typeof g?.[k] === 'number' && (g[k]) >= 0 ? g[k] : DEFAULT_GRACE_DAYS[k]);
  const after = access['afterCaseClosedDays'];
  return { withdrawn: pick('withdrawn'), graduated: pick('graduated'), afterCase: typeof after === 'number' && after >= 0 ? after : DEFAULT_AFTER_CASE_DAYS };
}

async function accessConfig(db: Db, tenantId: string): Promise<{ applicantAccountEndDays: number; examinerGraceDays: number }> {
  const [row] = await db.select({ configuration: tenants.configuration }).from(tenants).where(eq(tenants.id, tenantId as Uuid)).limit(1);
  const cfg = row?.configuration ?? {};
  const access = (cfg['access'] ?? {}) as Record<string, unknown>;
  const examiner = (((cfg['pgr'] ?? {}) as Record<string, unknown>)['examinerAccess'] ?? {}) as Record<string, unknown>;
  const n = (v: unknown, d: number) => (typeof v === 'number' && v >= 0 ? v : d);
  return { applicantAccountEndDays: n(access['applicantAccountEndDays'], 90), examinerGraceDays: n(examiner['graceDays'], 30) };
}
