/**
 * ADR-040 Guard 4 (BL-603), the automated-outcome gate. A valid module
 * selection is confirmed automatically (BP-03-004 A4), unless a restriction
 * stops automated outcomes for the student: no-automated-decision refers it
 * to a registry administrator, whose approval confirms it; processing-paused
 * holds it, and releasing rules:selection (or lifting) turns it into a
 * review, never an automatic confirmation.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { selectionFixtures } from './helpers/selection-fixtures.js';
import { startTestApp, type TestApp } from './helpers/test-app.js';

let ctx: TestApp;
let f: ReturnType<typeof selectionFixtures>;
let dpoJwt: string;
let registryJwt: string;
let tutorJwt: string;

beforeAll(async () => {
  ctx = await startTestApp();
  f = selectionFixtures(ctx, { staff: await ctx.makeJwt(), admin: await ctx.makeJwt({ roles: ['tenant-administrator'] }) });
  dpoJwt = await ctx.makeJwt({ sub: 'gate-dpo', roles: ['dpo'] });
  registryJwt = await ctx.makeJwt({ sub: 'gate-registry', roles: ['registry-administrator'] });
  tutorJwt = await ctx.makeJwt({ sub: 'gate-tutor', roles: ['module-tutor'] });
}, 120_000);
afterAll(async () => { await ctx?.teardown(); });

/** A student with a valid one-module proposal, ready to submit. */
async function readyProposal(): Promise<{ personId: string; proposalId: string }> {
  const periodId = await f.period();
  const programmeId = await f.programme();
  const ruleSetId = await f.ruleSet(programmeId);
  const group = await f.group(ruleSetId, { groupTypeCode: 'optional-pool', title: 'Options' });
  const m = await f.module(20);
  await f.member(group, m.moduleId);
  const offering = await f.offering(m.moduleId, periodId);
  const { personId, enrolmentId } = await f.student(programmeId);
  const proposalId = await f.proposal(enrolmentId, periodId);
  await f.item(proposalId, m.moduleId, offering);
  return { personId, proposalId };
}

const restrict = async (personId: string, restrictionTypeCode: string) =>
  (await f.inject('POST', '/api/v1/rights-restrictions', { personId, restrictionTypeCode }, dpoJwt)).json<{ restrictionId: string }>().restrictionId;
const outcomes = async (personId: string, token = registryJwt) =>
  (await f.inject('GET', `/api/v1/automated-outcomes?personId=${personId}`, undefined, token)).json<Array<{ outcomeId: string; statusCode: string; siteCode: string; decisionRoleCode: string; workflowInstanceId: string | null }>>();

describe('the automated-outcome gate (ADR-040 4, BL-603)', () => {
  it('with no restriction, a valid selection is confirmed automatically', async () => {
    const { proposalId } = await readyProposal();
    expect((await f.submit(proposalId)).json<{ statusCode: string }>().statusCode).toBe('confirmed');
  });

  it('no-automated-decision refers the confirmation to a registry administrator, whose approval confirms it', async () => {
    const { personId, proposalId } = await readyProposal();
    await restrict(personId, 'no-automated-decision');
    const submitted = (await f.submit(proposalId)).json<{ statusCode: string; decisionAuthorityCode: string | null }>();
    expect(submitted).toMatchObject({ statusCode: 'validated', decisionAuthorityCode: null });
    const [outcome] = await outcomes(personId);
    expect(outcome).toMatchObject({ siteCode: 'selection.auto-confirmation', statusCode: 'in-review', decisionRoleCode: 'registry-administrator' });
    expect(outcome!.workflowInstanceId).not.toBeNull();

    // Only the site's decision role decides it.
    expect((await f.inject('POST', `/api/v1/automated-outcomes/${outcome!.outcomeId}/decision`, { decisionCode: 'approved' }, tutorJwt)).statusCode).toBe(403);
    const decided = await f.inject('POST', `/api/v1/automated-outcomes/${outcome!.outcomeId}/decision`, { decisionCode: 'approved' }, registryJwt);
    expect(decided.statusCode, decided.body).toBe(200);
    expect(decided.json<{ statusCode: string; decidedBy: string }>()).toMatchObject({ statusCode: 'applied', decidedBy: 'gate-registry' });
    expect((await f.getProposal(proposalId)).statusCode).toBe('confirmed');
  });

  it('processing-paused holds it with no review; released for rules:selection it becomes a review, and a rejection confirms nothing', async () => {
    const { personId, proposalId } = await readyProposal();
    const restrictionId = await restrict(personId, 'processing-paused');
    expect((await f.submit(proposalId)).json<{ statusCode: string }>().statusCode).toBe('validated');
    expect(await outcomes(personId)).toEqual([expect.objectContaining({ statusCode: 'held', workflowInstanceId: null })]);

    expect((await f.inject('POST', `/api/v1/rights-restrictions/${restrictionId}/releases`, { flowCode: 'rules:selection', groundCode: 'consent' }, dpoJwt)).statusCode).toBe(201);
    const [review] = await outcomes(personId);
    expect(review).toMatchObject({ statusCode: 'in-review' });
    expect((await f.getProposal(proposalId)).statusCode).toBe('validated');

    const rejected = await f.inject('POST', `/api/v1/automated-outcomes/${review!.outcomeId}/decision`, { decisionCode: 'rejected' }, registryJwt);
    expect(rejected.json<{ statusCode: string }>().statusCode).toBe('rejected');
    expect((await f.getProposal(proposalId)).statusCode).toBe('validated');
  });
});
