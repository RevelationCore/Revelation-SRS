import { randomUUID } from 'node:crypto';

import { sql } from 'drizzle-orm';
import { pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  asAtWhere, bitemporalChange, bitemporalUpdate, currentVersionWhere, EffectiveDateOutOfRangeError, LaterChangePendingError,
  pendingWhere, pointInTimeWhere,
} from '../src/temporal.js';

import { createTestBitemporalTable, startTestDb, type TestContext } from './setup.js';

let ctx: TestContext;

const testEntity = pgTable('test_entity', {
  versionId:     uuid('version_id').primaryKey().defaultRandom(),
  id:            uuid('id').notNull(),
  tenantId:      uuid('tenant_id').notNull(),
  code:          text('code').notNull(),
  description:   text('description'),
  validFrom:     timestamp('valid_from', { withTimezone: true }).notNull(),
  validTo:       timestamp('valid_to', { withTimezone: true }),
  recordedAt:    timestamp('recorded_at', { withTimezone: true }).notNull().defaultNow(),
  recordedUntil: timestamp('recorded_until', { withTimezone: true }),
});

beforeAll(async () => {
  ctx = await startTestDb();
  await createTestBitemporalTable(ctx.db);
});

afterAll(async () => {
  await ctx?.container.stop();
});

describe('Bitemporal pattern', () => {
  it('inserts a row with version_id as PK and id as logical identifier', async () => {
    const logicalId = randomUUID();
    const now = new Date();

    await ctx.db.execute(
      sql`INSERT INTO test_entity (id, tenant_id, code, description, valid_from)
          VALUES (${logicalId}, ${ctx.tenantA}, 'TST-001', 'initial', ${now})`,
    );

    const rows = await ctx.db.execute(
      sql`SELECT * FROM test_entity WHERE id = ${logicalId}`,
    ) as Array<Record<string, unknown>>;

    expect(rows).toHaveLength(1);
    expect(rows[0]?.['id']).toBe(logicalId);
    expect(rows[0]?.['version_id']).not.toBe(logicalId);
    expect(rows[0]?.['recorded_until']).toBeNull();
    expect(rows[0]?.['valid_to']).toBeNull();
  });

  it('bitemporalUpdate closes current version and creates a new one', async () => {
    const logicalId = randomUUID();
    const t0 = new Date('2024-09-01T00:00:00Z');

    await ctx.db.execute(
      sql`INSERT INTO test_entity (id, tenant_id, code, description, valid_from)
          VALUES (${logicalId}, ${ctx.tenantA}, 'TST-002', 'original', ${t0})`,
    );

    await bitemporalUpdate(
      ctx.db,
      testEntity,
      logicalId,
      ctx.tenantA,
      { description: 'updated' },
    );

    const closed = await ctx.db.execute(
      sql`SELECT * FROM test_entity WHERE id = ${logicalId} AND recorded_until IS NOT NULL`,
    ) as Array<Record<string, unknown>>;
    expect(closed).toHaveLength(1);
    expect(closed[0]?.['description']).toBe('original');

    // Only one current version should exist
    const current = await ctx.db.execute(
      sql`SELECT * FROM test_entity WHERE id = ${logicalId} AND recorded_until IS NULL`,
    ) as Array<Record<string, unknown>>;
    expect(current).toHaveLength(1);
    expect(current[0]?.['description']).toBe('updated');

    // Two total versions exist for this logical id
    const all = await ctx.db.execute(
      sql`SELECT * FROM test_entity WHERE id = ${logicalId}`,
    ) as Array<Record<string, unknown>>;
    expect(all).toHaveLength(2);
  });

  it('currentVersionWhere excludes future-dated and expired-valid rows', async () => {
    const futureId = randomUUID();
    const expiredId = randomUUID();

    await ctx.db.execute(
      sql`INSERT INTO test_entity (id, tenant_id, code, description, valid_from)
          VALUES (${futureId}, ${ctx.tenantA}, 'TST-FUTURE', 'future', ${new Date('2999-01-01T00:00:00Z')})`,
    );

    await ctx.db.execute(
      sql`INSERT INTO test_entity (id, tenant_id, code, description, valid_from, valid_to)
          VALUES (${expiredId}, ${ctx.tenantA}, 'TST-EXPIRED', 'expired',
                  ${new Date('2020-01-01T00:00:00Z')}, ${new Date('2020-12-31T00:00:00Z')})`,
    );

    const futureRows = await ctx.db
      .select()
      .from(testEntity)
      .where(currentVersionWhere(testEntity, futureId, ctx.tenantA));

    const expiredRows = await ctx.db
      .select()
      .from(testEntity)
      .where(currentVersionWhere(testEntity, expiredId, ctx.tenantA));

    expect(futureRows).toHaveLength(0);
    expect(expiredRows).toHaveLength(0);
  });

  it('pointInTimeWhere returns the correct version on both temporal axes', async () => {
    const logicalId = randomUUID();

    // Transaction-time T0: version 1 is known (valid 2024-09-01 → 2025-02-01).
    // Transaction-time T1: version 2 supersedes it (valid from 2025-02-01 onwards).
    // Only one row has recorded_until IS NULL at any moment, satisfying the
    // current-version unique index while still giving two historical records.
    const txT0   = new Date('2024-08-01T00:00:00Z');
    const txT1   = new Date('2025-01-01T00:00:00Z');
    const validT0 = new Date('2024-09-01T00:00:00Z');
    const validT1 = new Date('2025-02-01T00:00:00Z');

    // Version 1: valid t0→t1, recorded at T0, closed (superseded) at T1.
    await ctx.db.execute(
      sql`INSERT INTO test_entity
          (id, tenant_id, code, description, valid_from, valid_to, recorded_at, recorded_until)
          VALUES (${logicalId}, ${ctx.tenantA}, 'TST-003', 'year-one',
                  ${validT0}, ${validT1}, ${txT0}, ${txT1})`,
    );

    // Version 2: valid t1 onwards, recorded at T1, still current.
    await ctx.db.execute(
      sql`INSERT INTO test_entity
          (id, tenant_id, code, description, valid_from, recorded_at)
          VALUES (${logicalId}, ${ctx.tenantA}, 'TST-003', 'year-two', ${validT1}, ${txT1})`,
    );

    // As-of transaction time T0.5 and valid time in the year-one window → year-one.
    const yearOneRows = await ctx.db
      .select()
      .from(testEntity)
      .where(pointInTimeWhere(testEntity, {
        logicalId,
        tenantId:   ctx.tenantA,
        validAt:    new Date('2024-11-15T00:00:00Z'),
        recordedAt: new Date('2024-09-15T00:00:00Z'),
      }));

    expect(yearOneRows).toHaveLength(1);
    expect(yearOneRows[0]?.description).toBe('year-one');

    // As-of transaction time after T1 and valid time in the year-two window → year-two.
    const yearTwoRows = await ctx.db
      .select()
      .from(testEntity)
      .where(pointInTimeWhere(testEntity, {
        logicalId,
        tenantId:   ctx.tenantA,
        validAt:    new Date('2025-06-01T00:00:00Z'),
        recordedAt: new Date('2025-06-01T00:00:00Z'),
      }));

    expect(yearTwoRows).toHaveLength(1);
    expect(yearTwoRows[0]?.description).toBe('year-two');

    // Valid-time in the year-one window BUT as-of a time after T1 → nothing
    // (version 1 was closed at T1, and version 2 does not cover this valid window).
    const goneRows = await ctx.db
      .select()
      .from(testEntity)
      .where(pointInTimeWhere(testEntity, {
        logicalId,
        tenantId:   ctx.tenantA,
        validAt:    new Date('2024-11-15T00:00:00Z'),
        recordedAt: new Date('2025-06-01T00:00:00Z'),
      }));

    expect(goneRows).toHaveLength(0);
  });

  it('the exclusion constraint prevents two current versions with overlapping valid periods', async () => {
    const logicalId = randomUUID();
    const now = new Date();

    await ctx.db.execute(
      sql`INSERT INTO test_entity (id, tenant_id, code, valid_from)
          VALUES (${logicalId}, ${ctx.tenantA}, 'TST-004', ${now})`,
    );

    await expect(
      ctx.db.execute(
        sql`INSERT INTO test_entity (id, tenant_id, code, valid_from)
            VALUES (${logicalId}, ${ctx.tenantA}, 'TST-004', ${now})`,
      ),
    ).rejects.toThrow();
  });
});

// ADR-037 guard 4: sequenced changes split valid time without rewriting the past.
describe('bitemporalChange', () => {
  const d = (iso: string) => new Date(`${iso}T00:00:00Z`);
  const seed = async (validFrom: string) => {
    const id = randomUUID();
    await ctx.db.execute(sql`INSERT INTO test_entity (id, tenant_id, code, description, valid_from, recorded_at)
      VALUES (${id}, ${ctx.tenantA}, 'A', 'first', ${d(validFrom)}, ${d('2024-01-01')})`);
    return id;
  };
  const current = async (id: string) => (await ctx.db.select().from(testEntity)
    .where(sql`${testEntity.id} = ${id} AND ${testEntity.recordedUntil} IS NULL`).orderBy(testEntity.validFrom))
    .map((r) => ({ code: r.code, description: r.description, from: r.validFrom.toISOString().slice(0, 10), to: r.validTo?.toISOString().slice(0, 10) ?? null }));
  const change = (id: string, effectiveFrom: string, patch: Record<string, unknown>, extra: Record<string, unknown> = {}) =>
    ctx.db.transaction((tx) => bitemporalChange(tx, testEntity, { id, tenantId: ctx.tenantA, effectiveFrom: d(effectiveFrom), patch, ...extra }));

  it('splits a version at a mid-period date, keeping the earlier part unchanged', async () => {
    const id = await seed('2024-09-01');
    const r = await change(id, '2025-01-01', { code: 'B' });
    expect(r.before.code).toBe('A');
    expect(r.after.code).toBe('B');
    expect(await current(id)).toEqual([
      { code: 'A', description: 'first', from: '2024-09-01', to: '2025-01-01' },
      { code: 'B', description: 'first', from: '2025-01-01', to: null },
    ]);
  });

  it('a change at a version boundary leaves no remnant, and patches through later versions', async () => {
    const id = await seed('2024-09-01');
    await change(id, '2025-01-01', { code: 'B' });
    await change(id, '2025-01-01', { description: 'second' });
    await change(id, '2024-10-01', { description: 'third' });
    expect(await current(id)).toEqual([
      { code: 'A', description: 'first', from: '2024-09-01', to: '2024-10-01' },
      { code: 'A', description: 'third', from: '2024-10-01', to: '2025-01-01' },
      { code: 'B', description: 'third', from: '2025-01-01', to: null },
    ]);
  });

  it('a change after the last version adds a version and closes the last one only in transaction time', async () => {
    const id = await seed('2024-09-01');
    const before = new Date();
    await change(id, '2030-01-01', { code: 'Z' });
    expect(await current(id)).toEqual([
      { code: 'A', description: 'first', from: '2024-09-01', to: '2030-01-01' },
      { code: 'Z', description: 'first', from: '2030-01-01', to: null },
    ]);
    // What was believed before the change still reads the same: one open-ended version.
    const believed = await ctx.db.select().from(testEntity).where(pointInTimeWhere(testEntity, { logicalId: id, tenantId: ctx.tenantA, validAt: d('2031-01-01'), recordedAt: new Date(before.getTime() - 1) }));
    expect(believed.map((r) => [r.code, r.validTo])).toEqual([['A', null]]);
    // As-at and pending reads.
    expect((await ctx.db.select().from(testEntity).where(sql`${testEntity.id} = ${id} AND ${asAtWhere(testEntity)}`)).map((r) => r.code)).toEqual(['A']);
    expect((await ctx.db.select().from(testEntity).where(sql`${testEntity.id} = ${id} AND ${pendingWhere(testEntity)}`)).map((r) => r.code)).toEqual(['Z']);
  });

  it('refuses an ordered field underneath a later change to it, and a date before the record begins', async () => {
    const id = await seed('2024-09-01');
    await change(id, '2030-01-01', { code: 'Z' });
    await expect(change(id, '2026-01-01', { code: 'Y' }, { orderedFields: ['code'] })).rejects.toBeInstanceOf(LaterChangePendingError);
    // A field that is not ordered patches through.
    await change(id, '2026-01-01', { description: 'patched' }, { orderedFields: ['code'] });
    await expect(change(id, '2020-01-01', { code: 'Q' })).rejects.toBeInstanceOf(EffectiveDateOutOfRangeError);
  });

  it('coalesce merges a rescinded change back into one version', async () => {
    const id = await seed('2024-09-01');
    await change(id, '2030-01-01', { code: 'Z' });
    await change(id, '2030-01-01', { code: 'A' }, { coalesce: true });
    expect(await current(id)).toEqual([{ code: 'A', description: 'first', from: '2024-09-01', to: null }]);
  });

  it('the trigger refuses any update other than closing a version', async () => {
    const id = await seed('2024-09-01');
    const refused = (q: ReturnType<typeof sql>) => expect(ctx.db.execute(q).catch((e: Error & { cause?: unknown }) => { throw e.cause instanceof Error ? e.cause : e; })).rejects.toThrow(/bitemporal/);
    await refused(sql`UPDATE test_entity SET code = 'X' WHERE id = ${id}`);
    await refused(sql`UPDATE test_entity SET recorded_until = now(), code = 'X' WHERE id = ${id}`);
    await ctx.db.execute(sql`UPDATE test_entity SET recorded_until = now() WHERE id = ${id}`);
    await refused(sql`UPDATE test_entity SET recorded_until = now() + interval '1 day' WHERE id = ${id}`);
  });
});
