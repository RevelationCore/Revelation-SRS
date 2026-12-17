import { type Db } from '@revelation-srs/db';

import { readTenantSettings } from '../settings/tenant-settings.js';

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
  return (await readTenantSettings(db, tenantId)).value<number>('privacy.aggregate.minimumCellSize');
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

