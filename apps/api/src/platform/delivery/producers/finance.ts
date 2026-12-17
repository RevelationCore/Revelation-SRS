import { and, desc, eq, lte } from 'drizzle-orm';
import {
  enrolmentCurrent,
  enrolments,
  feeLiabilities,
  type Db,
  withTenantContext,
} from '@revelation-srs/db';

import { academicYearOf } from '../../calendar/academic-year.js';
import { dateInZone, tenantTimeZone } from '../../calendar/day-boundary.js';
import type { DeliveryService } from '../delivery-service.js';

type Uuid = `${string}-${string}-${string}-${string}-${string}`;

export const FINANCE_LIABILITY_FLOW = 'F-SIS-FIN-01';

/** What made Finance's snapshot change. */
export type FinanceChangeKind = 'financial-status' | 'status-change' | 'study-arrangement-change';

export interface FinanceSnapshotChange {
  enrolmentId: string;
  /** Identifies the change; a repeat records nothing new. */
  changeKey: string;
  changeKindCode: FinanceChangeKind;
  /** When the change takes effect; picks the year whose liability it affects. */
  effectiveAt: Date;
  /** The year's liability, when the change is to one year's liability (financial status). */
  liabilityId?: string;
  reasonCode?: string | null;
}

/**
 * F-SIS-FIN-01, BP-02 pre-review F6 (BL-217): the liability snapshot Finance
 * recalculates from. Every change that can alter what a student owes sends
 * it: a year's financial status, and each status change and transfer or
 * change of mode or intensity. The flow is state-sync per liability, so every
 * snapshot carries the whole picture (the liability and the enrolment as it
 * now stands), and a later one can replace an undelivered earlier one
 * without losing anything.
 */
export async function requestFinanceSnapshot(delivery: DeliveryService, db: Db, tenantId: string, change: FinanceSnapshotChange): Promise<void> {
  const timeZone = await tenantTimeZone(db, tenantId);
  const effectiveDate = dateInZone(change.effectiveAt, timeZone);
  const year = academicYearOf(effectiveDate);
  const found = await withTenantContext(db, tenantId, async (tx) => {
    const [enrolment] = await tx.select().from(enrolments)
      .where(and(eq(enrolments.id, change.enrolmentId as Uuid), enrolmentCurrent())).limit(1);
    if (!enrolment) return null;
    // The year the change falls in; failing that, the latest year before it, then the latest year.
    const [liability] = change.liabilityId
      ? await tx.select().from(feeLiabilities).where(eq(feeLiabilities.id, change.liabilityId as Uuid)).limit(1)
      : (await tx.select().from(feeLiabilities)
          .where(and(eq(feeLiabilities.enrolmentId, enrolment.id), lte(feeLiabilities.academicYear, year)))
          .orderBy(desc(feeLiabilities.academicYear)).limit(1)).concat(
        await tx.select().from(feeLiabilities).where(eq(feeLiabilities.enrolmentId, enrolment.id)).orderBy(desc(feeLiabilities.academicYear)).limit(1));
    return liability ? { enrolment, liability } : null;
  });
  // Every enrolment has a fee record from its creation; one without has nothing for Finance to recalculate.
  if (!found) return;
  const { enrolment, liability } = found;

  const what = change.changeKindCode === 'financial-status'
    ? `financial status ${liability.financialStatusCode}${liability.feeStatusCode ? `, fee status ${liability.feeStatusCode}` : ''}`
    : `${change.changeKindCode === 'status-change' ? `status ${enrolment.statusCode}` : `study arrangement ${enrolment.modeOfStudyCode}${enrolment.studyIntensityPercent !== null ? ` ${enrolment.studyIntensityPercent}%` : ''}`} from ${effectiveDate}`;
  await delivery.request(tenantId, {
    flowCode: FINANCE_LIABILITY_FLOW,
    subjectType: 'fee_liability',
    subjectId: liability.id,
    personId: enrolment.personId,
    idempotencyKey: `fin:${change.changeKey}`,
    summary: `${liability.academicYear} liability: ${what}`,
    payload: {
      changeKindCode: change.changeKindCode,
      effectiveDate,
      ...(change.reasonCode ? { reasonCode: change.reasonCode } : {}),
      liabilityId: liability.id, enrolmentId: enrolment.id, personId: enrolment.personId, academicYear: liability.academicYear,
      feeBandCode: liability.feeBandCode, feeStatusCode: liability.feeStatusCode, financialStatusCode: liability.financialStatusCode,
      payerArrangementCode: liability.payerArrangementCode, financeReference: liability.financeReference,
      enrolment: {
        statusCode: enrolment.statusCode,
        programmeId: enrolment.programmeId,
        modeOfStudyCode: enrolment.modeOfStudyCode,
        studyIntensityPercent: enrolment.studyIntensityPercent,
        startDate: enrolment.startDate,
        expectedEndDate: enrolment.expectedEndDate,
        lastAttendanceDate: enrolment.lastAttendanceDate,
        feeBandCode: enrolment.feeBandCode,
        fundingSourceCode: enrolment.fundingSourceCode,
      },
    },
  });
}
