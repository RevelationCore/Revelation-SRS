/**
 * BL-223 (SME-72 item 5): the wording of a status-case decision notice.
 */
import { describe, expect, it } from 'vitest';

import { decisionKindPhrase, nonRegistrationNotice, statusCaseNotice, type StatusNoticeFacts } from '../src/platform/status-cases/status-case-notice.js';

const base: StatusNoticeFacts = {
  caseType: 'transfer', outcome: 'approved', initiatedBy: 'student', programmeTitle: 'BSc Physics', studentReason: null, reasonCategoryLabel: 'Health',
  effectiveDate: '2027-01-11', returnDate: null, transfer: { programmeTitle: null, modeLabel: 'Part-time', intensityPercent: 50 },
  conditions: [], slcFunded: false, sponsored: false, withdrawnGraceDays: 45,
};

describe('status-case notice wording', () => {
  it('names a transfer by what it changes, and says what applies from the date', () => {
    const n = statusCaseNotice(base);
    expect(n.title).toBe('Your request to change your mode of study and change your study intensity has been approved');
    expect(n.body).toContain('From that date, your mode of study: Part-time; study intensity: 50%.');
    // A student's own request ground is not shown as the reason.
    expect(n.body).not.toContain('Health');
    expect(decisionKindPhrase(base)).toBe('your request to change your mode of study and change your study intensity');
  });

  it('gives the funding, visa and account lines for an approved withdrawal, and conditions with their dates', () => {
    const n = statusCaseNotice({ ...base, caseType: 'withdrawal', transfer: null, slcFunded: true, sponsored: true, conditions: [{ description: 'Return your library books', dueDate: '2027-02-01' }] });
    expect(n.body).toContain('Student Finance will be told');
    expect(n.body).toContain('UK Visas and Immigration');
    expect(n.body).toContain('for 45 days after the date this takes effect');
    expect(n.body).toContain('- Return your library books (by 1 February 2027)');
  });

  it('a refusal has no dates, conditions or consequences beyond "continue as before"', () => {
    const n = statusCaseNotice({ ...base, caseType: 'interruption', outcome: 'rejected', studentReason: 'We need medical evidence first.', slcFunded: true, transfer: null });
    expect(n.body).toContain('Reason: We need medical evidence first.');
    expect(n.body).toContain('Your studies continue as before.');
    expect(n.body).not.toContain('Student Finance');
    expect(n.body).not.toContain('takes effect');
  });

  it('a non-registration withdrawal that rests on the student\'s written statement says so instead of the contact dates', () => {
    const n = nonRegistrationNotice({ programmeTitle: null, effectiveDate: '2026-06-01', slcFunded: false, sponsored: false, withdrawnGraceDays: 30,
      academicYear: '2026-27', periodClosesAt: '2026-06-01', contactDates: [], writtenStatementDate: '2026-06-04' });
    expect(n.title).toBe('You have been withdrawn from your programme');
    expect(n.body).toContain('you told us in writing on 4 June 2026 that you would not be continuing');
    expect(n.body).not.toContain('we contacted you');
  });
});
