import { tenants, type Db } from '@revelation-srs/db';
import { eq } from 'drizzle-orm';

/**
 * Small-cell suppression for aggregate outputs (ADR-040 decision 2.3,
 * BL-601). An aggregate is not a flow of a person's data, and is not held
 * for a restriction, only if no cell can single a person out: a count, or a
 * rate's denominator, from 1 to minimumCellSize − 1 is suppressed (null).
 * Zero is shown: it identifies no one.
 */
export const DEFAULT_MINIMUM_CELL_SIZE = 5;

/** The tenant's privacy.aggregate.minimumCellSize (default 5). */
export async function minimumCellSize(db: Db, tenantId: string): Promise<number> {
  const [row] = await db.select({ configuration: tenants.configuration }).from(tenants)
    .where(eq(tenants.id, tenantId as `${string}-${string}-${string}-${string}-${string}`)).limit(1);
  const privacy = (row?.configuration?.['privacy'] ?? {}) as Record<string, unknown>;
  const aggregate = (privacy['aggregate'] ?? {}) as Record<string, unknown>;
  const value = aggregate['minimumCellSize'];
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 ? value : DEFAULT_MINIMUM_CELL_SIZE;
}

/** A count, or null when it is a small cell. */
export function suppressCount(n: number, minimum: number): number | null {
  return n > 0 && n < minimum ? null : n;
}

/** A rate, or null when its denominator is a small cell (or zero). */
export function suppressRate(rate: number | null, denominator: number, minimum: number): number | null {
  return denominator < minimum ? null : rate;
}

/** Every count in a breakdown, small cells suppressed. */
export function suppressCounts(counts: Record<string, number>, minimum: number): Record<string, number | null> {
  return Object.fromEntries(Object.entries(counts).map(([k, n]) => [k, suppressCount(n, minimum)]));
}

/** Checks the configured value: a whole number from 1 to 100. Returns why it is wrong, or null. */
export function minimumCellSizeProblem(configuration: Record<string, unknown>): string | null {
  const privacy = configuration['privacy'];
  if (privacy === undefined) return null;
  const value = ((privacy as Record<string, unknown>)['aggregate'] as Record<string, unknown> | undefined)?.['minimumCellSize'];
  if (value === undefined) return null;
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 100 ? null : 'Must be a whole number from 1 to 100';
}
