/**
 * BL-291: applies DISPOSAL_INVENTORY to one person, inside the disposal
 * plan's transaction, and reports what it did to each store for the
 * certificate (class, table, action, rows), never the content.
 */
import { DISPOSAL_INVENTORY, type DisposalEntry, type DisposalLink, type ScrubValue, type TenantScopedDb } from '@revelation-srs/db';
import { sql, type SQL } from 'drizzle-orm';

export interface DisposalTarget {
  recordClass: string;
  store:       string;
  action:      'scrubbed' | 'deleted';
  rows:        number;
}

/** The rows of an entry's table that belong to the person. */
export function linkCondition(link: DisposalLink, tenantId: string, personId: string): SQL {
  const p = sql`${personId}::uuid`;
  const t = sql`${tenantId}::uuid`;
  switch (link.by) {
    case 'person-row':  return sql`id = ${p}`;
    case 'person':      return link.subjectType
      ? sql`${sql.identifier(link.column)} = ${p} AND subject_type = ${link.subjectType}`
      : sql`${sql.identifier(link.column)} = ${p}`;
    case 'enrolment':   return sql`enrolment_id IN (SELECT id FROM enrolment WHERE tenant_id = ${t} AND person_id = ${p})`;
    case 'application': return sql`application_id IN (SELECT id FROM student_application WHERE tenant_id = ${t} AND person_id = ${p})`;
    case 'application-payload': return sql`(channel_code, source_reference, cycle) IN (
      SELECT channel_code, source_reference, cycle FROM student_application WHERE tenant_id = ${t} AND person_id = ${p})`;
    case 'student-document': return sql`student_document_id IN (SELECT id FROM student_document WHERE tenant_id = ${t} AND person_id = ${p})`;
    case 'ec-claim': return sql`exceptional_circumstances_id IN (SELECT id FROM exceptional_circumstances WHERE tenant_id = ${t} AND person_id = ${p})`;
    case 'stored-document': return sql`id IN (
      SELECT di.rendered_document_id FROM document_issue di JOIN student_document sd ON sd.id = di.student_document_id
      WHERE sd.tenant_id = ${t} AND sd.person_id = ${p} AND di.rendered_document_id IS NOT NULL
      UNION SELECT ra.outcome_document_id FROM reasonable_adjustment ra
      WHERE ra.tenant_id = ${t} AND ra.person_id = ${p} AND ra.outcome_document_id IS NOT NULL)`;
  }
}

function scrubValue(v: ScrubValue, token: string): SQL {
  if (v === 'null') return sql`NULL`;
  if (v === 'token') return sql`${token}`;
  return sql`'{}'::jsonb`;
}

/** Anonymise one person across every core store (irreversible). */
export async function applyDisposalInventory(tx: TenantScopedDb, tenantId: string, personId: string, inventory: readonly DisposalEntry[] = DISPOSAL_INVENTORY): Promise<DisposalTarget[]> {
  const token = `ANON-${personId.slice(0, 8).toUpperCase()}`;
  // Append-only stores let this transaction through, and only this one (migration 0040).
  await tx.execute(sql`SELECT set_config('srs.retention_disposal', 'on', true)`);
  const targets: DisposalTarget[] = [];
  for (const entry of inventory) {
    if (entry.disposal.action === 'keep') continue;
    const table = sql`${sql.identifier(entry.schema ?? 'public')}.${sql.identifier(entry.table)}`;
    const where = sql`tenant_id = ${tenantId}::uuid AND ${linkCondition(entry.link, tenantId, personId)}`;
    const rows = entry.disposal.action === 'delete'
      ? await tx.execute(sql`DELETE FROM ${table} WHERE ${where} RETURNING 1`)
      : await tx.execute(sql`UPDATE ${table} SET ${sql.join(Object.entries(entry.disposal.set).map(([col, v]) => sql`${sql.identifier(col)} = ${scrubValue(v, token)}`), sql`, `)} WHERE ${where} RETURNING 1`);
    const n = (rows as unknown as unknown[]).length;
    if (n > 0) targets.push({ recordClass: entry.recordClass, store: `${entry.schema ?? 'public'}.${entry.table}`, action: entry.disposal.action === 'delete' ? 'deleted' : 'scrubbed', rows: n });
  }
  await tx.execute(sql`SELECT set_config('srs.retention_disposal', 'off', true)`);
  return targets;
}
