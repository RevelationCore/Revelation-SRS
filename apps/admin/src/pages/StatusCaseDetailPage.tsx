import { type FormEvent, type ReactNode, useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router';
import {
  PageHeader, Card, CardHeader, CardBody, Button, Input, Select, Textarea, LabelledField, Badge, Spinner, StatusNotice, Table, TableHead, TableHeaderCell, TableBody, TableRow, TableCell, CodeLabel, CodeSelect, useCodes,
} from '@revelation-srs/ui';
import { canRecordStatusCaseAdvice, type Permission } from '@revelation-srs/domain';

import { ApiError } from '../api/client.js';
import {
  type StatusCase, type StatusCaseCondition,
  getStatusCase, assessStatusCase, addStatusCaseCondition, regenerateClosureItems, resolveStatusCaseCondition, decideStatusCase, withdrawStatusCase, rescindStatusCase, checkRetrospective, confirmRetrospective,
  type RetrospectiveCheck, type RetrospectiveEffect,
} from '../api/statusCases.js';
import { useAuth } from '../auth/AuthContext.js';
import { userHasAnyPermission } from '../auth/RequirePermission.js';
import { useValueSet } from '../hooks/useValueSet.js';
import { CaseStatusBadge } from './StatusCasesPage.js';

function message(err: unknown, fallback: string): string {
  return err instanceof ApiError ? (err.detail ?? err.message) : fallback;
}

/**
 * One status case: reviewers' advice, conditions, and the registry's
 * decision. Whoever opened the case cannot decide it; a return cannot be
 * approved while the interruption's return conditions are open; a leaver
 * closure cannot be approved while its closure items are open.
 */
export function StatusCaseDetailPage() {
  const creditStatuses = useCodes('recognised_credit', 'status_code');
  const caseTypes = useCodes('student_status_case', 'case_type_code');
  const roleLabels = useCodes('case_deadline', 'owner_role_code');
  const { statusCaseId } = useParams<{ statusCaseId: string }>();
  const { roles, user } = useAuth();
  const [found, setFound] = useState<StatusCase | null>(null);
  const [error, setError] = useState('');
  const [actionError, setActionError] = useState('');

  const load = useCallback(async () => {
    if (!statusCaseId) return;
    try { setFound(await getStatusCase(statusCaseId)); } catch (err) { setError(message(err, 'Failed to load the case')); }
  }, [statusCaseId]);
  useEffect(() => { void load(); }, [load]);

  const act = useCallback(async (run: () => Promise<unknown>): Promise<boolean> => {
    setActionError('');
    try { await run(); await load(); return true; } catch (err) { setActionError(message(err, 'The action failed')); return false; }
  }, [load]);

  if (error) return <p className="text-sm text-danger-600" role="alert">{error}</p>;
  if (!found) return <div className="flex justify-center py-16"><Spinner /></div>;

  const can = (p: Permission) => userHasAnyPermission(roles, [p]);
  const open = found.statusCode === 'requested';
  const subject = found.subject;
  const conditionHolder = can('status-case:write') || can('status-case:decide');

  return (
    <div>
      <PageHeader
        breadcrumbs={[{ label: 'Status cases', to: '/status-cases' }]}
        title={`${caseTypes.label(found.caseTypeCode)}: ${subject?.studentName ?? found.personId}`}
        description={[subject?.studentNumber, subject?.programmeCode].filter(Boolean).join(' · ')}
        actions={<CaseStatusBadge status={found.statusCode} />}
      />
      {actionError && <p className="mb-4 text-sm text-danger-600" role="alert">{actionError}</p>}

      <div className="flex flex-col gap-6">
        <Card>
          <CardHeader title="Request" />
          <CardBody>
            <dl className="grid grid-cols-2 gap-x-6 gap-y-3 text-sm md:grid-cols-3">
              <Fact label="Requested by">{found.initiatedByCode === 'student' ? 'The student' : 'The institution'}</Fact>
              <Fact label="Reason"><CodeLabel entity="student_status_case" field="reason_category_code" code={found.reasonCategoryCode} empty="Not given" /></Fact>
              <Fact label="From">{found.requestedEffectiveDate}</Fact>
              {found.expectedReturnDate && <Fact label="Expected return">{found.expectedReturnDate}</Fact>}
              {found.destinationProgrammeId && <Fact label="Destination programme">{found.destinationProgrammeId}</Fact>}
              {found.destinationModeOfStudyCode && <Fact label="Destination mode"><CodeLabel entity="student_status_case" field="destination_mode_of_study_code" code={found.destinationModeOfStudyCode} /></Fact>}
              {found.destinationStudyIntensityPercent !== null && found.destinationStudyIntensityPercent !== undefined && <Fact label="Destination intensity">{found.destinationStudyIntensityPercent}% of full time</Fact>}
              {found.institutionalOutcomeRef && <Fact label="Authorising outcome">{found.institutionalOutcomeRef}</Fact>}
              <Fact label="Opened">{new Date(found.createdAt).toLocaleString('en-GB')} by {found.createdBy}</Fact>
              {can('student:read:all') && subject?.personId && (
                <Fact label="Student record"><Link to={`/students/${subject.personId}`} className="text-primary-600 hover:underline">Open</Link></Fact>
              )}
            </dl>
            {(found.warnings ?? []).map((w) => (
              <p key={w} className="mt-3 text-xs text-warning-700 bg-warning-50 border border-warning-200 rounded px-3 py-2">{w}</p>
            ))}
            {(found.creditMappings ?? []).length > 0 && (
              <div className="mt-4 text-sm">
                <p className="font-medium">Credit mapped by this transfer</p>
                <ul className="ml-5 list-disc">
                  {found.creditMappings.map((c) => (
                    <li key={c.recognisedCreditId}>{c.sourceDescription}: {c.creditValue} credits ({creditStatuses.label(c.statusCode)})</li>
                  ))}
                </ul>
                <p className="text-xs text-neutral-600">A transfer is decided only once every mapping is approved or rejected, by someone other than its proposer.</p>
              </div>
            )}
            {found.decidedAt && (
              <p className="mt-4 text-sm">
                {found.statusCode === 'approved' ? 'Approved' : found.statusCode === 'rejected' ? 'Rejected' : 'Closed'} by {found.decidedBy} on {new Date(found.decidedAt).toLocaleDateString('en-GB')}: {found.decisionReason}
                {found.approvedEffectiveDate && ` (effective ${found.approvedEffectiveDate}${found.approvedReturnDate ? `, return ${found.approvedReturnDate}` : ''}${found.approvedLastAttendanceDate ? `, last attended ${found.approvedLastAttendanceDate}` : ''}${found.approvedExpectedEndDate ? `, now ends ${found.approvedExpectedEndDate}` : ''})`}
              </p>
            )}
            {found.decidedAt && found.studentReason && (
              <p className="mt-1 text-sm text-neutral-700">Reason given to the student: {found.studentReason}</p>
            )}
            {found.rescindedAt && (
              <p className="mt-2 text-sm">
                Rescinded before it took effect by {found.rescindedBy} on {new Date(found.rescindedAt).toLocaleDateString('en-GB')}: {found.rescindReason}
              </p>
            )}
          </CardBody>
        </Card>

        <Card>
          <CardHeader title="Advice" description="Academic, destination, finance and UKVI compliance reviewers record their advice before the decision." />
          <CardBody>
            {found.assessments.length === 0 ? <p className="text-sm text-neutral-600">No advice recorded yet.</p> : (
              <Table>
                <TableHead><tr><TableHeaderCell>Reviewer</TableHeaderCell><TableHeaderCell>Advice</TableHeaderCell><TableHeaderCell>Note</TableHeaderCell><TableHeaderCell>By</TableHeaderCell></tr></TableHead>
                <TableBody>
                  {found.assessments.map((a) => (
                    <TableRow key={a.assessmentId}>
                      <TableCell><CodeLabel entity="status_case_assessment" field="assessor_role_code" code={a.assessorRoleCode} /></TableCell>
                      <TableCell><Badge value={a.outcomeCode === 'supports' ? 'approved' : a.outcomeCode === 'concerns' ? 'rejected' : 'pending'} label={a.outcomeCode} /></TableCell>
                      <TableCell className="text-sm">{a.note ?? '—'}</TableCell>
                      <TableCell className="text-xs">{a.assessedBy}<div>{new Date(a.assessedAt).toLocaleDateString('en-GB')}</div></TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
            {open && can('status-case:assess') && <AdviceForm userRoles={roles} onSubmit={(body) => act(() => assessStatusCase(found.statusCaseId, body))} />}
          </CardBody>
        </Card>

        {found.outstandingReturnConditions.length > 0 && (
          <Card>
            <CardHeader title="Return conditions still open" description="Set when the interruption was approved. The return can be approved once each is met or waived." />
            <CardBody>
              <ConditionsTable conditions={found.outstandingReturnConditions} canResolve={conditionHolder} act={act} roleLabel={roleLabels.label} />
            </CardBody>
          </Card>
        )}

        <Card>
          <CardHeader title={found.caseTypeCode === 'leaver-closure' ? 'Closure items' : 'Conditions'} />
          <CardBody>
            {found.caseTypeCode === 'leaver-closure' && (
              <p className="text-sm text-neutral-600 mb-3">
                {found.openedAutomatically ? 'Opened automatically when the enrolment ended. ' : ''}
                Items marked generated come from the record: funding, sponsorship, fees, open appeals or corrections, a pending award, final documents and hand-offs to other systems.
              </p>
            )}
            {found.conditions.length === 0 ? <p className="text-sm text-neutral-600">None.</p> : <ConditionsTable conditions={found.conditions} canResolve={conditionHolder} act={act} roleLabel={roleLabels.label} />}
            {open && conditionHolder && found.caseTypeCode === 'leaver-closure' && (
              <Button className="mt-3" variant="secondary" size="sm" onClick={() => void act(() => regenerateClosureItems(found.statusCaseId))}>Check the record for new items</Button>
            )}
            {open && conditionHolder && <ConditionForm onSubmit={(body) => act(() => addStatusCaseCondition(found.statusCaseId, body))} />}
          </CardBody>
        </Card>

        {open && found.retrospectiveProposal && (
          <Card>
            <CardHeader
              title="Waiting for a second decider"
              description={`Approval dated ${found.retrospectiveProposal.effectiveDate}, ${found.retrospectiveProposal.daysBack} days ago, which is beyond this institution's ${found.retrospectiveProposal.limitDays}-day limit for back-dated changes. Someone other than the proposer and the person who opened the case must confirm it before the enrolment changes. This institution has set who may confirm (statusCase.retrospectiveConfirmerRoles): ${found.retrospectiveConfirmerRoles.map((r) => roleLabels.label(r)).join(', ')}.`}
            />
            <CardBody>
              <dl className="grid grid-cols-1 gap-3 text-sm md:grid-cols-3">
                <Fact label="Proposed by">{found.retrospectiveProposedBy}{found.retrospectiveProposedAt ? ` on ${new Date(found.retrospectiveProposedAt).toLocaleDateString('en-GB')}` : ''}</Fact>
                <Fact label="Reason for the earlier date">{found.retrospectiveReasonCode ? <CodeLabel entity="student_status_case" field="retrospective_reason_code" code={found.retrospectiveReasonCode} /> : '—'}</Fact>
                <Fact label="Decision reason">{found.retrospectiveProposal.decisionReason}</Fact>
              </dl>
              <EffectNotes effect={found.retrospectiveProposal.effect} />
              {roles.some((r) => found.retrospectiveConfirmerRoles.includes(r)) && (found.retrospectiveProposedBy === user?.sub || found.createdBy === user?.sub
                ? <StatusNotice>You proposed this approval or opened the case, so someone else must confirm it.</StatusNotice>
                : <div className="mt-3"><Button onClick={() => void act(() => confirmRetrospective(found.statusCaseId))}>Confirm approval</Button></div>)}
            </CardBody>
          </Card>
        )}
        {open && can('status-case:decide') && (
          found.createdBy === user?.sub
            ? <StatusNotice>You opened this case, so someone else must decide it.</StatusNotice>
            : <DecisionCard found={found} onSubmit={(body) => act(() => decideStatusCase(found.statusCaseId, body))} />
        )}
        {found.statusCode === 'approved' && found.caseTypeCode !== 'leaver-closure' && can('status-case:decide')
          && found.approvedEffectiveDate !== null && found.approvedEffectiveDate > new Date().toISOString().slice(0, 10) && (
          <RescindCard effectiveDate={found.approvedEffectiveDate} onSubmit={(reason) => act(() => rescindStatusCase(found.statusCaseId, reason))} />
        )}
        {open && can('status-case:write') && (
          <div><Button variant="secondary" size="sm" onClick={() => void act(() => withdrawStatusCase(found.statusCaseId))}>Close case without a decision</Button></div>
        )}
      </div>
    </div>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return <div><dt className="text-xs text-neutral-500">{label}</dt><dd className="mt-0.5">{children}</dd></div>;
}

function AdviceForm({ userRoles, onSubmit }: { userRoles: readonly string[]; onSubmit: (body: { assessorRoleCode: string; outcomeCode: string; note?: string }) => Promise<boolean> }) {
  // BL-220: offer only the assessor codes this user's roles may advise as.
  const roles = useValueSet('status_case_assessment', 'assessor_role_code').members
    .filter((m) => canRecordStatusCaseAdvice(userRoles, m.code));
  const { members: outcomes } = useValueSet('status_case_assessment', 'outcome_code');
  const [role, setRole] = useState('');
  const [outcome, setOutcome] = useState('');
  const [note, setNote] = useState('');
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (await onSubmit({ assessorRoleCode: role, outcomeCode: outcome, ...(note.trim() ? { note: note.trim() } : {}) })) { setRole(''); setOutcome(''); setNote(''); }
  }
  return (
    <form className="mt-4 grid grid-cols-1 gap-3 items-end md:grid-cols-4" onSubmit={(e) => void submit(e)}>
      <LabelledField label="Advising as" htmlFor="advice-role" required>
        <Select id="advice-role" value={role} onChange={(e) => setRole(e.target.value)}>
          <option value="">Choose…</option>
          {roles.map((m) => <option key={m.code} value={m.code}>{m.displayLabel}</option>)}
        </Select>
      </LabelledField>
      <LabelledField label="Advice" htmlFor="advice-outcome" required>
        <Select id="advice-outcome" value={outcome} onChange={(e) => setOutcome(e.target.value)}>
          <option value="">Choose…</option>
          {outcomes.map((m) => <option key={m.code} value={m.code}>{m.displayLabel}</option>)}
        </Select>
      </LabelledField>
      <LabelledField label="Note" htmlFor="advice-note">
        <Input id="advice-note" value={note} onChange={(e) => setNote(e.target.value)} />
      </LabelledField>
      <Button type="submit" disabled={!role || !outcome}>Record advice</Button>
    </form>
  );
}

function ConditionsTable({ conditions, canResolve, act, roleLabel }: {
  conditions: StatusCaseCondition[]; canResolve: boolean; act: (run: () => Promise<unknown>) => Promise<boolean>; roleLabel: (code: string) => string;
}) {
  return (
    <Table>
      <TableHead><tr><TableHeaderCell>Condition</TableHeaderCell><TableHeaderCell>Due</TableHeaderCell><TableHeaderCell>Status</TableHeaderCell><TableHeaderCell><span className="sr-only">Resolve</span></TableHeaderCell></tr></TableHead>
      <TableBody>
        {conditions.map((c) => (
          <TableRow key={c.conditionId}>
            <TableCell>
              {c.description}
              <div className="text-xs text-neutral-500">
                <CodeLabel entity="status_case_condition" field="condition_type_code" code={c.conditionTypeCode} />
                {c.ownerRoleCode && <> · Owner: {roleLabel(c.ownerRoleCode)}</>}
                {c.sourceCode === 'generated' && <> · Generated</>}
              </div>
            </TableCell>
            <TableCell className="text-sm">{c.dueDate ?? '—'}</TableCell>
            <TableCell>
              <Badge value={c.statusCode === 'open' ? 'pending' : 'approved'} label={c.statusCode} />
              {c.resolutionNote && <div className="text-xs text-neutral-500">{c.resolutionNote}</div>}
            </TableCell>
            <TableCell className="text-right">
              {c.statusCode === 'open' && canResolve && <ResolveControl condition={c} onResolve={(body) => act(() => resolveStatusCaseCondition(c.conditionId, body))} />}
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

function ResolveControl({ condition, onResolve }: { condition: StatusCaseCondition; onResolve: (body: { statusCode: 'met' | 'waived'; note?: string; evidenceRef?: string }) => Promise<boolean> }) {
  const [openForm, setOpenForm] = useState(false);
  const [status, setStatus] = useState<'met' | 'waived'>('met');
  const [note, setNote] = useState('');
  const [evidence, setEvidence] = useState('');
  const id = `resolve-${condition.conditionId}`;
  if (!openForm) return <Button size="sm" variant="secondary" onClick={() => setOpenForm(true)}>Resolve<span className="sr-only"> {condition.description}</span></Button>;
  return (
    <form className="inline-flex flex-col items-end gap-2" onSubmit={(e) => {
      e.preventDefault();
      void onResolve({ statusCode: status, ...(note.trim() ? { note: note.trim() } : {}), ...(evidence.trim() ? { evidenceRef: evidence.trim() } : {}) }).then((ok) => { if (ok) setOpenForm(false); });
    }}>
      <LabelledField label="Outcome" htmlFor={`${id}-status`}>
        <CodeSelect entity="status_case_condition" field="status_code" id={`${id}-status`} value={status} onChange={(v) => setStatus(v as 'met' | 'waived')} only={['met', 'waived']} />
      </LabelledField>
      <LabelledField label="Evidence reference" htmlFor={`${id}-evidence`}><Input id={`${id}-evidence`} value={evidence} onChange={(e) => setEvidence(e.target.value)} /></LabelledField>
      <LabelledField label="Note" htmlFor={`${id}-note`}><Input id={`${id}-note`} value={note} onChange={(e) => setNote(e.target.value)} /></LabelledField>
      <div className="flex gap-2">
        <Button type="submit" size="sm">Record</Button>
        <Button type="button" size="sm" variant="ghost" onClick={() => setOpenForm(false)}>Cancel</Button>
      </div>
    </form>
  );
}

function ConditionForm({ onSubmit }: { onSubmit: (body: { conditionTypeCode: string; description: string; dueDate?: string; ownerRoleCode?: string }) => Promise<boolean> }) {
  const { members: types } = useValueSet('status_case_condition', 'condition_type_code');
  const [type, setType] = useState('');
  const [description, setDescription] = useState('');
  const [due, setDue] = useState('');
  const [owner, setOwner] = useState('');
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (await onSubmit({ conditionTypeCode: type, description: description.trim(), ...(due ? { dueDate: due } : {}), ...(owner ? { ownerRoleCode: owner } : {}) })) { setType(''); setDescription(''); setDue(''); setOwner(''); }
  }
  return (
    <form className="mt-4 grid grid-cols-1 gap-3 items-end md:grid-cols-5" onSubmit={(e) => void submit(e)}>
      <LabelledField label="Condition type" htmlFor="condition-type" required>
        <Select id="condition-type" value={type} onChange={(e) => setType(e.target.value)}>
          <option value="">Choose…</option>
          {types.map((m) => <option key={m.code} value={m.code}>{m.displayLabel}</option>)}
        </Select>
      </LabelledField>
      <LabelledField label="Description" htmlFor="condition-description" required>
        <Input id="condition-description" value={description} onChange={(e) => setDescription(e.target.value)} />
      </LabelledField>
      <LabelledField label="Due" htmlFor="condition-due">
        <Input id="condition-due" type="date" value={due} onChange={(e) => setDue(e.target.value)} />
      </LabelledField>
      <LabelledField label="Owner" htmlFor="condition-owner">
        <CodeSelect entity="status_case_condition" field="owner_role_code" id="condition-owner" value={owner} onChange={setOwner} emptyLabel="No owner" />
      </LabelledField>
      <Button type="submit" variant="secondary" disabled={!type || !description.trim()}>Add condition</Button>
    </form>
  );
}

function DecisionCard({ found, onSubmit }: { found: StatusCase; onSubmit: (body: { decisionCode: 'approved' | 'rejected'; reason: string; effectiveDate?: string; returnDate?: string; retrospectiveReasonCode?: string; studentReason?: string; sponsorAwareOn?: string; lastAttendanceDate?: string; expectedEndDate?: string }) => Promise<boolean> }) {
  const [decision, setDecision] = useState<'approved' | 'rejected'>('approved');
  const [reason, setReason] = useState('');
  const [studentReason, setStudentReason] = useState('');
  const [effective, setEffective] = useState(found.requestedEffectiveDate);
  const [retroReason, setRetroReason] = useState('');
  // SME-80 (BL-732): the UKVI report clock starts on the date the institution knew, prefilled with the default.
  const [awareOn, setAwareOn] = useState(found.ukviAwareness?.defaultDate ?? '');
  const [check, setCheck] = useState<RetrospectiveCheck | null>(null);
  useEffect(() => {
    if (decision !== 'approved' || !/^\d{4}-\d{2}-\d{2}$/.test(effective) || found.caseTypeCode === 'leaver-closure') { setCheck(null); return; }
    let live = true;
    void checkRetrospective(found.statusCaseId, effective).then((c) => { if (live) setCheck(c); }).catch(() => { if (live) setCheck(null); });
    return () => { live = false; };
  }, [decision, effective, found.statusCaseId, found.caseTypeCode]);
  const beyond = decision === 'approved' && check?.beyondLimit === true;
  const ukvi = decision === 'approved' && check?.effect.sponsored === true && found.ukviAwareness ? found.ukviAwareness : null;
  const awareRequired = ukvi !== null && /^\d{4}-\d{2}-\d{2}$/.test(effective) && effective < ukvi.openedOn;
  const awareTooLate = ukvi !== null && awareOn > ukvi.defaultDate;
  const [returnDate, setReturnDate] = useState(found.expectedReturnDate ?? '');
  const interruption = found.caseTypeCode === 'interruption';
  // BL-215: a change that ends attendance records the last date attended (optional only after a non-registration decision).
  const leaving = ['withdrawal', 'interruption', 'suspension'].includes(found.caseTypeCode);
  const nonRegistration = found.reasonCategoryCode === 'non-registration' && (found.institutionalOutcomeRef ?? '').startsWith('case-decision:');
  const [lastAttendance, setLastAttendance] = useState(found.requestedLastAttendanceDate ?? '');
  const lastAttendanceRequired = decision === 'approved' && leaving && !nonRegistration;
  const lastAttendanceTooLate = lastAttendance !== '' && effective !== '' && lastAttendance > effective;
  // BL-218: a return or transfer sets when the student will now finish.
  const movesEnd = found.caseTypeCode === 'return' || found.caseTypeCode === 'transfer';
  // F11 (BL-222): a reinstatement may set a new end date; otherwise the original stands.
  const mayMoveEnd = movesEnd || found.caseTypeCode === 'reinstatement';
  const [expectedEnd, setExpectedEnd] = useState('');
  const expectedEndTooEarly = expectedEnd !== '' && effective !== '' && expectedEnd <= effective;
  const concerns = found.assessments.filter((a) => a.outcomeCode === 'concerns').length;
  // SME-72: a withdrawal for not registering has a fixed reason; a leaver closure sends no notice.
  const fixedNotice = found.caseTypeCode === 'leaver-closure'
    || (found.reasonCategoryCode === 'non-registration' && (found.institutionalOutcomeRef ?? '').startsWith('case-decision:'));
  const studentReasonRequired = !fixedNotice && (decision === 'rejected' || found.initiatedByCode === 'institution'
    || (decision === 'approved' && (effective !== found.requestedEffectiveDate || (interruption && returnDate !== (found.expectedReturnDate ?? '')))));
  return (
    <Card>
      <CardHeader title="Decide" description="Approving records the change on the enrolment from the effective date: a date that has passed takes effect at once, a later one on the day (it can be rescinded until then). If the enrolment refuses the change, the case stays open." />
      <CardBody>
        {concerns > 0 && <p className="mb-3 text-sm text-neutral-700">{concerns} reviewer(s) raised concerns.</p>}
        <form className="grid grid-cols-1 gap-3 items-end md:grid-cols-4" onSubmit={(e) => {
          e.preventDefault();
          void onSubmit({
            decisionCode: decision, reason: reason.trim(),
            ...(decision === 'approved' && effective ? { effectiveDate: effective } : {}),
            ...(decision === 'approved' && interruption && returnDate ? { returnDate } : {}),
            ...(beyond && retroReason ? { retrospectiveReasonCode: retroReason } : {}),
            ...(!fixedNotice && studentReason.trim() ? { studentReason: studentReason.trim() } : {}),
            ...(ukvi && awareOn ? { sponsorAwareOn: awareOn } : {}),
            ...(decision === 'approved' && leaving && lastAttendance ? { lastAttendanceDate: lastAttendance } : {}),
            ...(decision === 'approved' && mayMoveEnd && expectedEnd ? { expectedEndDate: expectedEnd } : {}),
          });
        }}>
          <LabelledField label="Decision" htmlFor="case-decision">
            <CodeSelect entity="student_status_case" field="status_code" id="case-decision" value={decision} onChange={(v) => setDecision(v as 'approved' | 'rejected')} only={['approved', 'rejected']} />
          </LabelledField>
          {decision === 'approved' && (
            <LabelledField label="Effective from" htmlFor="case-effective">
              <Input id="case-effective" type="date" value={effective} onChange={(e) => setEffective(e.target.value)} />
            </LabelledField>
          )}
          {decision === 'approved' && interruption && (
            <LabelledField label="Return date" htmlFor="case-return" required>
              <Input id="case-return" type="date" value={returnDate} onChange={(e) => setReturnDate(e.target.value)} />
            </LabelledField>
          )}
          {decision === 'approved' && leaving && (
            <LabelledField label="Last date of attendance" htmlFor="case-last-attendance" required={lastAttendanceRequired}
              hint="The last day the student attended, on or before the effective date. SLC funding and the HESA engagement end date depend on it."
              {...(lastAttendanceTooLate ? { error: 'Cannot be after the effective date' } : {})}>
              <Input id="case-last-attendance" type="date" value={lastAttendance} onChange={(e) => setLastAttendance(e.target.value)} />
            </LabelledField>
          )}
          {decision === 'approved' && mayMoveEnd && (
            <LabelledField label="New expected end date" htmlFor="case-expected-end" required={movesEnd}
              hint={movesEnd
                ? `When the student will now finish, after the effective date.${found.caseTypeCode === 'return' ? ' A break moves it later.' : ''}`
                : 'Only if the time away moved when the student will finish; otherwise the original date stands.'}
              {...(expectedEndTooEarly ? { error: 'Must be after the effective date' } : {})}>
              <Input id="case-expected-end" type="date" value={expectedEnd} onChange={(e) => setExpectedEnd(e.target.value)} />
            </LabelledField>
          )}
          {beyond && (
            <LabelledField label="Reason for the earlier date" htmlFor="case-retro-reason" required>
              <CodeSelect entity="student_status_case" field="retrospective_reason_code" id="case-retro-reason" value={retroReason} onChange={setRetroReason} emptyLabel="Choose a reason" />
            </LabelledField>
          )}
          {ukvi && (
            <LabelledField label="Date the institution knew of the change" htmlFor="case-ukvi-aware" required={awareRequired}
              hint={`Starts the 10-working-day UKVI report clock. Default ${ukvi.defaultDate}; it may be earlier, never later.`}
              {...(awareTooLate ? { error: `Cannot be after ${ukvi.defaultDate}` } : {})}>
              <Input id="case-ukvi-aware" type="date" max={ukvi.defaultDate} value={awareOn} onChange={(e) => setAwareOn(e.target.value)} />
            </LabelledField>
          )}
          <LabelledField label="Reason (staff only)" htmlFor="case-reason" required>
            <Input id="case-reason" value={reason} onChange={(e) => setReason(e.target.value)} />
          </LabelledField>
          {!fixedNotice && (
            <div className="md:col-span-4">
              <LabelledField label="Reason for the student (the student sees this)" htmlFor="case-student-reason" required={studentReasonRequired}
                hint={studentReasonRequired ? 'Required to refuse, to decide a case the institution started, or to approve other dates than those asked for.' : 'Optional: otherwise the notice says the request was approved as asked.'}>
                <Textarea id="case-student-reason" rows={2} maxLength={2000} value={studentReason} onChange={(e) => setStudentReason(e.target.value)} />
              </LabelledField>
            </div>
          )}
          <Button type="submit" disabled={!reason.trim() || (studentReasonRequired && !studentReason.trim()) || (decision === 'approved' && interruption && !returnDate) || (lastAttendanceRequired && !lastAttendance) || lastAttendanceTooLate
            || (decision === 'approved' && ((movesEnd && !expectedEnd) || (mayMoveEnd && expectedEndTooEarly))) || (beyond && !retroReason) || (awareRequired && !awareOn) || awareTooLate}>
            {beyond ? 'Propose for confirmation' : 'Record decision'}
          </Button>
        </form>
        {decision === 'approved' && check && check.daysBack > 0 && (
          <div className={`mt-3 rounded border px-3 py-2 text-sm ${beyond ? 'border-warning-200 bg-warning-50' : 'border-neutral-200 bg-neutral-50'}`} role="status">
            <p>
              This date is {check.daysBack} days ago. This institution allows {check.limitDays} days back (statusCase.retrospectiveLimitDays)
              {beyond ? ': beyond that, a reason is needed and a second person who can decide status cases must confirm before the enrolment changes.' : '.'}
            </p>
            <EffectNotes effect={check.effect} />
          </div>
        )}
      </CardBody>
    </Card>
  );
}

/** ADR-037 item 6: an approved change can be undone before its effective date; after it, a new case is needed. */
function RescindCard({ effectiveDate, onSubmit }: { effectiveDate: string; onSubmit: (reason: string) => Promise<boolean> }) {
  const [reason, setReason] = useState('');
  return (
    <Card>
      <CardHeader
        title="Rescind before it takes effect"
        description={`This change is approved but does not take effect until ${effectiveDate}. Rescinding it puts the enrolment back as it was from that date and cancels what would have happened on the day (status, notifications to other systems). After that date it can only be changed by a new case.`}
      />
      <CardBody>
        <form className="grid grid-cols-1 gap-3 items-end md:grid-cols-4" onSubmit={(e) => { e.preventDefault(); void onSubmit(reason.trim()).then((ok) => { if (ok) setReason(''); }); }}>
          <div className="md:col-span-3">
            <LabelledField label="Reason" htmlFor="rescind-reason" required>
              <Input id="rescind-reason" value={reason} onChange={(e) => setReason(e.target.value)} />
            </LabelledField>
          </div>
          <Button type="submit" variant="secondary" disabled={!reason.trim()}>Rescind change</Button>
        </form>
      </CardBody>
    </Card>
  );
}

/** What dating a change back does to funding and reporting (SME-30), shown before approving and confirming. */
function EffectNotes({ effect }: { effect: RetrospectiveEffect }) {
  if (effect.notes.length === 0) return null;
  return (
    <ul className="mt-2 list-disc pl-5 text-sm text-neutral-700">
      {effect.notes.map((n) => <li key={n}>{n}</li>)}
    </ul>
  );
}
