import type { TestApp } from './test-app.js';

/**
 * BL-230: a leaver closure opens with generated items (fee clearance, final
 * documents, downstream hand-offs and so on) and cannot be approved while any
 * is open. Tests about what follows a closure waive them first.
 */
export async function waiveClosureItems(ctx: TestApp, statusCaseId: string, jwt: string): Promise<void> {
  const found = await ctx.app.inject({ method: 'GET', url: `/api/v1/status-cases/${statusCaseId}`, headers: { authorization: `Bearer ${jwt}` } });
  if (found.statusCode !== 200) throw new Error(`Closure ${statusCaseId} not readable: ${found.body}`);
  for (const c of found.json<{ conditions: Array<{ conditionId: string; statusCode: string }> }>().conditions) {
    if (c.statusCode !== 'open') continue;
    const res = await ctx.app.inject({
      method: 'POST', url: `/api/v1/status-case-conditions/${c.conditionId}/resolution`,
      headers: { authorization: `Bearer ${jwt}` }, payload: { statusCode: 'waived', note: 'Not under test' },
    });
    if (res.statusCode !== 200) throw new Error(`Closure item not waived: ${res.body}`);
  }
}
