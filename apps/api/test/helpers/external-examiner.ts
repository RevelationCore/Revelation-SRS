import { expect } from 'vitest';

import type { TestApp } from './test-app.js';

/**
 * BL-266: a board's external-examiner sign-off is the appointed examiner's
 * own act. For tests that need a signed-off board: appoint an examiner to
 * the board for a long term, and sign off as them. Returns the examiner's
 * person id and token.
 */
export async function signOffAsExternalExaminer(
  ctx: TestApp,
  examBoardId: string,
  opts: { statusCode?: 'signed-off' | 'qualified' | 'withheld'; reason?: string; commentary?: string } = {},
): Promise<{ examinerPersonId: string; examinerJwt: string; appointmentId: string }> {
  const staff = await ctx.makeJwt();
  const inject = async (url: string, token: string, payload: Record<string, unknown>) => {
    const res = await ctx.app.inject({ method: 'POST', url: `/api/v1${url}`, headers: { authorization: `Bearer ${token}` }, payload });
    expect(res.statusCode, `POST ${url}: ${res.body}`).toBeLessThan(300);
    return res.json<Record<string, string>>();
  };
  const { personId: examinerPersonId } = await inject('/students', staff, { legalFirstName: 'External', legalFamilyName: 'Examiner' });
  const { appointmentId } = await inject('/external-examiner-appointments', staff, {
    examinerPersonId, homeInstitution: 'University of Elsewhere', termStart: '2000-01-01', termEnd: '2099-12-31', examBoardIds: [examBoardId],
  });
  const examinerJwt = await ctx.makeJwt({ sub: `external-${examinerPersonId!}`, roles: ['external-examiner'], srsPersonId: examinerPersonId! });
  await inject(`/exam-boards/${examBoardId}/external-examiner-signoff`, examinerJwt, { commentary: opts.commentary ?? 'Approved', ...opts });
  return { examinerPersonId: examinerPersonId!, examinerJwt, appointmentId: appointmentId! };
}
