import { randomUUID } from 'node:crypto';

import { and, asc, desc, eq, isNull, ne, or } from 'drizzle-orm';
import {
  regulatoryCollections,
  collectionSnapshots,
  regulatoryRecords,
  regulatoryFieldLineages,
  regulatoryValidationIssues,
  regulatorySignoffs,
  regulatorySubmissions,
  type Db,
  withTenantContext,
} from '@revelation-srs/db';
import { ConflictError, ForbiddenError, NotFoundError, RestrictionHeldError, ValidationError } from '@revelation-srs/domain';

import { endOfDayInZone, tenantTimeZone } from '../calendar/day-boundary.js';
import type { CaseDeadlineService } from '../cases/case-deadline-service.js';
import { canonicalHash } from '../canonical-hash.js';
import { clockNow } from '../clock.js';
import type { RegulatoryLineHolds } from '../privacy/regulatory-holds.js';
import { readTenantSettings } from '../settings/tenant-settings.js';

type Uuid = `${string}-${string}-${string}-${string}-${string}`;

/**
 * Regulatory collection & lineage (BPR-D16). Generic, regulator-neutral
 * model — HESA/OfS keep their bespoke tables and services; this is the
 * model SFC (Scotland), Medr (Wales) and DfE-NI collections use directly,
 * and that HESA/OfS can optionally bridge into via regulatoryCollectionId.
 */

export interface CreateCollectionInput {
  regulatorCode:       string;
  collectionTypeCode:  string;
  academicYear:        string;
  /** ADR-018 (BL-294): the specification or coding-manual version, reference period and deadline. */
  specificationVersion?: string;
  referencePeriodStart?: string;
  referencePeriodEnd?:   string;
  submissionDeadline?:   string;
}

export interface SubmitInput {
  submissionReference?: string;
  /** regulatory-submission-channel-code. */
  channelCode?:         string;
  /** An earlier submission of the same collection this one amends. */
  amendsSubmissionId?:  string;
}

/** BP-07-008 dispositions; only a valid exception lets a blocking issue through to sign-off. */
export const ISSUE_DISPOSITIONS = ['source-error', 'transform-error', 'timing-difference', 'valid-exception'] as const;
export type IssueDisposition = typeof ISSUE_DISPOSITIONS[number];
const CHANNELS = ['regulator-portal', 'api', 'secure-file'];

export interface RecordSnapshotInput {
  sourceTransactionTime: Date;
}

export interface AddRecordInput {
  enrolmentId?:   string;
  recordPayload:  Record<string, unknown>;
}

export interface AddValidationIssueInput {
  regulatoryRecordId?: string;
  severityCode:        string;
  fieldCode?:          string;
  message:             string;
}

export interface RegulatoryCollectionDto {
  regulatoryCollectionId: string;
  regulatorCode:          string;
  collectionTypeCode:     string;
  academicYear:           string;
  statusCode:             string;
  createdAt:              Date;
  createdBy:              string;
  specificationVersion:   string | null;
  referencePeriodStart:   string | null;
  referencePeriodEnd:     string | null;
  providerUkprn:          string | null;
  submissionDeadline:     string | null;
}

/** BL-740: the business process each regulator's collection follows, for its submission deadline. */
const SUBMISSION_PROCESS: Record<string, string> = {
  HESA: 'BP-07-001', OFS: 'BP-07-004', SFC: 'BP-07-005', MEDR: 'BP-07-006', 'DFE-NI': 'BP-07-007',
};
const SUBMISSION_DEADLINE_TYPE = 'regulatory-submission';

export class RegulatoryCollectionService {
  #deadlines: CaseDeadlineService | null = null;

  constructor(private readonly db: Db) {}

  /** BL-740: a collection's submission deadline is a case deadline, met when it is submitted. */
  useCaseDeadlines(deadlines: CaseDeadlineService): void {
    this.#deadlines = deadlines;
  }

  async createCollection(tenantId: string, input: CreateCollectionInput, createdBy: string): Promise<string> {
    const id = randomUUID();
    if (input.referencePeriodStart && input.referencePeriodEnd && input.referencePeriodStart > input.referencePeriodEnd) {
      throw new ValidationError('The reference period must start on or before it ends');
    }
    const providerUkprn = (await readTenantSettings(this.db, tenantId)).value<string | null>('ukprn');
    const dueAt = input.submissionDeadline ? endOfDayInZone(input.submissionDeadline, await tenantTimeZone(this.db, tenantId)) : null;
    await withTenantContext(this.db, tenantId, async (tx) => {
      await tx.insert(regulatoryCollections).values({
        id,
        tenantId:           tenantId as Uuid,
        regulatorCode:      input.regulatorCode,
        collectionTypeCode: input.collectionTypeCode,
        academicYear:       input.academicYear,
        statusCode:         'draft',
        createdAt:          clockNow(),
        createdBy,
        specificationVersion: input.specificationVersion ?? null,
        referencePeriodStart: input.referencePeriodStart ?? null,
        referencePeriodEnd:   input.referencePeriodEnd ?? null,
        providerUkprn,
        submissionDeadline:   input.submissionDeadline ?? null,
      });
      if (dueAt) {
        await this.#deadlines?.set(tx, {
          tenantId, subjectType: 'regulatory_collection', subjectId: id, processId: SUBMISSION_PROCESS[input.regulatorCode] ?? 'BP-07-001',
          deadlineTypeCode: SUBMISSION_DEADLINE_TYPE, dueAt, ownerRoleCode: 'regulatory-officer', actorId: createdBy,
        });
      }
    });
    return id;
  }

  async createSnapshot(tenantId: string, regulatoryCollectionId: string, input: RecordSnapshotInput, generatedBy: string): Promise<string> {
    await this.#ensureCollectionExists(tenantId, regulatoryCollectionId);

    const priorSnapshots = await withTenantContext(this.db, tenantId, async (tx) =>
      tx.select().from(collectionSnapshots).where(and(
        eq(collectionSnapshots.regulatoryCollectionId, regulatoryCollectionId as Uuid),
        eq(collectionSnapshots.tenantId,                tenantId               as Uuid),
      )).orderBy(desc(collectionSnapshots.snapshotVersion)).limit(1),
    );
    const nextVersion = (priorSnapshots[0]?.snapshotVersion ?? 0) + 1;

    const snapshotId = randomUUID();
    await withTenantContext(this.db, tenantId, async (tx) => {
      await tx.insert(collectionSnapshots).values({
        id:                     snapshotId,
        tenantId:               tenantId as Uuid,
        regulatoryCollectionId: regulatoryCollectionId as Uuid,
        snapshotVersion:        nextVersion,
        sourceTransactionTime:  input.sourceTransactionTime,
        generatedAt:            clockNow(),
        generatedBy,
      });
    });
    return snapshotId;
  }

  #holds: RegulatoryLineHolds | null = null;

  /**
   * ADR-040 2.2 (BL-600): a record of a person whose processing is paused on
   * F-SIS-REGCOL-01 is flagged, and the collection is not signed off or
   * submitted while any is held.
   */
  useRestrictionHolds(holds: RegulatoryLineHolds): void {
    this.#holds = holds;
  }

  /** The records held back by a restriction: the person-level view (ADR-040 2.2). */
  async restrictionHeldRecords(tenantId: string, regulatoryCollectionId: string): Promise<Array<{ recordId: string; enrolmentId: string | null }>> {
    return this.#holds ? this.#holds.heldInCollection(tenantId, regulatoryCollectionId) : [];
  }

  async #refuseWhileHeld(tenantId: string, regulatoryCollectionId: string): Promise<void> {
    const held = await this.restrictionHeldRecords(tenantId, regulatoryCollectionId);
    if (held.length > 0) throw new RestrictionHeldError(held.length, 'This collection');
  }

  async addRecord(tenantId: string, collectionSnapshotId: string, input: AddRecordInput, actorId = 'regulatory-officer'): Promise<string> {
    const snapshot = await this.#snapshot(tenantId, collectionSnapshotId);
    if (snapshot.frozenAt) throw new ConflictError('This snapshot is signed off, so its records cannot change: make a new snapshot (BL-294)');
    const id = randomUUID();
    await withTenantContext(this.db, tenantId, async (tx) => {
      await tx.insert(regulatoryRecords).values({
        id,
        tenantId:              tenantId as Uuid,
        collectionSnapshotId:  collectionSnapshotId as Uuid,
        enrolmentId:           input.enrolmentId ? (input.enrolmentId as Uuid) : null,
        recordPayload:         input.recordPayload,
        createdAt:             clockNow(),
      });
      if (input.enrolmentId) await this.#holds?.flagCollectionRecord(tx, tenantId, id, actorId);
    });
    return id;
  }

  async recordFieldLineage(
    tenantId: string,
    regulatoryRecordId: string,
    fieldCode: string,
    sourceEntityType: string,
    sourceEntityId: string,
    sourceVersionId?: string,
    transformCode?: string,
  ): Promise<string> {
    const id = randomUUID();
    await withTenantContext(this.db, tenantId, async (tx) => {
      await tx.insert(regulatoryFieldLineages).values({
        id,
        tenantId:            tenantId as Uuid,
        regulatoryRecordId:  regulatoryRecordId as Uuid,
        fieldCode,
        sourceEntityType,
        sourceEntityId:      sourceEntityId as Uuid,
        sourceVersionId:     sourceVersionId ? (sourceVersionId as Uuid) : null,
        transformCode:       transformCode ?? null,
      });
    });
    return id;
  }

  async addValidationIssue(tenantId: string, regulatoryCollectionId: string, input: AddValidationIssueInput): Promise<string> {
    const id = randomUUID();
    await withTenantContext(this.db, tenantId, async (tx) => {
      await tx.insert(regulatoryValidationIssues).values({
        id,
        tenantId:               tenantId as Uuid,
        regulatoryCollectionId: regulatoryCollectionId as Uuid,
        regulatoryRecordId:     input.regulatoryRecordId ? (input.regulatoryRecordId as Uuid) : null,
        severityCode:           input.severityCode,
        fieldCode:              input.fieldCode ?? null,
        message:                input.message,
        createdAt:              clockNow(),
      });
    });
    return id;
  }

  /** The hash of a snapshot's records, in a fixed order, as signed off and submitted (BL-294). */
  async snapshotHash(tenantId: string, collectionSnapshotId: string): Promise<string> {
    const records = await withTenantContext(this.db, tenantId, (tx) => tx.select({
      id: regulatoryRecords.id, enrolmentId: regulatoryRecords.enrolmentId, recordPayload: regulatoryRecords.recordPayload,
    }).from(regulatoryRecords).where(and(
      eq(regulatoryRecords.tenantId, tenantId as Uuid), eq(regulatoryRecords.collectionSnapshotId, collectionSnapshotId as Uuid),
    )).orderBy(asc(regulatoryRecords.id)));
    return canonicalHash(records);
  }

  /**
   * BL-294 (ADR-018; pre-review R07-4): an accountable officer signs one
   * snapshot off. The route needs regulatory:sign-off; the signer must not
   * be the person who prepared the snapshot. Blocking issues must be cleared
   * (only a valid-exception disposition clears one). The sign-off records
   * the hash of the snapshot's records, and the snapshot is frozen.
   */
  async signOff(tenantId: string, regulatoryCollectionId: string, collectionSnapshotId: string, signedOffBy: string, commentary?: string): Promise<string> {
    await this.#ensureCollectionExists(tenantId, regulatoryCollectionId);
    const snapshot = await this.#snapshot(tenantId, collectionSnapshotId);
    if (snapshot.regulatoryCollectionId !== regulatoryCollectionId) throw new ValidationError('That snapshot belongs to another collection');
    if (snapshot.generatedBy === signedOffBy) throw new ForbiddenError('The person who prepared this snapshot cannot sign it off');
    if (snapshot.frozenAt) throw new ConflictError('This snapshot is already signed off');
    await this.#refuseWhileHeld(tenantId, regulatoryCollectionId);

    const blockingIssues = await withTenantContext(this.db, tenantId, async (tx) =>
      tx.select({ id: regulatoryValidationIssues.id }).from(regulatoryValidationIssues).where(and(
        eq(regulatoryValidationIssues.regulatoryCollectionId, regulatoryCollectionId as Uuid),
        eq(regulatoryValidationIssues.tenantId,                tenantId               as Uuid),
        eq(regulatoryValidationIssues.severityCode,            'blocking'),
        or(isNull(regulatoryValidationIssues.dispositionCode), ne(regulatoryValidationIssues.dispositionCode, 'valid-exception')),
      )),
    );
    if (blockingIssues.length > 0) {
      throw new ValidationError(`Collection '${regulatoryCollectionId}' has ${blockingIssues.length} blocking validation issue(s)`);
    }

    const contentHash = await this.snapshotHash(tenantId, collectionSnapshotId);
    const signoffId = randomUUID();
    const now = clockNow();
    await withTenantContext(this.db, tenantId, async (tx) => {
      const [frozen] = await tx.update(collectionSnapshots).set({ contentHash, frozenAt: now })
        .where(and(eq(collectionSnapshots.id, collectionSnapshotId as Uuid), isNull(collectionSnapshots.frozenAt)))
        .returning({ id: collectionSnapshots.id });
      if (!frozen) throw new ConflictError('This snapshot is already signed off');
      await tx.insert(regulatorySignoffs).values({
        id:                     signoffId,
        tenantId:               tenantId as Uuid,
        regulatoryCollectionId: regulatoryCollectionId as Uuid,
        collectionSnapshotId:   collectionSnapshotId as Uuid,
        contentHash,
        preparedBy:             snapshot.generatedBy,
        signedOffBy,
        signedOffAt:            now,
        commentary:             commentary ?? null,
      });

      await tx.update(regulatoryCollections)
        .set({ statusCode: 'signed-off' })
        .where(and(
          eq(regulatoryCollections.id,       regulatoryCollectionId as Uuid),
          eq(regulatoryCollections.tenantId, tenantId               as Uuid),
        ));
    });
    return signoffId;
  }

  /**
   * BL-294: only a signed-off snapshot of this collection is submitted, and
   * only while its records still hash to what was signed. The submission
   * records that hash, its channel and any submission it amends.
   */
  async submit(tenantId: string, regulatoryCollectionId: string, collectionSnapshotId: string, submittedBy: string, input: SubmitInput = {}): Promise<string> {
    await this.#ensureCollectionExists(tenantId, regulatoryCollectionId);
    const snapshot = await this.#snapshot(tenantId, collectionSnapshotId);
    if (snapshot.regulatoryCollectionId !== regulatoryCollectionId) throw new ValidationError('That snapshot belongs to another collection');
    await this.#refuseWhileHeld(tenantId, regulatoryCollectionId);
    if (input.channelCode && !CHANNELS.includes(input.channelCode)) throw new ValidationError(`Unknown submission channel '${input.channelCode}'`);

    const [signoff] = await withTenantContext(this.db, tenantId, (tx) => tx.select().from(regulatorySignoffs).where(and(
      eq(regulatorySignoffs.tenantId, tenantId as Uuid), eq(regulatorySignoffs.collectionSnapshotId, collectionSnapshotId as Uuid),
    )).orderBy(desc(regulatorySignoffs.signedOffAt)).limit(1));
    if (!signoff) throw new ConflictError('This snapshot has not been signed off by an accountable officer, so it cannot be submitted');
    const payloadHash = await this.snapshotHash(tenantId, collectionSnapshotId);
    if (payloadHash !== signoff.contentHash) throw new ConflictError('The snapshot\'s records have changed since they were signed off: they cannot be submitted');

    if (input.amendsSubmissionId) {
      const [earlier] = await withTenantContext(this.db, tenantId, (tx) => tx.select({ id: regulatorySubmissions.id }).from(regulatorySubmissions).where(and(
        eq(regulatorySubmissions.tenantId, tenantId as Uuid), eq(regulatorySubmissions.id, input.amendsSubmissionId as Uuid),
        eq(regulatorySubmissions.regulatoryCollectionId, regulatoryCollectionId as Uuid),
      )));
      if (!earlier) throw new ValidationError('A submission can only amend an earlier submission of the same collection');
    }

    const submissionId = randomUUID();
    await withTenantContext(this.db, tenantId, async (tx) => {
      await tx.insert(regulatorySubmissions).values({
        id:                     submissionId,
        tenantId:               tenantId as Uuid,
        regulatoryCollectionId: regulatoryCollectionId as Uuid,
        collectionSnapshotId:   collectionSnapshotId as Uuid,
        distributionItemId:     null,
        submittedAt:            clockNow(),
        submittedBy,
        submissionReference:    input.submissionReference ?? null,
        payloadHash,
        channelCode:            input.channelCode ?? null,
        amendsSubmissionId:     (input.amendsSubmissionId ?? null) as Uuid | null,
      });
      const open = await this.#deadlines?.findOpen(tx, tenantId, 'regulatory_collection', regulatoryCollectionId, SUBMISSION_DEADLINE_TYPE);
      if (open) await this.#deadlines!.close(tx, tenantId, open.id, 'met', submittedBy);

      await tx.update(regulatoryCollections)
        .set({ statusCode: 'submitted' })
        .where(and(
          eq(regulatoryCollections.id,       regulatoryCollectionId as Uuid),
          eq(regulatoryCollections.tenantId, tenantId               as Uuid),
        ));
    });
    return submissionId;
  }

  /** BL-294: the regulator's receipt for a submission (its acknowledgement reference), recorded once. */
  async recordReceipt(tenantId: string, submissionId: string, receiptReference: string, actorId: string): Promise<void> {
    if (!receiptReference.trim()) throw new ValidationError('A receipt reference is required');
    await withTenantContext(this.db, tenantId, async (tx) => {
      const [row] = await tx.select({ receipt: regulatorySubmissions.receiptReference }).from(regulatorySubmissions)
        .where(and(eq(regulatorySubmissions.tenantId, tenantId as Uuid), eq(regulatorySubmissions.id, submissionId as Uuid)));
      if (!row) throw new NotFoundError('RegulatorySubmission', submissionId);
      if (row.receipt) throw new ConflictError('This submission\'s receipt is already recorded');
      await tx.update(regulatorySubmissions).set({ receiptReference: receiptReference.trim(), receiptRecordedAt: clockNow(), receiptRecordedBy: actorId })
        .where(eq(regulatorySubmissions.id, submissionId as Uuid));
    });
  }

  /** BP-07-008 (BL-294): what a validation issue turned out to be, who owns it, and a note. */
  async disposeIssue(tenantId: string, issueId: string, input: { dispositionCode: string; note?: string; ownerRoleCode?: string }, actorId: string): Promise<void> {
    if (!(ISSUE_DISPOSITIONS as readonly string[]).includes(input.dispositionCode)) throw new ValidationError(`Unknown disposition '${input.dispositionCode}'`);
    if (input.dispositionCode === 'valid-exception' && !input.note?.trim()) throw new ValidationError('Say why the data is correct as it is: a valid exception needs a note');
    await withTenantContext(this.db, tenantId, async (tx) => {
      const [row] = await tx.update(regulatoryValidationIssues).set({
        dispositionCode: input.dispositionCode, dispositionNote: input.note?.trim() || null, ownerRoleCode: input.ownerRoleCode ?? null,
        disposedBy: actorId, disposedAt: clockNow(),
      }).where(and(eq(regulatoryValidationIssues.tenantId, tenantId as Uuid), eq(regulatoryValidationIssues.id, issueId as Uuid)))
        .returning({ id: regulatoryValidationIssues.id });
      if (!row) throw new NotFoundError('RegulatoryValidationIssue', issueId);
    });
  }

  async #snapshot(tenantId: string, collectionSnapshotId: string): Promise<typeof collectionSnapshots.$inferSelect> {
    const [row] = await withTenantContext(this.db, tenantId, (tx) => tx.select().from(collectionSnapshots).where(and(
      eq(collectionSnapshots.tenantId, tenantId as Uuid), eq(collectionSnapshots.id, collectionSnapshotId as Uuid),
    )));
    if (!row) throw new NotFoundError('CollectionSnapshot', collectionSnapshotId);
    return row;
  }

  /** Lists regulatory collections, optionally filtered by regulator and/or academic year. */
  async listCollections(tenantId: string, opts: { regulatorCode?: string; academicYear?: string } = {}): Promise<RegulatoryCollectionDto[]> {
    const rows = await withTenantContext(this.db, tenantId, async (tx) =>
      tx.select().from(regulatoryCollections).where(and(
        eq(regulatoryCollections.tenantId, tenantId as Uuid),
        ...(opts.regulatorCode ? [eq(regulatoryCollections.regulatorCode, opts.regulatorCode)] : []),
        ...(opts.academicYear  ? [eq(regulatoryCollections.academicYear,  opts.academicYear)]  : []),
      )).orderBy(desc(regulatoryCollections.createdAt)),
    );
    return rows.map((row) => ({
      regulatoryCollectionId: row.id,
      regulatorCode:          row.regulatorCode,
      collectionTypeCode:     row.collectionTypeCode,
      academicYear:           row.academicYear,
      statusCode:             row.statusCode,
      createdAt:              row.createdAt,
      createdBy:              row.createdBy,
      specificationVersion:   row.specificationVersion,
      referencePeriodStart:   row.referencePeriodStart,
      referencePeriodEnd:     row.referencePeriodEnd,
      providerUkprn:          row.providerUkprn,
      submissionDeadline:     row.submissionDeadline,
    }));
  }

  async #ensureCollectionExists(tenantId: string, regulatoryCollectionId: string): Promise<typeof regulatoryCollections.$inferSelect> {
    const rows = await withTenantContext(this.db, tenantId, async (tx) =>
      tx.select().from(regulatoryCollections).where(and(
        eq(regulatoryCollections.id,       regulatoryCollectionId as Uuid),
        eq(regulatoryCollections.tenantId, tenantId               as Uuid),
      )).limit(1),
    );
    const collection = rows[0];
    if (!collection) throw new NotFoundError('RegulatoryCollection', regulatoryCollectionId);
    return collection;
  }
}
