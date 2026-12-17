import { type FormEvent, useCallback, useEffect, useState } from 'react';
import { RuleVersionsPanel } from '../components/RuleVersionsPanel.js';
import {
  Card, CardHeader, CardBody, Button, Input, Select, LabelledField, Badge, Spinner, Table, TableHead, TableHeaderCell, TableBody, TableRow, TableCell, CodeLabel, useCodes,
} from '@revelation-srs/ui';

import { ApiError } from '../api/client.js';
import { type ProgressionDecision, type ProgressionEvidence, evaluateProgression, getProgressionEvidence, listProgressionHistory, recordProgressionDiscretion } from '../api/awards.js';
import { ENROLMENT_RULES } from '../api/academicExceptions.js';

function message(err: unknown, fallback: string): string {
  return err instanceof ApiError ? (err.detail ?? err.message) : fallback;
}

const ruleLabel = (code: string) => ENROLMENT_RULES.find((r) => r.code === code)?.label ?? code;

/**
 * Progression (BP-06-001; D-3): the current decision for each year with how
 * it was reached, and the history. The registry runs an evaluation on the
 * board's behalf; the board ratifies, which locks the decision.
 */
export function ProgressionSection({ enrolmentId, canRun, canDecide = false }: { enrolmentId: string; canRun: boolean; canDecide?: boolean }) {
  const exceptionTypes = useCodes('rule_exception', 'exception_type_code');
  const [decisions, setDecisions] = useState<ProgressionDecision[] | null>(null);
  const [evidence, setEvidence] = useState<Record<string, ProgressionEvidence | null>>({});
  const [error, setError] = useState('');
  const [actionError, setActionError] = useState('');
  const [year, setYear] = useState('');

  const load = useCallback(async () => {
    try {
      const history = await listProgressionHistory(enrolmentId);
      setDecisions(history);
      const current = history.filter((d) => d.recordedUntil === null);
      const found = await Promise.all(current.map((d) => getProgressionEvidence(d.progressionDecisionId).catch(() => null)));
      setEvidence(Object.fromEntries(current.map((d, i) => [d.progressionDecisionId, found[i] ?? null])));
    } catch (err) { setError(message(err, 'Failed to load progression')); }
  }, [enrolmentId]);
  useEffect(() => { void load(); }, [load]);

  async function run(e: FormEvent) {
    e.preventDefault();
    setActionError('');
    try { await evaluateProgression(enrolmentId, year.trim()); setYear(''); await load(); } catch (err) { setActionError(message(err, 'The evaluation failed')); }
  }

  if (error) return <p className="text-sm text-danger-600" role="alert">{error}</p>;
  if (!decisions) return <div className="flex justify-center py-8"><Spinner /></div>;
  const current = decisions.filter((d) => d.recordedUntil === null).sort((a, b) => b.academicYear.localeCompare(a.academicYear));
  const lockedYears = new Set(current.filter((d) => d.locked).map((d) => d.academicYear));

  return (
    <Card>
      <CardHeader title="Progression" description="The decision for each year and how it was reached. A ratified decision is locked; change it through a correction case." />
      <CardBody>
        <div className="flex flex-col gap-4">
          {actionError && <p className="text-sm text-danger-600" role="alert">{actionError}</p>}
          {current.length === 0 ? <p className="text-sm text-neutral-600">No progression decision yet.</p> : current.map((d) => {
            const ev = evidence[d.progressionDecisionId];
            return (
              <div key={d.progressionDecisionId} className="rounded border border-neutral-200 p-3">
                <div className="flex flex-wrap items-center gap-3">
                  <span className="text-sm font-medium">{d.academicYear} (year {d.yearOfStudy})</span>
                  <Badge value={d.decisionCode === 'progress' ? 'approved' : 'pending'} label={d.decisionCode} />
                  {d.locked && <Badge value="ratified" label="Ratified, locked" />}
                </div>
                {d.discretion && (
                  <p className="mt-2 text-sm text-neutral-700">
                    The board decided this instead of the calculated <CodeLabel entity="progression_decision" field="decision_code" code={d.calculatedDecisionCode} />{' '}
                    (<CodeLabel entity="progression_decision" field="discretion_type_code" code={d.discretion.typeCode} />): {d.discretion.reason}
                    <span className="text-xs text-neutral-500"> Recorded by {d.discretion.decidedBy}, {new Date(d.discretion.decidedAt).toLocaleString('en-GB')}.</span>
                  </p>
                )}
                {canDecide && !d.locked && <DiscretionForm decision={d} onDone={load} />}
                {ev && (
                  <dl className="mt-2 grid grid-cols-2 gap-x-6 gap-y-1 text-sm md:grid-cols-4">
                    <div><dt className="text-xs text-neutral-500">Credits earned</dt><dd>{ev.earnedCredits} of {ev.requiredCredits} required</dd></div>
                    <div><dt className="text-xs text-neutral-500">Compensated</dt><dd>{ev.compensationCredits} (limit {ev.compensationCreditLimit})</dd></div>
                    <div><dt className="text-xs text-neutral-500">Unresolved</dt><dd>{ev.unresolvedCredits}</dd></div>
                    <div><dt className="text-xs text-neutral-500">Recognised credit</dt><dd>{ev.recognisedCredits}</dd></div>
                    {ev.minimumModulePasses !== null && (
                      <div><dt className="text-xs text-neutral-500">Modules passed</dt><dd>{ev.modulesPassed ?? '?'} of {ev.minimumModulePasses} required</dd></div>
                    )}
                    {ev.appliedExceptions.length > 0 && (
                      <div className="col-span-2 md:col-span-4">
                        <dt className="text-xs text-neutral-500">Rule exceptions applied</dt>
                        <dd>{ev.appliedExceptions.map((x) => `${ruleLabel(x.ruleCode)} (${exceptionTypes.label(x.exceptionTypeCode)})`).join('; ')}</dd>
                      </div>
                    )}
                  </dl>
                )}
                {ev && <RuleVersionsPanel ruleVersions={ev.ruleVersions ?? []} />}
              </div>
            );
          })}

          {decisions.length > current.length && (
            <details>
              <summary className="cursor-pointer text-sm text-primary-600">Earlier evaluations ({decisions.length - current.length})</summary>
              <Table>
                <TableHead><tr><TableHeaderCell>Year</TableHeaderCell><TableHeaderCell>Decision</TableHeaderCell><TableHeaderCell>Superseded</TableHeaderCell></tr></TableHead>
                <TableBody>
                  {decisions.filter((d) => d.recordedUntil !== null).map((d) => (
                    <TableRow key={`${d.progressionDecisionId}-${d.recordedUntil}`}>
                      <TableCell>{d.academicYear}</TableCell>
                      <TableCell><CodeLabel entity="progression_decision" field="decision_code" code={d.decisionCode} /></TableCell>
                      <TableCell className="text-xs">{d.recordedUntil ? new Date(d.recordedUntil).toLocaleString('en-GB') : ''}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </details>
          )}

          {canRun && (
            <form className="flex flex-wrap items-end gap-3" onSubmit={(e) => void run(e)}>
              <LabelledField label="Academic year" htmlFor="progression-year" hint="e.g. 2026-27">
                <Input id="progression-year" value={year} onChange={(e) => setYear(e.target.value)} placeholder="YYYY-YY" />
              </LabelledField>
              <Button type="submit" disabled={!/^\d{4}-\d{2}$/.test(year.trim()) || lockedYears.has(year.trim())}>Run progression</Button>
              {lockedYears.has(year.trim()) && <span className="text-sm text-neutral-600">That year is ratified and locked.</span>}
            </form>
          )}
        </div>
      </CardBody>
    </Card>
  );
}

/**
 * BP-06 pre-review G2 (BL-278): the board decides an outcome other than the
 * calculated one, with the kind of discretion and its reason, before it
 * ratifies. Choosing the calculated outcome removes the discretion.
 */
function DiscretionForm({ decision, onDone }: { decision: ProgressionDecision; onDone: () => Promise<void> }) {
  const outcomes = useCodes('progression_decision', 'decision_code');
  const types = useCodes('progression_decision', 'discretion_type_code');
  const [open, setOpen] = useState(false);
  const [outcome, setOutcome] = useState(decision.decisionCode);
  const [typeCode, setTypeCode] = useState('');
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const id = `discretion-${decision.progressionDecisionId}`;
  const differs = outcome !== decision.calculatedDecisionCode;
  // The kind recorded for a change made by a post-ratification case is not the board's to choose.
  const boardTypes = types.options.filter((t) => t.code !== 'post-ratification-correction');

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError('');
    setSaving(true);
    try {
      await recordProgressionDiscretion(decision.progressionDecisionId, differs
        ? { decisionCode: outcome, discretionTypeCode: typeCode, reason: reason.trim() }
        : { decisionCode: outcome });
      setOpen(false);
      await onDone();
    } catch (err) {
      setError(message(err, 'The decision was not recorded'));
    } finally {
      setSaving(false);
    }
  }

  if (!open) {
    return <Button className="mt-2" size="sm" variant="ghost" onClick={() => setOpen(true)}>Record the board’s decision</Button>;
  }
  return (
    <form className="mt-3 flex flex-col gap-3 rounded bg-neutral-50 p-3" onSubmit={(e) => void submit(e)} aria-label={`The board’s decision for ${decision.academicYear}`}>
      <p className="text-sm text-neutral-700">
        Calculated: <CodeLabel entity="progression_decision" field="decision_code" code={decision.calculatedDecisionCode} />.
        A different decision needs the kind of discretion and the board’s reason. Do not include medical or other sensitive detail.
      </p>
      <LabelledField label="Decision" htmlFor={`${id}-outcome`} required>
        <Select id={`${id}-outcome`} value={outcome} onChange={(e) => setOutcome(e.target.value)}>
          {outcomes.options.map((o) => <option key={o.code} value={o.code}>{o.displayLabel}</option>)}
        </Select>
      </LabelledField>
      {differs && (
        <>
          <LabelledField label="Kind of discretion" htmlFor={`${id}-type`} required>
            <Select id={`${id}-type`} value={typeCode} onChange={(e) => setTypeCode(e.target.value)}>
              <option value="">Choose…</option>
              {boardTypes.map((t) => <option key={t.code} value={t.code}>{t.displayLabel}</option>)}
            </Select>
          </LabelledField>
          <LabelledField label="The board’s reason" htmlFor={`${id}-reason`} required>
            <textarea id={`${id}-reason`} className="w-full rounded border border-neutral-300 p-2 text-sm" rows={3} maxLength={2000}
              value={reason} onChange={(e) => setReason(e.target.value)} />
          </LabelledField>
        </>
      )}
      {error && <p className="text-sm text-danger-600" role="alert">{error}</p>}
      <div className="flex gap-2">
        <Button type="submit" disabled={saving || (differs && (!typeCode || !reason.trim()))}>{saving ? 'Saving…' : 'Record decision'}</Button>
        <Button type="button" variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>
      </div>
    </form>
  );
}
