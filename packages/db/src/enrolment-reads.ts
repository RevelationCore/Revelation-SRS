import { isNull, type SQL } from 'drizzle-orm';

import { enrolments } from './schema/enrolment.js';
import { asAtSql, asAtWhere, pendingWhere } from './temporal.js';

/**
 * The one place enrolment's current versions are selected (ADR-037 item 2,
 * BL-563). An enrolment may have several current versions, one per valid
 * period; "current" means the version valid now (or at `validAt`). Reads
 * elsewhere use these, never `recorded_until IS NULL` alone
 * (apps/api/test/architecture/bitemporal-writes.test.ts).
 */
export const enrolmentCurrent = (validAt?: Date): SQL => asAtWhere(enrolments, validAt);

/** The same, for raw SQL over an aliased enrolment table: sql`FROM enrolment e WHERE ${enrolmentCurrentSql('e')}`. */
export const enrolmentCurrentSql = (alias = 'enrolment', validAt?: Date): SQL => asAtSql(alias, validAt);

/** Every current version across valid time (the as-currently-recorded history), for a change that works on all of them. */
export const enrolmentRecordedVersions = (): SQL => isNull(enrolments.recordedUntil);

/** Recorded versions not yet in effect, e.g. an interruption from next month. */
export const enrolmentPending = (after?: Date): SQL => pendingWhere(enrolments, after);

/**
 * Fields a change may not be inserted underneath a later change to
 * (ADR-037 item 3): a status, programme, mode or intensity change waits for a
 * pending one to be rescinded.
 */
export const ENROLMENT_ORDERED_FIELDS = ['statusCode', 'programmeId', 'modeOfStudyCode', 'studyIntensityPercent'] as const;
