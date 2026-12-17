import { expect } from 'vitest';

import type { TestAttendanceApp } from './test-db.js';

/** The role that approves engagement policies by default (SME-70, BL-468). */
export const POLICY_APPROVER_ROLE = 'regulatory-officer';
/** A policy approver who is not the author (tests create policies as another sub). */
export const POLICY_APPROVER_SUB = 'test-policy-approver-001';

/**
 * Approve a draft policy version as a second person (BL-468) and return the
 * approved version's policyVersionId, which replaces the draft's.
 */
export async function approvePolicy(ctx: TestAttendanceApp, draftVersionId: string): Promise<string> {
  const res = await ctx.app.inject({
    method: 'POST', url: `/api/v1/engagement/policies/${draftVersionId}/approve`,
    headers: { authorization: `Bearer ${ctx.makeJwt({ sub: POLICY_APPROVER_SUB, roles: [POLICY_APPROVER_ROLE] })}` },
  });
  expect(res.statusCode, res.body).toBe(200);
  return res.json<{ policyVersionId: string }>().policyVersionId;
}
