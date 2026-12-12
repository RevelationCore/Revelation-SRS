import { enrolmentCurrent, enrolments, identityVerificationChecks, tenants, type Db, withTenantContext } from '@revelation-srs/db';
import { and, eq, isNull } from 'drizzle-orm';

import type { RegistrationBlocker, RegistrationBlockerProvider } from '../registration-periods/service.js';
import { readTenantSettings } from '../settings/tenant-settings.js';

import type { RightToStudyService } from './right-to-study-service.js';

type Uuid = `${string}-${string}-${string}-${string}-${string}`;
type Scope = 'all-new-entrants' | 'sponsored-only' | 'none';

/** The right-to-study method that is itself a passport identity check (SME-27). */
const PASSPORT_METHOD = 'identity-passport';

/**
 * BL-206 (SME-27, BP-02-002 BR-1): initial registration needs a verified
 * identity. A verified identity check that is not fraud-flagged satisfies it,
 * as does a right-to-study check found eligible from the passport. Any
 * fraud-flagged check blocks until it is resolved. Annual periods are not
 * affected.
 */
export class IdentityVerificationBlockers implements RegistrationBlockerProvider {
  constructor(private readonly db: Db, private readonly rightToStudy: RightToStudyService) {}

  async blockersFor(tenantId: string, enrolmentId: string, _academicYear: string, periodTypeCode: 'annual' | 'initial' = 'annual'): Promise<RegistrationBlocker[]> {
    if (periodTypeCode !== 'initial') return [];
    const [enrolment] = await withTenantContext(this.db, tenantId, (tx) => tx.select({ personId: enrolments.personId }).from(enrolments)
      .where(and(eq(enrolments.id, enrolmentId as Uuid), enrolmentCurrent())).limit(1));
    if (!enrolment) return [];
    const scope = await this.#scope(tenantId);
    if (scope === 'none') return [];
    if (scope === 'sponsored-only' && !(await this.rightToStudy.isSponsored(tenantId, enrolment.personId))) return [];

    const checks = await withTenantContext(this.db, tenantId, (tx) => tx.select({ statusCode: identityVerificationChecks.statusCode, fraudFlag: identityVerificationChecks.fraudFlag })
      .from(identityVerificationChecks).where(and(
        eq(identityVerificationChecks.tenantId, tenantId as Uuid), eq(identityVerificationChecks.personId, enrolment.personId),
        isNull(identityVerificationChecks.recordedUntil),
      )));
    if (checks.some((c) => c.fraudFlag || c.statusCode === 'fraud-flagged')) {
      return [{ code: 'identity-verification', message: 'Your identity check needs to be resolved with the registry before you can register.' }];
    }
    if (checks.some((c) => c.statusCode === 'verified')) return [];
    const rts = await this.rightToStudy.current(tenantId, enrolment.personId);
    if (rts?.outcomeCode === 'eligible' && rts.methodCode === PASSPORT_METHOD) return [];
    return [{ code: 'identity-verification', message: 'Your identity has not been verified yet. Please complete the identity check or bring your passport to the registry.' }];
  }

  /**
   * 'none' holds only on a demonstration site, and 'sponsored-only' only with
   * a recorded reason; otherwise the scope reads as every new entrant (SME-27).
   */
  async #scope(tenantId: string): Promise<Scope> {
    const settings = await readTenantSettings(this.db, tenantId);
    const configured = settings.value<Scope>('registration.identityVerification.scope');
    if (configured === 'sponsored-only') {
      const reason = settings.value<string | null>('registration.identityVerification.sponsoredOnlyReason');
      return typeof reason === 'string' && reason.trim() !== '' ? 'sponsored-only' : 'all-new-entrants';
    }
    if (configured !== 'none') return configured;
    const [row] = await this.db.select({ demoMode: tenants.demoMode }).from(tenants).where(eq(tenants.id, tenantId as Uuid)).limit(1);
    return row?.demoMode === true ? 'none' : 'all-new-entrants';
  }
}
