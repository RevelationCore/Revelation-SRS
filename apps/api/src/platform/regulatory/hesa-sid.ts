import { hesaSidSequences, persons, type Db, withTenantContext } from '@revelation-srs/db';
import { buildSid, ConflictError, isLegacyHusid, isValidSid, NotFoundError, sidEntryYear, ValidationError } from '@revelation-srs/domain';
import { and, eq, isNull, sql } from 'drizzle-orm';

import { readTenantSettings } from '../settings/tenant-settings.js';

type Uuid = `${string}-${string}-${string}-${string}-${string}`;

/**
 * BL-736 (ADR-044 Decision 6): the provider allocates each student's HESA
 * SID under Data Futures. The reference is the next number in a sequence for
 * the institution and the student's year of entry; the UKPRN must be set.
 */
export class HesaSidService {
  constructor(private readonly db: Db) {}

  async #ukprn(tenantId: string): Promise<string> {
    const ukprn = (await readTenantSettings(this.db, tenantId)).value<string | null>('ukprn');
    if (!ukprn) throw new ValidationError('Set the institution\'s UKPRN (Institution settings) before HESA student identifiers can be allocated');
    return ukprn;
  }

  /**
   * The person's SID, allocating one if they have none. The year of entry is
   * their earliest enrolment's. Safe to call concurrently: the sequence row is
   * incremented atomically, and a person who gained a SID meanwhile keeps it.
   */
  async allocate(tenantId: string, personId: string, actorId: string): Promise<{ sid: string; allocated: boolean }> {
    const ukprn = await this.#ukprn(tenantId);
    return withTenantContext(this.db, tenantId, async (tx) => {
      const [person] = await tx.select({ hesaId: persons.hesaId }).from(persons)
        .where(and(eq(persons.tenantId, tenantId as Uuid), eq(persons.id, personId as Uuid)));
      if (!person) throw new NotFoundError('Student', personId);
      if (person.hesaId) return { sid: person.hesaId, allocated: false };
      const [entry] = (await tx.execute(sql`
        SELECT min(academic_year_of_entry) AS year FROM enrolment WHERE tenant_id = ${tenantId}::uuid AND person_id = ${personId}::uuid`)) as unknown as Array<{ year: string | null }>;
      if (!entry?.year) throw new ConflictError('A HESA student identifier needs an enrolment, for the year of entry');
      const entryYear = sidEntryYear(entry.year);
      const [seq] = await tx.insert(hesaSidSequences).values({ tenantId: tenantId as Uuid, entryYear, lastReference: 1, updatedBy: actorId })
        .onConflictDoUpdate({
          target: [hesaSidSequences.tenantId, hesaSidSequences.entryYear],
          set: { lastReference: sql`${hesaSidSequences.lastReference} + 1`, updatedAt: sql`now()`, updatedBy: actorId },
        }).returning({ lastReference: hesaSidSequences.lastReference });
      const sid = buildSid(entryYear, ukprn, seq!.lastReference);
      const [set] = await tx.update(persons).set({ hesaId: sid })
        .where(and(eq(persons.tenantId, tenantId as Uuid), eq(persons.id, personId as Uuid), isNull(persons.hesaId)))
        .returning({ hesaId: persons.hesaId });
      if (!set) {
        const [now] = await tx.select({ hesaId: persons.hesaId }).from(persons).where(eq(persons.id, personId as Uuid));
        return { sid: now!.hesaId!, allocated: false };
      }
      return { sid, allocated: true };
    });
  }

  /** The people among these without a SID get one; returns how many were allocated. Needs the UKPRN. */
  async allocateMissing(tenantId: string, personIds: readonly string[], actorId: string): Promise<number> {
    let n = 0;
    for (const id of personIds) if ((await this.allocate(tenantId, id, actorId)).allocated) n += 1;
    return n;
  }

  /** Whether the UKPRN is set, so that SIDs can be allocated. */
  async canAllocate(tenantId: string): Promise<boolean> {
    return !!(await readTenantSettings(this.db, tenantId)).value<string | null>('ukprn');
  }

  /**
   * Moves a year's sequence on to `lastReference` (references a previous
   * system already used). It may only move forward.
   */
  async setSequence(tenantId: string, entryYear: string, lastReference: number, actorId: string): Promise<{ entryYear: string; lastReference: number }> {
    if (!/^\d{2}$/.test(entryYear)) throw new ValidationError('The year of entry is two digits, for example 26 for 2026/27');
    if (!Number.isInteger(lastReference) || lastReference < 0 || lastReference > 999_999) throw new ValidationError('The last reference used is a number from 0 to 999999');
    return withTenantContext(this.db, tenantId, async (tx) => {
      const [row] = await tx.insert(hesaSidSequences).values({ tenantId: tenantId as Uuid, entryYear, lastReference, updatedBy: actorId })
        .onConflictDoUpdate({
          target: [hesaSidSequences.tenantId, hesaSidSequences.entryYear],
          set: { lastReference, updatedAt: sql`now()`, updatedBy: actorId },
          setWhere: sql`${hesaSidSequences.lastReference} <= ${lastReference}`,
        }).returning({ lastReference: hesaSidSequences.lastReference });
      if (!row) throw new ConflictError(`The ${entryYear} sequence is already past ${lastReference}; it only moves forward`);
      return { entryYear, lastReference: row.lastReference };
    });
  }

  async listSequences(tenantId: string): Promise<Array<{ entryYear: string; lastReference: number; updatedAt: Date; updatedBy: string }>> {
    return withTenantContext(this.db, tenantId, (tx) => tx.select({
      entryYear: hesaSidSequences.entryYear, lastReference: hesaSidSequences.lastReference, updatedAt: hesaSidSequences.updatedAt, updatedBy: hesaSidSequences.updatedBy,
    }).from(hesaSidSequences).where(eq(hesaSidSequences.tenantId, tenantId as Uuid)).orderBy(hesaSidSequences.entryYear));
  }
}

/** A SID loaded by hand or from a previous system: a valid 17-digit SID, or a continuing student's 13-digit HUSID. */
export function assertLoadableSid(value: string): void {
  if (!isValidSid(value) && !isLegacyHusid(value)) {
    throw new ValidationError('A HESA student identifier is 17 digits with a correct check digit, or a continuing student\'s 13-digit HUSID');
  }
}
