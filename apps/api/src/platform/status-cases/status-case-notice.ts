/**
 * BL-223 (SME-72 item 5): the decision part of the notice a student gets when
 * a status case is decided, and of the notice that a withdrawal for not
 * registering has been approved. The review route, support and ombudsman
 * paragraphs are added by the decision-notice service.
 *
 * What is never in a notice: the staff reason (decision_reason), assessment
 * advice, the names of the proposer, decider or assessors, and evidence. This
 * module is given none of them, so it cannot put them in.
 */

export type NoticeCaseType = 'interruption' | 'suspension' | 'return' | 'withdrawal' | 'transfer' | 'reinstatement';

export interface StatusNoticeFacts {
  caseType: NoticeCaseType;
  outcome: 'approved' | 'rejected';
  initiatedBy: 'student' | 'institution';
  programmeTitle: string | null;
  /** Written by the decider for the student; null gives the default sentence on an approval. */
  studentReason: string | null;
  /** For an institution-initiated case, the reason category's display label. */
  reasonCategoryLabel: string | null;
  effectiveDate: string | null;
  returnDate: string | null;
  transfer: { programmeTitle: string | null; modeLabel: string | null; intensityPercent: number | null } | null;
  conditions: Array<{ description: string; dueDate: string | null }>;
  slcFunded: boolean;
  sponsored: boolean;
  /** For a withdrawal: how long the account stays in limited form (access.graceDays.withdrawn). */
  withdrawnGraceDays: number;
}

export interface NonRegistrationNoticeFacts {
  academicYear: string;
  periodClosesAt: string;
  /** Dates (YYYY-MM-DD) of the contact attempts counted for the decision. */
  contactDates: string[];
  /** When the student said in writing they would not continue, if they did. */
  writtenStatementDate: string | null;
}

export const DEFAULT_APPROVAL_REASON = 'Your request has been approved as you asked.';

export const formatNoticeDate = (iso: string) => new Date(`${iso}T12:00:00Z`)
  .toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

const listOf = (items: string[]) => items.length <= 1 ? items.join('')
  : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;

/** What the change is, in plain words, from the student's side or the institution's. */
function changePhrase(f: Pick<StatusNoticeFacts, 'caseType' | 'initiatedBy' | 'transfer'>): string {
  const byUs = f.initiatedBy === 'institution';
  switch (f.caseType) {
    case 'interruption': return 'interrupt your studies';
    case 'suspension':   return 'suspend your studies';
    case 'return':       return byUs ? 'return you to your studies' : 'return to your studies';
    case 'withdrawal':   return byUs ? 'withdraw you from your studies' : 'withdraw from your studies';
    // F11 (BL-222): always the institution's, after an appeal, complaint or correction.
    case 'reinstatement': return 'reinstate you on your programme, reversing your withdrawal';
    case 'transfer': {
      const parts: string[] = [];
      if (f.transfer?.programmeTitle) parts.push(byUs ? 'transfer you to another programme' : 'transfer to another programme');
      if (f.transfer?.modeLabel) parts.push('change your mode of study');
      if (f.transfer?.intensityPercent != null) parts.push('change your study intensity');
      return parts.length ? listOf(parts) : 'change your programme or mode of study';
    }
  }
}

/** For the email subject and text: the kind of decision, never its outcome (SME-72 item 6). */
export function decisionKindPhrase(f: Pick<StatusNoticeFacts, 'caseType' | 'initiatedBy' | 'transfer'>): string {
  return f.initiatedBy === 'institution' ? 'your studies' : `your request to ${changePhrase(f)}`;
}

function title(f: StatusNoticeFacts): string {
  const phrase = changePhrase(f);
  if (f.initiatedBy === 'institution') return f.outcome === 'approved' ? `We have decided to ${phrase}` : `We have decided not to ${phrase}`;
  return `Your request to ${phrase} has been ${f.outcome === 'approved' ? 'approved' : 'refused'}`;
}

function consequenceLines(f: Pick<StatusNoticeFacts, 'caseType' | 'slcFunded' | 'sponsored' | 'withdrawnGraceDays'>): string[] {
  const lines: string[] = [];
  if (f.slcFunded) lines.push('Student Finance will be told about this change. Your payments may change, and money already paid may have to be paid back.');
  if (f.sponsored) lines.push('This change may affect your Student visa and may have to be reported to UK Visas and Immigration. Contact the international student advice service before the date it takes effect.');
  lines.push('Your tuition fees may change under the fees policy.');
  if (f.caseType === 'withdrawal') lines.push(`Your account stays open in limited form for ${f.withdrawnGraceDays} days after the date this takes effect, and then it ends.`);
  if (f.caseType === 'suspension') lines.push('Your account stays open in limited form while your studies are suspended.');
  return lines;
}

export function statusCaseNotice(f: StatusNoticeFacts): { title: string; body: string } {
  const heading = title(f);
  const parts: string[] = [];
  parts.push(f.programmeTitle ? `${heading}. Programme: ${f.programmeTitle}.` : `${heading}.`);

  const reason = f.studentReason?.trim() || (f.outcome === 'approved' ? DEFAULT_APPROVAL_REASON : null);
  const reasonLines: string[] = [];
  if (f.initiatedBy === 'institution' && f.reasonCategoryLabel) reasonLines.push(`Reason category: ${f.reasonCategoryLabel}.`);
  if (reason) reasonLines.push(`Reason: ${reason}`);
  if (reasonLines.length) parts.push(reasonLines.join('\n'));

  if (f.outcome === 'rejected') {
    parts.push('Your studies continue as before.');
    return { title: heading, body: parts.join('\n\n') };
  }

  const dates: string[] = [];
  if (f.effectiveDate) dates.push(`This takes effect from ${formatNoticeDate(f.effectiveDate)}.`);
  if (f.caseType === 'interruption' && f.returnDate) dates.push(`You are expected to return on ${formatNoticeDate(f.returnDate)}.`);
  if (f.caseType === 'transfer' && f.transfer) {
    const to: string[] = [];
    if (f.transfer.programmeTitle) to.push(`programme: ${f.transfer.programmeTitle}`);
    if (f.transfer.modeLabel) to.push(`mode of study: ${f.transfer.modeLabel}`);
    if (f.transfer.intensityPercent != null) to.push(`study intensity: ${f.transfer.intensityPercent}%`);
    if (to.length) dates.push(`From that date, your ${to.join('; ')}.`);
  }
  if (dates.length) parts.push(dates.join(' '));

  if (f.conditions.length) {
    parts.push(['Conditions:', ...f.conditions.map((c) => `- ${c.description}${c.dueDate ? ` (by ${formatNoticeDate(c.dueDate)})` : ''}`)].join('\n'));
  }
  parts.push(consequenceLines(f).join('\n'));
  return { title: heading, body: parts.join('\n\n') };
}

/** SME-72 (b): the fixed, non-sensitive notice of a withdrawal for not registering; it goes in full by email. */
export function nonRegistrationNotice(f: Pick<StatusNoticeFacts, 'programmeTitle' | 'effectiveDate' | 'slcFunded' | 'sponsored' | 'withdrawnGraceDays'> & NonRegistrationNoticeFacts): { title: string; body: string; programme: string } {
  const programme = f.programmeTitle ?? 'your programme';
  const heading = `You have been withdrawn from ${programme}`;
  const closes = formatNoticeDate(f.periodClosesAt);
  // The decision may rest on the student's own written statement instead of contact attempts; the sentence says which.
  const reason = f.writtenStatementDate
    ? `You did not register by ${closes}, and you told us in writing on ${formatNoticeDate(f.writtenStatementDate)} that you would not be continuing.`
    : `You did not register by ${closes}, and we did not hear from you after we contacted you on ${listOf(f.contactDates.map(formatNoticeDate))}.`;
  const parts = [
    `${heading} because you did not register for ${f.academicYear}.`,
    `Reason: ${reason}`,
    ...(f.effectiveDate ? [`This takes effect from ${formatNoticeDate(f.effectiveDate)}.`] : []),
    consequenceLines({ caseType: 'withdrawal', slcFunded: f.slcFunded, sponsored: f.sponsored, withdrawnGraceDays: f.withdrawnGraceDays }).join('\n'),
  ];
  return { title: heading, body: parts.join('\n\n'), programme };
}
