import { type FormEvent, useCallback, useEffect, useState } from 'react';
import { Button, Card, CardBody, CardHeader, CodeLabel, CodeSelect, Input, LabelledField } from '@revelation-srs/ui';

import {
  type ComplaintRoute,
  type RightsRequestDetail,
  acknowledgeComplaint,
  extendRequest,
  getRequest,
  pauseClock,
  resumeClock,
} from '../api/rightsRequests.js';
import { ApiError } from '../api/client.js';
import { Spinner } from '../components/Spinner.js';

const DAY_MS = 86_400_000;

function daysLeft(deadline: string): number {
  const today = new Date(new Date().toISOString().slice(0, 10)).getTime();
  return Math.round((new Date(deadline).getTime() - today) / DAY_MS);
}

function when(iso: string | null): string {
  return iso ? new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '';
}

/**
 * A request's statutory clock (BL-288, BL-623): the computed deadline, the
 * clock stopped and restarted, the one extension, and a complaint's
 * acknowledgement. The decision, once made, shows with its reasons.
 */
export function RightsRequestClockCard({ requestId, onChanged }: { requestId: string; onChanged?: () => void }) {
  const [request, setRequest] = useState<RightsRequestDetail | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [pauseReason, setPauseReason] = useState('');
  const [extensionReason, setExtensionReason] = useState('');
  const [informedOn, setInformedOn] = useState('');

  const load = useCallback(async () => {
    try {
      setRequest(await getRequest(requestId));
    } catch (err) {
      setError(err instanceof ApiError ? (err.detail ?? err.message) : 'Failed to load the request');
    }
  }, [requestId]);

  useEffect(() => { void load(); }, [load]);

  async function act(action: () => Promise<unknown>) {
    setBusy(true); setError('');
    try {
      await action();
      await load();
      onChanged?.();
    } catch (err) {
      setError(err instanceof ApiError ? (err.detail ?? err.message) : 'That did not work');
    } finally { setBusy(false); }
  }

  if (!request) return error ? <p className="text-sm text-danger-600">{error}</p> : <div className="flex justify-center py-4"><Spinner /></div>;

  const isComplaint = request.requestTypeCode === 'complaint';
  const stopped = Boolean(request.clockPausedAt);
  const open = !request.decided;
  const left = daysLeft(request.statutoryDeadlineDate);

  function handlePause(e: FormEvent) {
    e.preventDefault();
    if (!pauseReason) { setError('Choose why the clock is stopped.'); return; }
    void act(() => pauseClock(requestId, pauseReason));
  }

  function handleExtend(e: FormEvent) {
    e.preventDefault();
    if (!extensionReason || !informedOn) { setError('Choose why the request is extended, and record when the person was told.'); return; }
    // The form takes a date: send the end of that day, but never later than now (the server refuses a future time).
    const endOfDay = new Date(`${informedOn}T23:59:59`);
    const personInformedAt = new Date(Math.min(endOfDay.getTime(), Date.now())).toISOString();
    void act(() => extendRequest(requestId, { reasonCode: extensionReason, personInformedAt }));
  }

  return (
    <Card>
      <CardHeader
        title={isComplaint ? 'Complaint clock' : 'Statutory clock'}
        description={`${request.process.article}, process ${request.process.processId}.`}
      />
      <CardBody className="space-y-4">
        {error && <p role="alert" className="text-sm text-danger-600">{error}</p>}
        <dl className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-sm">
          <div>
            <dt className="text-neutral-500">Received</dt>
            <dd>{when(request.receivedAt)}</dd>
          </div>
          <div>
            <dt className="text-neutral-500">{isComplaint ? 'Acknowledge by' : 'Respond by'}</dt>
            <dd className="font-medium">
              {stopped ? <span>Clock stopped</span> : when(request.statutoryDeadlineDate)}
              {!stopped && open && !(isComplaint && request.acknowledgedAt) && (
                <span className={left < 0 ? 'ml-2 text-danger-700' : left <= 7 ? 'ml-2 text-warning-700' : 'ml-2 text-neutral-500'}>
                  {left < 0 ? `${-left} days overdue` : left === 0 ? 'due today' : `${left} days left`}
                </span>
              )}
            </dd>
          </div>
          <div>
            <dt className="text-neutral-500">State</dt>
            <dd>
              {request.decided ? 'Decided'
                : isComplaint ? (request.acknowledgedAt ? `Acknowledged ${when(request.acknowledgedAt)}` : 'Not yet acknowledged')
                : stopped ? <>Stopped {when(request.clockPausedAt)}: <CodeLabel entity="individual_rights_request" field="clock_pause_reason_code" code={request.clockPauseReasonCode} /></>
                : 'Running'}
            </dd>
          </div>
          {request.pausedDays > 0 && (
            <div><dt className="text-neutral-500">Days stopped so far</dt><dd>{request.pausedDays}</dd></div>
          )}
          {request.extensionMonths > 0 && (
            <div className="sm:col-span-2">
              <dt className="text-neutral-500">Extension</dt>
              <dd>
                {request.extensionMonths} months: <CodeLabel entity="individual_rights_request" field="extension_reason_code" code={request.extensionReasonCode} />; person told {when(request.extensionPersonInformedAt)}
              </dd>
            </div>
          )}
        </dl>

        {open && isComplaint && !request.acknowledgedAt && (
          <Button size="sm" disabled={busy} onClick={() => void act(() => acknowledgeComplaint(requestId))}>Record acknowledgement</Button>
        )}

        {open && !isComplaint && !stopped && (
          <form onSubmit={handlePause} className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
            <LabelledField label="Stop the clock because" htmlFor={`clock-pause-${requestId}`}>
              <CodeSelect entity="individual_rights_request" field="clock_pause_reason_code" id={`clock-pause-${requestId}`} value={pauseReason} emptyLabel="Choose a reason" onChange={setPauseReason} />
            </LabelledField>
            <div><Button type="submit" size="sm" variant="secondary" disabled={busy}>Stop the clock</Button></div>
          </form>
        )}

        {open && stopped && (
          <div className="space-y-2">
            <p className="text-sm text-neutral-600">Restart the clock when you have what you were waiting for. The days it was stopped are added to the deadline.</p>
            <Button size="sm" disabled={busy} onClick={() => void act(() => resumeClock(requestId))}>Restart the clock</Button>
          </div>
        )}

        {open && !isComplaint && !stopped && request.extensionMonths === 0 && (
          <form onSubmit={handleExtend} className="space-y-2">
            <p className="text-sm text-neutral-600">
              A complex request, or one of a number from the person, can be extended once by two months (UK GDPR Art. 12(3)). Tell the person within the first month, with the reason.
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
              <LabelledField label="Reason for extending" htmlFor={`extend-reason-${requestId}`}>
                <CodeSelect entity="individual_rights_request" field="extension_reason_code" id={`extend-reason-${requestId}`} value={extensionReason} emptyLabel="Choose a reason" onChange={setExtensionReason} />
              </LabelledField>
              <LabelledField label="Person told on" htmlFor={`extend-told-${requestId}`}>
                <Input id={`extend-told-${requestId}`} type="date" value={informedOn} max={new Date().toISOString().slice(0, 10)} onChange={(e) => setInformedOn(e.target.value)} />
              </LabelledField>
              <div><Button type="submit" size="sm" variant="secondary" disabled={busy}>Extend by two months</Button></div>
            </div>
          </form>
        )}

        {request.decision && (
          <div className="space-y-2 text-sm">
            <p>
              Decision: <strong><CodeLabel entity="rights_decision" field="decision_type_code" code={request.decision.decisionTypeCode} /></strong> on {when(request.decision.decidedAt)}
              {request.decision.decisionReasonCode && <> — <CodeLabel entity="rights_decision" field="decision_reason_code" code={request.decision.decisionReasonCode} /></>}
            </p>
            {request.decision.exemptionCodes.length > 0 && (
              <ul className="list-disc pl-5">
                {request.decision.exemptionCodes.map((c) => <li key={c}><CodeLabel entity="rights_decision" field="exemption_codes" code={c} /></li>)}
              </ul>
            )}
            <p className="text-neutral-600">Next: {request.process.onDecision}</p>
            <ComplaintRouteNotice route={request.complaintRoute} />
          </div>
        )}
      </CardBody>
    </Card>
  );
}

/** What the response to the person must tell them about complaining (Art. 12(4); DPA 2018 s.164A). */
export function ComplaintRouteNotice({ route }: { route: ComplaintRoute }) {
  return (
    <div className="rounded border border-neutral-200 p-3 text-sm space-y-1">
      <p className="font-medium">Include in the response to the person</p>
      <p>{route.controller}</p>
      <p>
        You can complain to the {route.supervisoryAuthority.name}: <a className="underline" href={route.supervisoryAuthority.url} target="_blank" rel="noreferrer">{route.supervisoryAuthority.url}</a>, telephone {route.supervisoryAuthority.telephone}.
      </p>
      <p>{route.judicialRemedy}</p>
    </div>
  );
}
