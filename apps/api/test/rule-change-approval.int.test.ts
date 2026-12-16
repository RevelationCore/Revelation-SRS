/**
 * SME-16 (BL-467): an academic rule change waits for a second person. A rule
 * entered or changed is a proposal until a rules approver who did not write
 * it approves it; calculations read only approved rules.
 */
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { TenantAdminService } from '../src/platform/tenant-admin/service.js';

import { startTestApp, type TestApp } from './helpers/test-app.js';

let ctx: TestApp;
let admin: string;
let approverA: string;
let approverB: string;
let registry: string;

beforeAll(async () => {
  ctx = await startTestApp();
  admin = await ctx.makeJwt({ sub: 'rule-author', roles: ['tenant-administrator'] });
  approverA = await ctx.makeJwt({ sub: 'rule-approver-a', roles: ['rules-approver'] });
  approverB = await ctx.makeJwt({ sub: 'rule-author', roles: ['rules-approver'] }); // the author, given the role too
  registry = await ctx.makeJwt({ sub: 'rule-registry', roles: ['registry-administrator'] });
  // This suite runs as an institution would: a second person approves (the test default writes at once).
  await ctx.db.execute(sql`UPDATE tenant SET configuration = jsonb_set(configuration, '{rules,changeApproval}', '"second-person"') WHERE id = ${ctx.tenantId}::uuid`);
}, 120_000);

afterAll(async () => { await ctx?.teardown(); });

const call = (method: 'GET' | 'POST' | 'PATCH', url: string, jwt: string, payload?: Record<string, unknown>) =>
  ctx.app.inject({ method, url: `/api/v1${url}`, headers: { authorization: `Bearer ${jwt}` }, ...(payload ? { payload } : {}) });

describe('second-person approval of academic rule changes (SME-16, BL-467)', () => {
  it('a new rule is proposed, unused until another rules approver approves it; the author cannot', async () => {
    const programmeId = (await call('POST', '/programmes', registry, { code: 'RCA1', title: 'Rule approval', fheqLevel: 6, creditTotal: 360 })).json<{ programmeId: string }>().programmeId;
    const rule = { programmeId, ruleTypeCode: 'pass-mark', ruleKey: 'undergraduate-default', ruleValue: { mark: 45 }, validFrom: '2020-01-01T00:00:00.000Z' };
    const proposed = await call('POST', '/academic-rules', admin, rule);
    expect(proposed.statusCode, proposed.body).toBe(202);
    const proposal = proposed.json<{ proposalId: string; statusCode: string; proposedBy: string }>();
    expect(proposal).toMatchObject({ statusCode: 'proposed', proposedBy: 'rule-author' });
    // Not in force: no rule is listed for the programme yet.
    expect((await call('GET', `/academic-rules?programmeId=${programmeId}`, registry)).json()).toEqual([]);
    expect((await call('GET', '/academic-rule-proposals?statusCode=proposed', registry)).json()).toEqual(
      expect.arrayContaining([expect.objectContaining({ proposalId: proposal.proposalId })]));

    // Who may decide: rule:approve, and never the author.
    expect((await call('POST', `/academic-rule-proposals/${proposal.proposalId}/decision`, admin, { decisionCode: 'approved' })).statusCode).toBe(403);
    expect((await call('POST', `/academic-rule-proposals/${proposal.proposalId}/decision`, approverB, { decisionCode: 'approved' })).statusCode).toBe(403);

    const approved = await call('POST', `/academic-rule-proposals/${proposal.proposalId}/decision`, approverA, { decisionCode: 'approved' });
    expect(approved.statusCode, approved.body).toBe(200);
    const appliedRuleId = approved.json<{ appliedRuleId: string }>().appliedRuleId;
    expect(approved.json()).toMatchObject({ statusCode: 'approved', decidedBy: 'rule-approver-a' });
    expect((await call('GET', `/academic-rules?programmeId=${programmeId}`, registry)).json()).toEqual([
      expect.objectContaining({ academicRuleId: appliedRuleId, ruleValue: { mark: 45 } }),
    ]);
    // Decided once.
    expect((await call('POST', `/academic-rule-proposals/${proposal.proposalId}/decision`, approverA, { decisionCode: 'rejected', note: 'x' })).statusCode).toBe(409);

    // A change to it is proposed too, and a rejection needs a note and leaves the rule as it was.
    const change = await call('PATCH', `/academic-rules/${appliedRuleId}`, admin, { ruleValue: { mark: 35 } });
    expect(change.statusCode, change.body).toBe(202);
    const changeId = change.json<{ proposalId: string }>().proposalId;
    expect((await call('POST', `/academic-rule-proposals/${changeId}/decision`, approverA, { decisionCode: 'rejected' })).statusCode).toBe(422);
    expect((await call('POST', `/academic-rule-proposals/${changeId}/decision`, approverA, { decisionCode: 'rejected', note: 'Below the regulations' })).json())
      .toMatchObject({ statusCode: 'rejected', decisionNote: 'Below the regulations', appliedRuleId: null });
    expect((await call('GET', `/academic-rules/${appliedRuleId}`, registry)).json()).toMatchObject({ ruleValue: { mark: 45 } });
  });

  it('refuses at proposal a change that could never be applied', async () => {
    expect((await call('POST', '/academic-rules', admin, { ruleTypeCode: 'reassessment-attempt-limit', ruleKey: 'default', ruleValue: { attempts: 0 } })).statusCode).toBe(422);
    expect((await call('PATCH', '/academic-rules/00000000-0000-4000-8000-000000000999', admin, { ruleValue: { mark: 40 } })).statusCode).toBe(404);
  });

  it('the database refuses an author deciding their own proposal', async () => {
    const proposed = (await call('POST', '/academic-rules', admin, { ruleTypeCode: 'repeat-stage-limit', ruleKey: 'default', ruleValue: { repeats: 1 } })).json<{ proposalId: string }>();
    await expect(ctx.db.execute(sql`UPDATE academic_rule_proposal SET status_code = 'approved', decided_by = 'rule-author' WHERE id = ${proposed.proposalId}::uuid`)).rejects.toThrow();
  });

  it('writes at once only where approval is off and the site is a demonstration, development or test one', async () => {
    const production = new TenantAdminService(ctx.db, undefined, { nodeEnv: 'production' });
    const test = new TenantAdminService(ctx.db, undefined, { nodeEnv: 'test' });
    expect(await production.ruleChangeNeedsApproval(ctx.tenantId)).toBe(true);
    await ctx.db.execute(sql`UPDATE tenant SET configuration = jsonb_set(configuration, '{rules,changeApproval}', '"none"') WHERE id = ${ctx.tenantId}::uuid`);
    try {
      expect(await production.ruleChangeNeedsApproval(ctx.tenantId)).toBe(true); // ignored outside demo, development and test
      expect(await test.ruleChangeNeedsApproval(ctx.tenantId)).toBe(false);
      expect((await call('POST', '/academic-rules', admin, { ruleTypeCode: 'repeat-stage-limit', ruleKey: 'default', ruleValue: { repeats: 2 } })).statusCode).toBe(201);
    } finally {
      await ctx.db.execute(sql`UPDATE tenant SET configuration = jsonb_set(configuration, '{rules,changeApproval}', '"second-person"') WHERE id = ${ctx.tenantId}::uuid`);
    }
  });
});
