import { type FormEvent, useCallback, useEffect, useState } from 'react';
import {
  Button, Card, CardBody, CardHeader, CodeLabel, CodeSelect, Input, LabelledField, Select, Table, TableBody, TableCell, TableHead, TableHeaderCell, TableRow,
} from '@revelation-srs/ui';

import { ApiError } from '../api/client.js';
import {
  type ExternalCandidate,
  type ExternalExaminerAppointment,
  type ExternalExaminerQuery,
  type ExternalSignoff,
  type ExternalView,
  type SignoffStatus,
  appointExternalExaminer,
  listBoardAppointments,
  listExternalQueries,
  listExternalSignoffs,
  raiseExternalQuery,
  respondToExternalQuery,
  signOffExternalExaminer,
} from '../api/examBoards.js';

/**
 * BL-266, BL-267, BL-556: external examining on a board. The appointed
 * examiner signs off as themselves (qualified or withheld with reasons) and
 * raises queries; staff appoint examiners, may record a sign-off for a named
 * examiner with a reason (D-40), and answer queries.
 */

const errorText = (err: unknown, fallback: string) => (err instanceof ApiError ? (err.detail ?? err.message) : fallback);
const when = (iso: string) => new Date(iso).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' });

export function SignoffHistory({ signoffs }: { signoffs: ExternalSignoff[] }) {
  if (signoffs.length === 0) return <p className="text-sm text-neutral-600">No sign-off recorded yet.</p>;
  return (
    <Table>
      <TableHead>
        <tr><TableHeaderCell>When</TableHeaderCell><TableHeaderCell>Status</TableHeaderCell><TableHeaderCell>Reason and commentary</TableHeaderCell><TableHeaderCell>Recorded</TableHeaderCell></tr>
      </TableHead>
      <TableBody>
        {signoffs.map((s) => (
          <TableRow key={s.signoffId}>
            <TableCell>{when(s.signedOffAt)}</TableCell>
            <TableCell><CodeLabel entity="external_examiner_signoff" field="status_code" code={s.statusCode} /></TableCell>
            <TableCell>{[s.reason, s.commentary].filter(Boolean).join(' — ') || '—'}</TableCell>
            <TableCell>{s.onBehalfReason ? `By staff for the examiner: ${s.onBehalfReason}` : 'By the examiner'}</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

/** The sign-off form. For staff, `appointments` lists the examiners they may record it for. */
export function SignoffForm({ boardId, appointments, onRecorded }: {
  boardId: string;
  appointments?: ExternalExaminerAppointment[];
  onRecorded: (message: string) => void;
}) {
  const onBehalf = appointments !== undefined;
  const [statusCode, setStatusCode] = useState<SignoffStatus>('signed-off');
  const [reason, setReason] = useState('');
  const [commentary, setCommentary] = useState('');
  const [examinerPersonId, setExaminerPersonId] = useState('');
  const [onBehalfReason, setOnBehalfReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError('');
    if (statusCode !== 'signed-off' && !reason.trim()) { setError('Say why the sign-off is qualified or withheld.'); return; }
    if (onBehalf && (!examinerPersonId || !onBehalfReason.trim())) { setError('Choose the examiner and say why you are recording this for them.'); return; }
    setBusy(true);
    try {
      await signOffExternalExaminer(boardId, {
        statusCode,
        ...(reason.trim() ? { reason: reason.trim() } : {}),
        ...(commentary.trim() ? { commentary: commentary.trim() } : {}),
        ...(onBehalf ? { examinerPersonId, onBehalfReason: onBehalfReason.trim() } : {}),
      });
      setReason(''); setCommentary(''); setOnBehalfReason('');
      onRecorded(statusCode === 'signed-off' ? 'Sign-off recorded.' : 'Sign-off recorded; the board cannot ratify until the examiner signs off without qualification.');
    } catch (err) {
      setError(errorText(err, 'The sign-off could not be recorded.'));
    } finally {
      setBusy(false);
    }
  }

  const current = (appointments ?? []).filter((a) => !a.endedAt);
  return (
    <form onSubmit={(e) => void submit(e)} className="space-y-3">
      {error && <p role="alert" className="text-sm text-danger-600">{error}</p>}
      {onBehalf && (
        <>
          <LabelledField label="Examiner" htmlFor="ee-examiner" required>
            <Select id="ee-examiner" value={examinerPersonId} onChange={(e) => setExaminerPersonId(e.target.value)}>
              <option value="">Choose…</option>
              {current.map((a) => <option key={a.appointmentId} value={a.examinerPersonId}>{a.homeInstitution} ({a.examinerPersonId.slice(0, 8)})</option>)}
            </Select>
          </LabelledField>
          <LabelledField label="Why you are recording it for them" htmlFor="ee-on-behalf" required>
            <Input id="ee-on-behalf" value={onBehalfReason} onChange={(e) => setOnBehalfReason(e.target.value)} />
          </LabelledField>
        </>
      )}
      <LabelledField label="Sign-off" htmlFor="ee-status" required>
        <CodeSelect entity="external_examiner_signoff" field="status_code" id="ee-status" value={statusCode} onChange={(v) => setStatusCode(v as SignoffStatus)} />
      </LabelledField>
      <LabelledField label="Reason" htmlFor="ee-reason" hint="Required when the sign-off is qualified or withheld" required={statusCode !== 'signed-off'}>
        <Input id="ee-reason" value={reason} onChange={(e) => setReason(e.target.value)} />
      </LabelledField>
      <LabelledField label="Commentary" htmlFor="ee-commentary" hint="Optional">
        <Input id="ee-commentary" value={commentary} onChange={(e) => setCommentary(e.target.value)} />
      </LabelledField>
      <Button type="submit" disabled={busy}>{busy ? 'Recording…' : 'Record sign-off'}</Button>
    </form>
  );
}

export function QueryLog({ boardId, canRaise, canRespond }: { boardId: string; canRaise: boolean; canRespond: boolean }) {
  const [queries, setQueries] = useState<ExternalExaminerQuery[]>([]);
  const [text, setText] = useState('');
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [error, setError] = useState('');
  const load = useCallback(() => listExternalQueries(boardId).then(setQueries).catch((err: unknown) => setError(errorText(err, 'The queries could not be loaded.'))), [boardId]);
  useEffect(() => { void load(); }, [load]);

  async function raise(e: FormEvent) {
    e.preventDefault();
    if (!text.trim()) return;
    setError('');
    try { await raiseExternalQuery(boardId, text.trim()); setText(''); await load(); } catch (err) { setError(errorText(err, 'The query could not be sent.')); }
  }
  async function answer(queryId: string) {
    const responseText = answers[queryId]?.trim();
    if (!responseText) return;
    setError('');
    try { await respondToExternalQuery(boardId, queryId, responseText); await load(); } catch (err) { setError(errorText(err, 'The answer could not be saved.')); }
  }

  return (
    <Card>
      <CardHeader title="Queries" description="Questions the external examiner raised on this board, and the answers." />
      <CardBody>
        {error && <p role="alert" className="mb-3 text-sm text-danger-600">{error}</p>}
        {queries.length === 0 ? <p className="text-sm text-neutral-600">No queries.</p> : (
          <ul className="space-y-3">
            {queries.map((q) => (
              <li key={q.queryId} className="rounded border border-neutral-200 p-3 text-sm">
                <p><span className="font-medium">Query</span> ({when(q.raisedAt)}): {q.queryText}</p>
                {q.responseText
                  ? <p className="mt-1"><span className="font-medium">Answer</span> ({when(q.respondedAt!)}): {q.responseText}</p>
                  : canRespond ? (
                    <div className="mt-2 flex gap-2">
                      <label htmlFor={`answer-${q.queryId}`} className="sr-only">Answer</label>
                      <Input id={`answer-${q.queryId}`} value={answers[q.queryId] ?? ''} onChange={(e) => setAnswers((a) => ({ ...a, [q.queryId]: e.target.value }))} />
                      <Button type="button" size="sm" onClick={() => void answer(q.queryId)}>Answer</Button>
                    </div>
                  ) : <p className="mt-1 text-neutral-600">Awaiting an answer.</p>}
              </li>
            ))}
          </ul>
        )}
        {canRaise && (
          <form onSubmit={(e) => void raise(e)} className="mt-4 space-y-2">
            <LabelledField label="Raise a query" htmlFor="ee-query">
              <Input id="ee-query" value={text} onChange={(e) => setText(e.target.value)} />
            </LabelledField>
            <Button type="submit" size="sm">Send query</Button>
          </form>
        )}
      </CardBody>
    </Card>
  );
}

/** Staff side of the board's sign-off tab: appointments, history, recording for the examiner. */
export function ExternalExaminingStaffPanel({ boardId, canAppoint, canRecord, canRespond }: {
  boardId: string; canAppoint: boolean; canRecord: boolean; canRespond: boolean;
}) {
  const [appointments, setAppointments] = useState<ExternalExaminerAppointment[]>([]);
  const [signoffs, setSignoffs] = useState<ExternalSignoff[]>([]);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const load = useCallback(async () => {
    try {
      const [a, s] = await Promise.all([listBoardAppointments(boardId).catch(() => []), listExternalSignoffs(boardId)]);
      setAppointments(a); setSignoffs(s);
    } catch (err) { setError(errorText(err, 'External examining could not be loaded.')); }
  }, [boardId]);
  useEffect(() => { void load(); }, [load]);

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader title="External examiner sign-off" description="The appointed examiner signs off themselves. Only a sign-off without qualification lets the board ratify." />
        <CardBody>
          {error && <p role="alert" className="mb-3 text-sm text-danger-600">{error}</p>}
          {message && <p role="status" className="mb-3 text-sm text-success-700">{message}</p>}
          <SignoffHistory signoffs={signoffs} />
          {canRecord && appointments.some((a) => !a.endedAt) && (
            <div className="mt-6">
              <h3 className="mb-2 text-sm font-semibold text-neutral-900">Record a sign-off for the examiner</h3>
              <SignoffForm boardId={boardId} appointments={appointments} onRecorded={(m) => { setMessage(m); void load(); }} />
            </div>
          )}
        </CardBody>
      </Card>
      <AppointmentsCard boardId={boardId} appointments={appointments} canAppoint={canAppoint} onChanged={() => void load()} />
      <QueryLog boardId={boardId} canRaise={false} canRespond={canRespond} />
    </div>
  );
}

function AppointmentsCard({ boardId, appointments, canAppoint, onChanged }: {
  boardId: string; appointments: ExternalExaminerAppointment[]; canAppoint: boolean; onChanged: () => void;
}) {
  const [examinerPersonId, setExaminerPersonId] = useState('');
  const [homeInstitution, setHomeInstitution] = useState('');
  const [termStart, setTermStart] = useState('');
  const [termEnd, setTermEnd] = useState('');
  const [error, setError] = useState('');

  async function appoint(e: FormEvent) {
    e.preventDefault();
    setError('');
    try {
      await appointExternalExaminer({ examinerPersonId: examinerPersonId.trim(), homeInstitution: homeInstitution.trim(), termStart, termEnd, examBoardIds: [boardId] });
      setExaminerPersonId(''); setHomeInstitution(''); setTermStart(''); setTermEnd('');
      onChanged();
    } catch (err) { setError(errorText(err, 'The appointment could not be recorded.')); }
  }

  return (
    <Card>
      <CardHeader title="Appointed external examiners" description="An examiner reads and signs off only the boards in a current appointment." />
      <CardBody>
        {appointments.length === 0 ? <p className="text-sm text-neutral-600">No examiner is appointed to this board.</p> : (
          <ul className="space-y-1 text-sm">
            {appointments.map((a) => (
              <li key={a.appointmentId}>{a.homeInstitution} ({a.examinerPersonId.slice(0, 8)}), {a.termStart} to {a.termEnd}{a.endedAt ? ` — ended: ${a.endReason ?? ''}` : ''}</li>
            ))}
          </ul>
        )}
        {canAppoint && (
          <form onSubmit={(e) => void appoint(e)} className="mt-4 grid grid-cols-2 gap-3 items-end">
            {error && <p role="alert" className="col-span-2 text-sm text-danger-600">{error}</p>}
            <LabelledField label="Examiner's person ID" htmlFor="ee-person" required>
              <Input id="ee-person" value={examinerPersonId} onChange={(e) => setExaminerPersonId(e.target.value)} />
            </LabelledField>
            <LabelledField label="Home institution" htmlFor="ee-home" required>
              <Input id="ee-home" value={homeInstitution} onChange={(e) => setHomeInstitution(e.target.value)} />
            </LabelledField>
            <LabelledField label="Term starts" htmlFor="ee-start" required>
              <Input id="ee-start" type="date" value={termStart} onChange={(e) => setTermStart(e.target.value)} />
            </LabelledField>
            <LabelledField label="Term ends" htmlFor="ee-end" required>
              <Input id="ee-end" type="date" value={termEnd} onChange={(e) => setTermEnd(e.target.value)} />
            </LabelledField>
            <div className="col-span-2"><Button type="submit">Appoint to this board</Button></div>
          </form>
        )}
      </CardBody>
    </Card>
  );
}

/** The candidates of a board's pack, as the examiner sees them (SME-47). */
export function ExternalViewTable({ view }: { view: ExternalView }) {
  const name = (c: ExternalCandidate) => (view.showNames && c.candidate.legalFirstName ? `${c.candidate.legalFirstName} ${c.candidate.legalFamilyName ?? ''}` : null);
  return (
    <Table>
      <TableHead>
        <tr>
          <TableHeaderCell>Student number</TableHeaderCell>
          <TableHeaderCell>Module results</TableHeaderCell>
          <TableHeaderCell>Exceptional circumstances</TableHeaderCell>
          <TableHeaderCell>Misconduct findings</TableHeaderCell>
        </tr>
      </TableHead>
      <TableBody>
        {view.candidates.map((c) => (
          <TableRow key={c.candidate.enrolmentId}>
            <TableCell>{c.candidate.studentNumber ?? '—'}{name(c) ? ` (${name(c)})` : ''}</TableCell>
            <TableCell>
              {c.held ? 'Held: not calculated for this board' : c.moduleRegistrations.map((r) => (
                <div key={r.moduleRegistrationId}>{r.moduleResult?.aggregateMark ?? '—'}</div>
              ))}
            </TableCell>
            <TableCell>
              {c.exceptionalCircumstances.length === 0 ? 'None' : c.exceptionalCircumstances.map((ec, i) => (
                <div key={i}><CodeLabel entity="exceptional_circumstances" field="outcome_code" code={ec.outcomeCode} /></div>
              ))}
            </TableCell>
            <TableCell>
              {c.misconductFindings.length === 0 ? 'None' : c.misconductFindings.map((m, i) => (
                <div key={i}><CodeLabel entity="misconduct_outcome" field="penalty_code" code={m.penaltyCode} /></div>
              ))}
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
