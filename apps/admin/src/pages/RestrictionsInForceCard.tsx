import { type FormEvent, useState } from 'react';
import {
  Button, Card, CardBody, CardHeader, CodeLabel, CodeSelect, Input, LabelledField, Select,
  Table, TableBody, TableCell, TableHead, TableHeaderCell, TableRow,
} from '@revelation-srs/ui';

import { ApiError } from '../api/client.js';
import {
  type ActiveRestriction, listRestrictions, liftRestriction, releaseFlow, withdrawRelease,
} from '../api/rightsRequests.js';

/**
 * A person's restrictions in force (BL-285, SME-33). A processing-paused
 * restriction stops every outbound flow about them; the DPO may let one flow
 * through on an Art. 18(2) ground, and withdraw that again. A restriction is
 * lifted only after the person has been told (Art. 18(3)).
 */
export function RestrictionsInForceCard() {
  const [personId, setPersonId] = useState('');
  const [loaded, setLoaded]     = useState<{ personId: string; restrictions: ActiveRestriction[]; outboundFlows: string[] } | null>(null);
  const [busy, setBusy]         = useState(false);
  const [error, setError]       = useState('');
  const [notice, setNotice]     = useState('');

  async function load(id: string) {
    const result = await listRestrictions(id);
    setLoaded({ personId: id, ...result });
  }

  async function run(action: () => Promise<unknown>, done: string) {
    setBusy(true); setError(''); setNotice('');
    try {
      await action();
      if (loaded) await load(loaded.personId);
      setNotice(done);
    } catch (err) {
      setError(err instanceof ApiError ? (err.detail ?? err.message) : 'The change was not saved');
    } finally { setBusy(false); }
  }

  async function handleFind(e: FormEvent) {
    e.preventDefault();
    if (!personId.trim()) return;
    setBusy(true); setError(''); setNotice('');
    try { await load(personId.trim()); } catch (err) {
      setError(err instanceof ApiError ? (err.detail ?? err.message) : 'Could not load the restrictions');
    } finally { setBusy(false); }
  }

  return (
    <Card className="mt-4">
      <CardHeader
        title="Restrictions in force"
        description="While processing is paused, nothing about the person goes to another system or is sent to them, except about their request, unless you release that flow on an Art. 18(2) ground."
      />
      <CardBody>
        <form onSubmit={(e) => void handleFind(e)} className="flex items-end gap-3 mb-4">
          <LabelledField label="Person ID" htmlFor="rif-person" required>
            <Input id="rif-person" value={personId} onChange={(e) => setPersonId(e.target.value)} />
          </LabelledField>
          <Button type="submit" variant="secondary" disabled={busy}>Show restrictions</Button>
        </form>
        <div role="status" aria-live="polite">
          {error && <p className="mb-3 text-sm text-danger-600">{error}</p>}
          {notice && <p className="mb-3 text-sm text-success-700">{notice}</p>}
        </div>
        {loaded && loaded.restrictions.length === 0 && (
          <p className="text-sm text-neutral-600">No restriction is in force for this person.</p>
        )}
        {loaded?.restrictions.map((r) => (
          <RestrictionBlock key={r.restrictionId} restriction={r} outboundFlows={loaded.outboundFlows} busy={busy} run={run} />
        ))}
      </CardBody>
    </Card>
  );
}

function RestrictionBlock({ restriction: r, outboundFlows, busy, run }: {
  restriction: ActiveRestriction;
  outboundFlows: string[];
  busy: boolean;
  run: (action: () => Promise<unknown>, done: string) => Promise<void>;
}) {
  const [flowCode, setFlowCode]     = useState('');
  const [groundCode, setGroundCode] = useState('');
  const [liftReasonCode, setLiftReasonCode] = useState('');
  const [informedOn, setInformedOn] = useState('');
  const paused = r.restrictionTypeCode === 'processing-paused';
  const released = new Set(r.releases.map((x) => x.flowCode));
  const releasable = outboundFlows.filter((f) => !released.has(f));
  const headingId = `rif-${r.restrictionId}`;

  function handleRelease(e: FormEvent) {
    e.preventDefault();
    if (!flowCode || !groundCode) return;
    void run(() => releaseFlow(r.restrictionId, { flowCode, groundCode }), `${flowCode} released`);
    setFlowCode(''); setGroundCode('');
  }

  function handleLift(e: FormEvent) {
    e.preventDefault();
    if (!liftReasonCode || !informedOn) return;
    // The form takes a date: send the end of that day, but never later than now.
    const endOfDay = new Date(`${informedOn}T23:59:59`);
    const subjectInformedAt = new Date(Math.min(endOfDay.getTime(), Date.now())).toISOString();
    void run(() => liftRestriction(r.restrictionId, { liftReasonCode, subjectInformedAt }), 'Restriction lifted');
  }

  return (
    <section aria-labelledby={headingId} className="mb-6 border-t border-neutral-200 pt-4">
      <h3 id={headingId} className="text-sm font-semibold text-neutral-800 mb-2">
        <CodeLabel entity="processing_restriction" field="restriction_type_code" code={r.restrictionTypeCode} />
        <span className="ml-2 font-normal text-neutral-600">since {new Date(r.appliedAt).toLocaleDateString('en-GB')}</span>
      </h3>

      {paused && (
        <>
          {r.releases.length === 0 ? (
            <p className="text-sm text-neutral-600 mb-3">Every outbound flow is stopped.</p>
          ) : (
            <Table className="mb-3">
              <caption className="sr-only">Flows released from this restriction</caption>
              <TableHead>
                <tr>
                  <TableHeaderCell>Released flow</TableHeaderCell>
                  <TableHeaderCell>Art. 18(2) ground</TableHeaderCell>
                  <TableHeaderCell>Released by</TableHeaderCell>
                  <TableHeaderCell><span className="sr-only">Action</span></TableHeaderCell>
                </tr>
              </TableHead>
              <TableBody>
                {r.releases.map((x) => (
                  <TableRow key={x.releaseId}>
                    <TableCell className="font-mono text-xs">{x.flowCode}</TableCell>
                    <TableCell><CodeLabel entity="processing_restriction_release" field="ground_code" code={x.groundCode} /></TableCell>
                    <TableCell className="text-xs">{x.releasedBy}, {new Date(x.releasedAt).toLocaleDateString('en-GB')}</TableCell>
                    <TableCell>
                      <Button type="button" variant="secondary" disabled={busy} aria-label={`Withdraw the release of ${x.flowCode}`}
                        onClick={() => void run(() => withdrawRelease(x.releaseId), `${x.flowCode} stopped again`)}>
                        Withdraw
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
          <form onSubmit={handleRelease} className="grid grid-cols-3 gap-3 items-end mb-3">
            <LabelledField label="Flow to release" htmlFor={`${headingId}-flow`} required>
              <Select id={`${headingId}-flow`} value={flowCode} onChange={(e) => setFlowCode(e.target.value)}>
                <option value="">Choose a flow</option>
                {releasable.map((f) => <option key={f} value={f}>{f}</option>)}
              </Select>
            </LabelledField>
            <LabelledField label="Art. 18(2) ground" htmlFor={`${headingId}-ground`} required>
              <CodeSelect entity="processing_restriction_release" field="ground_code" id={`${headingId}-ground`} value={groundCode} emptyLabel="Choose a ground" onChange={setGroundCode} />
            </LabelledField>
            <div><Button type="submit" disabled={busy || !flowCode || !groundCode}>Release flow</Button></div>
          </form>
        </>
      )}

      <form onSubmit={handleLift} className="grid grid-cols-3 gap-3 items-end">
        <LabelledField label="Reason for lifting" htmlFor={`${headingId}-lift`} required>
          <CodeSelect entity="processing_restriction" field="lift_reason_code" id={`${headingId}-lift`} value={liftReasonCode} emptyLabel="Choose a reason" onChange={setLiftReasonCode} />
        </LabelledField>
        <LabelledField label="Person told on" htmlFor={`${headingId}-told`} required hint="Tell the person before lifting (Art. 18(3))">
          <Input id={`${headingId}-told`} type="date" value={informedOn} max={new Date().toISOString().slice(0, 10)} onChange={(e) => setInformedOn(e.target.value)} />
        </LabelledField>
        <div><Button type="submit" variant="secondary" disabled={busy || !liftReasonCode || !informedOn}>Lift restriction</Button></div>
      </form>
    </section>
  );
}
