import { sql } from 'drizzle-orm';
import { enrolmentCurrentSql, type Db, withTenantContext } from '@revelation-srs/db';

import { readTenantSettings } from '../settings/tenant-settings.js';

/**
 * BL-208 (Phase 3 D-19, SME-74): a student who has accepted a place but not
 * yet registered has a limited account. Acting through the `student` role
 * they may use the routes below and nothing else of the API until they
 * register. The list is an allow list, so a route added later is refused to
 * them until someone classifies it here. Staff are not affected, and the
 * applicant portal (role `applicant`) keeps its own D-38 rules.
 *
 * Each entry is a route as Fastify registers it (request.routeOptions.url).
 */
type Entry = { url: string; methods: ReadonlyArray<string>; moduleChoice?: true };

const V = '/api/v1';
const r = (url: string, ...methods: string[]): Entry => ({ url: `${V}${url}`, methods });
const choice = (url: string, ...methods: string[]): Entry => ({ url: `${V}${url}`, methods, moduleChoice: true });

export const PRE_REGISTRATION_ROUTES: ReadonlyArray<Entry> = [
  // Their details, checked at registration.
  r('/students/:personId', 'GET'),
  r('/students/:personId/identity', 'PATCH'),
  r('/students/:personId/identity-change-requests', 'GET', 'POST'),
  r('/students/:personId/addresses', 'GET', 'POST'),
  r('/students/:personId/addresses/:addressId', 'GET', 'DELETE'),
  // Their own enrolments, read only (no fee liability exists before registration, D-10).
  r('/students/:personId/enrolments', 'GET'),
  r('/students/:personId/enrolments/:enrolmentId', 'GET'),
  r('/students/:personId/enrolments/:enrolmentId/history', 'GET'),
  r('/students/:personId/enrolments/:enrolmentId/transitions', 'GET'),
  r('/students/:personId/enrolments/:enrolmentId/fee-liabilities', 'GET'),
  // Registration and right to study.
  r('/students/:personId/registrations', 'GET'),
  r('/registration-confirmations/:confirmationId/confirmation', 'POST'),
  r('/students/:personId/right-to-study/share-code', 'POST'),
  // Notifications carry decision notices and registration reminders.
  r('/notifications', 'GET'),
  r('/notifications/stream', 'GET'),
  r('/notifications/:id/read', 'PATCH'),
  // Reference reads.
  r('/fields/:entity/:field/value-set', 'GET'),
  r('/programmes', 'GET'),
  r('/programmes/:programmeId', 'GET'),
  r('/academic-periods', 'GET'),
  r('/module-offerings', 'GET'),
  // Disability and adjustments: the Equality Act duty is anticipatory.
  r('/students/:personId/disability-declarations', 'GET', 'POST'),
  r('/students/:personId/disability-declarations/:declarationId', 'PATCH'),
  r('/students/:personId/disability-declarations/:declarationId/withdrawal', 'POST'),
  r('/students/:personId/adjustments', 'GET'),
  // Telling us they are not coming: withdrawal is the only type that starts from pre-registration.
  r('/enrolments/:enrolmentId/status-cases', 'GET', 'POST'),
  r('/enrolments/:enrolmentId/status-case-options', 'GET'),
  r('/enrolments/:enrolmentId/pending-changes', 'GET'),
  r('/status-cases/:statusCaseId/withdrawal', 'POST'),
  // Module choice, while access.preRegistration.moduleSelection is `allowed`; windows still apply.
  choice('/module-selection-proposals', 'GET', 'POST'),
  choice('/module-selection-proposals/:proposalId', 'GET'),
  choice('/module-selection-proposals/:proposalId/allocation', 'GET'),
  choice('/module-selection-proposals/:proposalId/items', 'POST'),
  choice('/module-selection-proposals/:proposalId/items/:proposalItemId', 'DELETE'),
  choice('/module-selection-proposals/:proposalId/submission', 'POST'),
  choice('/module-selection-proposals/:proposalId/validation', 'GET'),
  choice('/module-registrations', 'GET', 'POST'),
  choice('/module-registrations/requests', 'POST'),
  choice('/module-registrations/timetable', 'GET'),
  choice('/students/:personId/module-registration-requests', 'GET'),
];

export const PRE_REGISTRATION_REFUSAL =
  'This is available once you have registered for this year. Until then you can complete your registration, check your details, '
  + 'tell us about a disability or ask for adjustments, and tell us if you are not coming. If you need help, contact the registry.';

/** The guard applies to a caller acting only through the student role (an applicant role alongside it changes nothing). */
export function isSelfServiceCaller(roles: readonly string[]): boolean {
  return roles.includes('student') && roles.every((role) => role === 'student' || role === 'applicant');
}

/** The allow-list entry for this request, if any. */
export function preRegistrationEntry(method: string, routeUrl: string): Entry | undefined {
  const m = method === 'HEAD' ? 'GET' : method;
  return PRE_REGISTRATION_ROUTES.find((e) => e.url === routeUrl && e.methods.includes(m));
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Should this request be refused? An enrolment-scoped route follows that
 * enrolment's own status, so a continuing student starting a second
 * programme keeps everything on the first; any other route is refused only
 * when every current enrolment of the person is pre-registration.
 */
export async function refusedBeforeRegistration(
  db: Db, tenantId: string, personId: string, method: string, routeUrl: string, params: Record<string, unknown>,
): Promise<boolean> {
  const entry = preRegistrationEntry(method, routeUrl);
  if (entry && !entry.moduleChoice) return false;
  // A person id that is not a UUID has no enrolments; the route's own checks answer.
  if (!UUID.test(personId)) return false;
  const enrolmentId = typeof params.enrolmentId === 'string' && UUID.test(params.enrolmentId) ? params.enrolmentId : null;
  const statuses = await withTenantContext(db, tenantId, (tx) => tx.execute(sql`
    SELECT DISTINCT e.status_code FROM enrolment e
    WHERE e.tenant_id = ${tenantId}::uuid AND e.person_id = ${personId}::uuid AND ${enrolmentCurrentSql('e')}
      ${enrolmentId ? sql`AND e.id = ${enrolmentId}::uuid` : sql``}`)) as unknown as Array<{ status_code: string }>;
  const preRegistration = statuses.length > 0 && statuses.every((s) => s.status_code === 'pre-registration');
  if (!preRegistration) return false;
  if (!entry) return true;
  return (await readTenantSettings(db, tenantId)).value<string>('access.preRegistration.moduleSelection') !== 'allowed';
}
