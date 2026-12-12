import { randomUUID } from 'node:crypto';

import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, expect, it } from 'vitest';

import { startTestApp, type TestApp } from './helpers/test-app.js';

let ctx: TestApp;
beforeAll(async () => { ctx = await startTestApp(); }, 120_000);
afterAll(async () => { await ctx?.teardown(); });

it('pages backwards, excludes the cursor and keeps newest-first ordering', async () => {
  const entityId = randomUUID();
  for (const day of ['01', '02', '03']) {
    await ctx.db.execute(sql`
      INSERT INTO audit_record (tenant_id, entity_type, entity_id, action_type, actor_type, actor_id, occurred_at)
      VALUES (${ctx.tenantId}::uuid, 'person', ${entityId}::uuid, 'update', 'user', 'pagination-test', ${`2026-01-${day}T12:00:00Z`}::timestamptz)`);
  }
  const first = await ctx.app.audit.listByEntity(ctx.tenantId, 'person', entityId, { limit: 1 });
  expect(first.map(r => r.occurredAt)).toEqual(['2026-01-03T12:00:00.000Z']);
  const next = await ctx.app.audit.listByEntity(ctx.tenantId, 'person', entityId, { before: first[0]!.occurredAt });
  expect(next.map(r => r.occurredAt)).toEqual(['2026-01-02T12:00:00.000Z', '2026-01-01T12:00:00.000Z']);
  expect(await ctx.app.audit.listByEntity(ctx.tenantId, 'person', entityId, { before: next[1]!.occurredAt })).toEqual([]);
});
