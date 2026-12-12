import { integrationRegistrations, withTenantContext, type Db } from '@revelation-srs/db';
import { WELLBEING_ADJUSTMENT_CONTRACT_ID } from '@revelation-srs/domain';
import { and, desc, eq, sql } from 'drizzle-orm';

import { MANUAL_PROPOSALS_FLAG } from '../adjustments/adjustment-proposal-service.js';
import type { FeatureFlagService } from '../platform-controls/feature-flag-service.js';
import { flagEnabled } from '../platform-controls/flag-evaluation.js';

/**
 * How strong the evidence for the wellbeing route is (BL-399):
 * - none: no enabled registration of the hand-off contract;
 * - declared: an administrator enabled one, but nothing has come through it;
 * - exercised: a wellbeing-service call has recorded an adjustment for this tenant.
 */
export type WellbeingRouteEvidence = 'none' | 'declared' | 'exercised';

export interface AdjustmentRouteCheck {
  checkId: 'adjustments.recording-route';
  status: 'pass' | 'fail';
  manualProposalsEnabled: boolean;
  wellbeing: { evidence: WellbeingRouteEvidence; registrationId: string | null; lastSuccessfulExchangeAt: string | null };
  detail: string;
}

export interface TenantReadiness {
  tenantId: string;
  ready: boolean;
  checks: AdjustmentRouteCheck[];
}

/**
 * Go-live readiness, worked out per tenant. A failing check is data for the
 * person preparing go-live, not an error. SME-7: without the wellbeing
 * hand-off or manual proposals, an approved adjustment cannot be recorded
 * (Equality Act), so the tenant is not ready.
 */
export class TenantReadinessService {
  constructor(
    private readonly db: Db,
    private readonly featureFlags: Pick<FeatureFlagService, 'getFlagByKey' | 'evaluatePreview'> | undefined,
  ) {}

  async getReadiness(tenantId: string): Promise<TenantReadiness> {
    const checks = [await this.#adjustmentRoute(tenantId)];
    return { tenantId, ready: checks.every((c) => c.status === 'pass'), checks };
  }

  async #adjustmentRoute(tenantId: string): Promise<AdjustmentRouteCheck> {
    // Any evaluation failure counts as off (flagEnabled falls back to the flag's default, off).
    const manualProposalsEnabled = await flagEnabled(this.featureFlags, tenantId, MANUAL_PROPOSALS_FLAG);
    const [registration] = await withTenantContext(this.db, tenantId, (tx) => tx
      .select({ id: integrationRegistrations.id, lastSuccessfulExchangeAt: integrationRegistrations.lastSuccessfulExchangeAt })
      .from(integrationRegistrations)
      .where(and(
        eq(integrationRegistrations.tenantId, tenantId),
        eq(integrationRegistrations.integrationCode, WELLBEING_ADJUSTMENT_CONTRACT_ID),
        eq(integrationRegistrations.enabled, true),
      ))
      .orderBy(sql`${integrationRegistrations.lastSuccessfulExchangeAt} DESC NULLS LAST`, desc(integrationRegistrations.registeredAt))
      .limit(1));
    const evidence: WellbeingRouteEvidence = !registration ? 'none' : registration.lastSuccessfulExchangeAt ? 'exercised' : 'declared';
    const pass = manualProposalsEnabled || evidence !== 'none';
    const detail = !pass
      ? `No route to record an approved adjustment: connect the wellbeing module (register and enable ${WELLBEING_ADJUSTMENT_CONTRACT_ID}) or turn on ${MANUAL_PROPOSALS_FLAG}.`
      : evidence === 'exercised' ? 'The wellbeing module has recorded adjustments for this institution.'
        : evidence === 'declared' ? `The wellbeing hand-off is registered but not yet exercised: no adjustment has come through it.${manualProposalsEnabled ? ' Manual proposals are also on.' : ''}`
          : 'Manual adjustment proposals are on.';
    return {
      checkId: 'adjustments.recording-route',
      status: pass ? 'pass' : 'fail',
      manualProposalsEnabled,
      wellbeing: {
        evidence,
        registrationId: registration?.id ?? null,
        lastSuccessfulExchangeAt: registration?.lastSuccessfulExchangeAt?.toISOString() ?? null,
      },
      detail,
    };
  }
}
