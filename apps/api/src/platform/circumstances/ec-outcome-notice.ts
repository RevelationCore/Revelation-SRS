/**
 * BL-252 (SME-72 item 5 (c)): the decision part of the notice a student gets
 * when an EC outcome is upheld. The review route, support and ombudsman
 * paragraphs are added by the decision-notice service.
 *
 * What is never in a notice: the proposal's internal reason, the decision
 * reason, the wellbeing service's rationale, evidence reviews, evidence and
 * names (ADR-028 item 9). This module is given none of them.
 */

export interface EcOutcomeFacts {
  outcomeCode: string;
  /** The outcome's display label, in the institution's wording. */
  outcomeLabel: string;
  /** The module the claim covers, or null for a claim across the enrolment. */
  covers: string | null;
  /** Written by the decider for the student; required on every proposal. */
  studentReason: string | null;
  /** Sponsored on a Student visa (only asked for a deferral). */
  sponsored: boolean;
}

/** One fixed line per outcome: what it means for the student's marks and deadlines. */
const OUTCOME_LINE: Record<string, string> = {
  'defer':     'You will be assessed at the next opportunity, as if for the first time.',
  'first-sit': 'Your next attempt will be treated as a first attempt, and its mark will not be capped.',
  'extension': 'Your deadline is extended: the board of examiners will confirm dates.',
  'condone':   'The board of examiners will take your circumstances into account when deciding your results.',
  'no-action': 'Your marks and deadlines are unchanged.',
};

export function ecOutcomeNotice(f: EcOutcomeFacts): { title: string; body: string } {
  const title = f.outcomeCode === 'no-action'
    ? 'Your exceptional circumstances claim has not been upheld'
    : 'A decision has been made on your exceptional circumstances claim';
  const parts = [
    `Outcome: ${f.outcomeLabel}.`,
    `This applies to ${f.covers ?? 'the assessments in your claim'}.`,
    ...(f.studentReason ? [`Reason: ${f.studentReason}`] : []),
    [
      OUTCOME_LINE[f.outcomeCode] ?? 'The board of examiners will confirm what this means for your assessments.',
      ...(f.outcomeCode === 'defer' && f.sponsored
        ? ['Your course end date may change, which may affect your Student visa. Contact the international student advice service.']
        : []),
    ].join('\n'),
  ];
  return { title, body: parts.join('\n\n') };
}
