import { and, desc, eq, isNotNull } from 'drizzle-orm';
import {
  examBoardDataPacks,
  examBoardDecisions,
  examBoards,
  ratificationRecords,
  resultPublications,
  type Db,
} from '@revelation-srs/db';

import { deterministicId } from '../generators/ids.js';

import { batchInsert } from './batch.js';

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Publishes every ratified board's results to students, as the registry would
 * the day after ratification (BL-470): students read a result only through a
 * published result_publication. Each ratified board with a data pack gets a
 * ratify decision on that pack (kept if the scenario recorded one), a
 * ratification record by someone other than the decider, and a published
 * publication. Idempotent; a board with no pack is left unpublished.
 */
export async function publishRatifiedBoards(db: Db, tenantId: string): Promise<void> {
  const boards = await db.select({ id: examBoards.id, ratifiedAt: examBoards.ratifiedAt, ratifiedDataPackId: examBoards.ratifiedDataPackId })
    .from(examBoards)
    .where(and(eq(examBoards.tenantId, tenantId), isNotNull(examBoards.ratifiedAt)));

  for (const board of boards) {
    const ratifiedAt = board.ratifiedAt!;
    const [pack] = await db.select({ id: examBoardDataPacks.id, packHash: examBoardDataPacks.packHash })
      .from(examBoardDataPacks)
      .where(and(
        eq(examBoardDataPacks.tenantId, tenantId),
        eq(examBoardDataPacks.examBoardId, board.id),
        ...(board.ratifiedDataPackId ? [eq(examBoardDataPacks.id, board.ratifiedDataPackId)] : []),
      ))
      .orderBy(desc(examBoardDataPacks.packVersion))
      .limit(1);
    if (!pack) continue;

    const [existing] = await db.select({ id: examBoardDecisions.id })
      .from(examBoardDecisions)
      .where(and(
        eq(examBoardDecisions.tenantId, tenantId),
        eq(examBoardDecisions.dataPackId, pack.id),
        eq(examBoardDecisions.decisionTypeCode, 'ratify'),
      ))
      .limit(1);
    const decisionId = existing?.id ?? deterministicId('board-decision', tenantId, board.id);
    if (!existing) {
      await batchInsert(db, examBoardDecisions, [{
        id: decisionId, tenantId, examBoardId: board.id, dataPackId: pack.id, decisionTypeCode: 'ratify',
        decidedBy: `demo-chair-${board.id}`, decidedAt: ratifiedAt, rationale: 'Results confirmed by the board', packHash: pack.packHash,
      }]);
    }

    const recordId = deterministicId('ratification-record', tenantId, board.id);
    await batchInsert(db, ratificationRecords, [{
      id: recordId, tenantId, examBoardDecisionId: decisionId, examBoardId: board.id, ratifiedAt, ratifiedBy: `demo-ratifier-${board.id}`,
    }]);
    await batchInsert(db, resultPublications, [{
      id: deterministicId('result-publication', tenantId, board.id), tenantId, ratificationRecordId: recordId,
      statusCode: 'published', publishedAt: new Date(ratifiedAt.getTime() + DAY_MS), publishedBy: 'demo-registry',
    }]);
  }
}
