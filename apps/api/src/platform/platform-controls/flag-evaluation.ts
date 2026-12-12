import { EVALUATED_FLAGS, type EvaluatedFlagKey } from '@revelation-srs/domain';

import type { FeatureFlagService } from './feature-flag-service.js';

/**
 * BL-634: whether a boolean flag is on for a tenant. The key must be one of
 * EVALUATED_FLAGS, and when the flag cannot be evaluated (no flag service,
 * the flag missing, or an error) the listed fallback applies.
 */
export async function flagEnabled(featureFlags: Pick<FeatureFlagService, 'getFlagByKey' | 'evaluatePreview'> | undefined, tenantId: string, key: EvaluatedFlagKey): Promise<boolean> {
  const fallback = EVALUATED_FLAGS[key].fallback;
  if (!featureFlags) return fallback;
  try {
    const flag = await featureFlags.getFlagByKey(key);
    const result = await featureFlags.evaluatePreview(flag.featureFlagId, { tenantId });
    return result.value === true || result.variantKey === 'on';
  } catch {
    return fallback;
  }
}
