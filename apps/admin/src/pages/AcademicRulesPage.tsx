import { type FormEvent, useCallback, useEffect, useState } from 'react';
import {
  type AcademicRule,
  type AcademicRuleProposal,
  createAcademicRule,
  decideAcademicRuleProposal,
  deleteAcademicRule,
  getAcademicRuleHistory,
  listAcademicRuleProposals,
  listAcademicRules,
} from '../api/academicRules.js';
import { ApiError } from '../api/client.js';
import { useAuth } from '../auth/AuthContext.js';
import { userHasAnyPermission } from '../auth/RequirePermission.js';
import { Badge } from '../components/Badge.js';
import { Spinner } from '../components/Spinner.js';
import { useValueSet } from '../hooks/useValueSet.js';
import {
  PageHeader, Card, CardHeader, CardBody, StatusNotice, Table, TableHead, TableHeaderCell, TableBody, TableRow, TableCell, Button, Input, Select, LabelledField, Dialog, DialogClose, CodeBadge,
} from '@revelation-srs/ui';

export function AcademicRulesPage() {
  const { roles, user }        = useAuth();
  const canWrite               = userHasAnyPermission(roles, ['rule:write']);
  const canApprove             = userHasAnyPermission(roles, ['rule:approve']);
  const [notice,      setNotice]      = useState('');
  const [proposalsKey, setProposalsKey] = useState(0);
  const { members: ruleTypes } = useValueSet('academic_rule', 'rule_type_code');
  const [rules,       setRules]       = useState<AcademicRule[]>([]);
  const [loading,     setLoading]     = useState(true);
  const [error,       setError]       = useState('');
  const [typeFilter,  setTypeFilter]  = useState('');
  const [showCreate,  setShowCreate]  = useState(false);
  const [historyFor,  setHistoryFor]  = useState<AcademicRule | null>(null);
  const [history,     setHistory]     = useState<AcademicRule[]>([]);
  const [histLoading, setHistLoading] = useState(false);
  const [deleting,    setDeleting]    = useState<string | null>(null);
  const [confirmDel,  setConfirmDel]  = useState<string | null>(null);

  const load = useCallback(async (typeCode?: string) => {
    setLoading(true); setError('');
    try {
      setRules(await listAcademicRules(typeCode ? { ruleTypeCode: typeCode } : undefined));
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Failed to load rules');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  function handleFilter(e: FormEvent) {
    e.preventDefault();
    void load(typeFilter || undefined);
  }

  async function handleDelete(ruleId: string) {
    setDeleting(ruleId); setError('');
    try {
      await deleteAcademicRule(ruleId);
      setConfirmDel(null);
      await load(typeFilter || undefined);
    } catch (err) {
      setError(err instanceof ApiError ? (err.detail ?? err.message) : 'Delete failed');
    } finally {
      setDeleting(null);
    }
  }

  async function handleShowHistory(rule: AcademicRule) {
    setHistoryFor(rule);
    setHistLoading(true);
    try {
      setHistory(await getAcademicRuleHistory(rule.academicRuleId));
    } catch { /* ignore */ }
    finally { setHistLoading(false); }
  }

  function handleCreated(proposed: boolean) {
    setShowCreate(false);
    setNotice(proposed ? 'Rule proposed. A rules approver other than you must approve it before calculations use it.' : '');
    setProposalsKey((k) => k + 1);
    void load(typeFilter || undefined);
  }

  return (
    <div>
      <PageHeader title="Academic rules" actions={canWrite && <Button onClick={() => setShowCreate(true)}>New rule</Button>} />

      {!canWrite && (
        <p className="mb-4 text-xs text-warning-700 bg-warning-50 border border-warning-200 rounded px-3 py-2">
          You have read-only access to academic rules.
        </p>
      )}

      <form onSubmit={handleFilter} className="flex items-center gap-3 mb-4">
        <Select aria-label="Filter by rule type" value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)} className="w-auto">
          <option value="">All types</option>
          {ruleTypes.map(({ code, displayLabel }) => <option key={code} value={code}>{displayLabel}</option>)}
        </Select>
        <Button type="submit">Filter</Button>
        {typeFilter && (
          <Button type="button" variant="ghost" onClick={() => { setTypeFilter(''); void load(); }}>Clear</Button>
        )}
      </form>

      {error && <p className="mb-4 text-sm text-danger-600">{error}</p>}
      {notice && <div className="mb-4"><StatusNotice>{notice}</StatusNotice></div>}
      <ProposalsCard key={proposalsKey} canApprove={canApprove} me={user?.sub} onDecided={() => void load(typeFilter || undefined)} />

      {loading ? (
        <div className="flex justify-center py-16"><Spinner /></div>
      ) : rules.length === 0 ? (
        <p className="py-8 text-center text-sm text-neutral-600">No academic rules found.</p>
      ) : (
        <Card>
          <Table>
            <TableHead>
              <tr>
                <TableHeaderCell>Name</TableHeaderCell>
                <TableHeaderCell>Type</TableHeaderCell>
                <TableHeaderCell>Effective from</TableHeaderCell>
                <TableHeaderCell>Effective to</TableHeaderCell>
                <TableHeaderCell>Recorded</TableHeaderCell>
                <TableHeaderCell><span className="sr-only">Actions</span></TableHeaderCell>
              </tr>
            </TableHead>
            <TableBody>
              {rules.map(r => (
                <TableRow key={r.academicRuleId}>
                  <TableCell>
                    <p className="font-medium text-neutral-900">{r.ruleKey}</p>
                    {r.description && <p className="text-xs text-neutral-600">{r.description}</p>}
                  </TableCell>
                  <TableCell><CodeBadge entity="academic_rule" field="rule_type_code" code={r.ruleTypeCode} /></TableCell>
                  <TableCell className="text-xs">{r.validFrom ? new Date(r.validFrom).toLocaleDateString('en-GB') : '—'}</TableCell>
                  <TableCell className="text-xs">{r.validTo ? new Date(r.validTo).toLocaleDateString('en-GB') : '—'}</TableCell>
                  <TableCell className="text-xs">{r.recordedAt ? new Date(r.recordedAt).toLocaleDateString('en-GB') : '—'}</TableCell>
                  <TableCell className="text-right">
                    <span className="inline-flex items-center gap-3">
                      <button
                        onClick={() => void handleShowHistory(r)}
                        className="text-xs text-primary-600 hover:text-primary-800"
                      >
                        History
                      </button>
                      {canWrite && (
                        confirmDel === r.academicRuleId ? (
                          <span className="inline-flex items-center gap-2">
                            <button
                              onClick={() => void handleDelete(r.academicRuleId)}
                              disabled={deleting === r.academicRuleId}
                              className="text-xs font-medium text-danger-600 hover:text-danger-800 disabled:opacity-50"
                            >
                              {deleting === r.academicRuleId ? 'Deleting…' : 'Confirm delete'}
                            </button>
                            <button onClick={() => setConfirmDel(null)} className="text-xs text-neutral-500">
                              Cancel
                            </button>
                          </span>
                        ) : (
                          <button
                            onClick={() => setConfirmDel(r.academicRuleId)}
                            className="text-xs text-danger-400 hover:text-danger-600"
                          >
                            Delete
                          </button>
                        )
                      )}
                    </span>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Card>
      )}

      {canWrite && (
        <Dialog open={showCreate} onOpenChange={(open) => { if (!open) setShowCreate(false); }} title="New academic rule">
          <CreateRuleForm onClose={() => setShowCreate(false)} onCreated={handleCreated} ruleTypes={ruleTypes} />
        </Dialog>
      )}

      <Dialog
        open={historyFor !== null}
        onOpenChange={(open) => { if (!open) { setHistoryFor(null); setHistory([]); } }}
        title={historyFor ? `History — ${historyFor.ruleKey}` : ''}
      >
        <HistoryList history={history} loading={histLoading} />
      </Dialog>
    </div>
  );
}

// ── Create form ───────────────────────────────────────────────────────────────

function CreateRuleForm({
  onClose,
  onCreated,
  ruleTypes,
}: {
  onClose:   () => void;
  onCreated: (proposed: boolean) => void;
  ruleTypes: { code: string; displayLabel: string }[];
}) {
  const [submitting, setSubmitting] = useState(false);
  const [error,      setError]      = useState('');

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd           = new FormData(e.currentTarget);
    const ruleTypeCode = String(fd.get('ruleTypeCode') ?? '');
    const ruleKey      = String(fd.get('ruleKey')      ?? '').trim();
    const description  = String(fd.get('description')  ?? '').trim();
    const validFrom    = String(fd.get('validFrom')    ?? '').trim();
    const ruleValueRaw = String(fd.get('ruleValue')    ?? '').trim();

    if (!ruleKey || !ruleValueRaw) {
      setError('Rule key and rule value (JSON) are required.');
      return;
    }

    let ruleValue: Record<string, unknown>;
    try {
      ruleValue = JSON.parse(ruleValueRaw) as Record<string, unknown>;
    } catch {
      setError('Rule value must be valid JSON.');
      return;
    }

    setSubmitting(true); setError('');
    try {
      const created = await createAcademicRule({
        ruleTypeCode,
        ruleKey,
        ...(description ? { description } : {}),
        ruleValue,
        ...(validFrom   ? { validFrom }   : {}),
      });
      onCreated('proposalId' in created);
    } catch (err) {
      setError(err instanceof ApiError ? (err.detail ?? err.message) : 'Create failed');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3">
      <LabelledField label="Rule type" htmlFor="ar-type" required>
        <Select id="ar-type" name="ruleTypeCode">
          {ruleTypes.map(({ code, displayLabel }) => <option key={code} value={code}>{displayLabel}</option>)}
        </Select>
      </LabelledField>
      <LabelledField label="Rule key" htmlFor="ar-key" required><Input id="ar-key" name="ruleKey" /></LabelledField>
      <LabelledField label="Description" htmlFor="ar-desc" hint="Optional"><Input id="ar-desc" name="description" /></LabelledField>
      <LabelledField label="Valid from" htmlFor="ar-from" hint="YYYY-MM-DD, optional"><Input id="ar-from" name="validFrom" /></LabelledField>
      <LabelledField label="Rule value (JSON)" htmlFor="ar-value" required>
        <textarea
          id="ar-value"
          name="ruleValue"
          rows={4}
          placeholder='{"threshold": 0.5, ...}'
          className="w-full rounded-md border border-neutral-300 px-3 py-2 text-xs font-mono focus:outline-none focus:ring-2 focus:ring-primary-500"
        />
      </LabelledField>
      {error && <p className="text-sm text-danger-600">{error}</p>}
      <div className="flex justify-end gap-3 pt-2">
        <DialogClose asChild>
          <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
        </DialogClose>
        <Button type="submit" disabled={submitting}>{submitting ? 'Creating…' : 'Create'}</Button>
      </div>
    </form>
  );
}

// ── History list ──────────────────────────────────────────────────────────────

function HistoryList({ history, loading }: { history: AcademicRule[]; loading: boolean }) {
  if (loading) return <div className="flex justify-center py-8"><Spinner /></div>;
  if (history.length === 0) return <p className="text-sm text-neutral-600">No history records.</p>;
  return (
    <div className="space-y-3 max-h-[60vh] overflow-y-auto">
      {history.map((h, i) => (
        <div key={i} className="rounded-lg border border-neutral-100 p-3">
          <div className="flex items-center gap-3 text-xs text-neutral-500 mb-1">
            <span className="font-mono">{h.ruleKey}</span>
            <span>Effective {h.validFrom ? new Date(h.validFrom).toLocaleDateString('en-GB') : '—'}{h.validTo ? ` → ${new Date(h.validTo).toLocaleDateString('en-GB')}` : ''}</span>
            <span>Recorded {new Date(h.recordedAt).toLocaleDateString('en-GB')}</span>
          </div>
          <pre className="text-xs text-neutral-700 font-mono whitespace-pre-wrap">
            {JSON.stringify(h.ruleValue, null, 2)}
          </pre>
        </div>
      ))}
    </div>
  );
}

// ── Proposals awaiting a second person (SME-16, BL-467) ─────────────────────

function ProposalsCard({ canApprove, me, onDecided }: { canApprove: boolean; me: string | undefined; onDecided: () => void }) {
  const [rows, setRows] = useState<AcademicRuleProposal[] | null>(null);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [error, setError] = useState('');
  const load = useCallback(() => {
    listAcademicRuleProposals().then(setRows).catch(() => setRows([]));
  }, []);
  useEffect(() => { load(); }, [load]);
  if (!rows || rows.length === 0) return null;

  async function decide(p: AcademicRuleProposal, decisionCode: 'approved' | 'rejected') {
    setError('');
    try {
      const note = notes[p.proposalId]?.trim();
      await decideAcademicRuleProposal(p.proposalId, { decisionCode, ...(note ? { note } : {}) });
      load();
      onDecided();
    } catch (err) {
      setError(err instanceof ApiError ? (err.detail ?? err.message) : 'The decision failed');
    }
  }

  return (
    <Card className="mb-4">
      <CardHeader title="Rule changes awaiting approval" description="Calculations use a new or changed rule only once a rules approver other than its author approves it." />
      <CardBody>
        {error && <p role="alert" className="mb-2 text-sm text-danger-600">{error}</p>}
        <ul className="space-y-3">
          {rows.map((p) => {
            const v = p.proposedValue as { ruleTypeCode?: string; ruleKey?: string; ruleValue?: unknown };
            const own = p.proposedBy === me;
            return (
              <li key={p.proposalId} className="text-sm">
                <p>
                  <span className="font-medium">{p.changeKindCode === 'create' ? 'New rule' : 'Change to a rule'}</span>
                  {v.ruleTypeCode && <> · <CodeBadge entity="academic_rule" field="rule_type_code" code={v.ruleTypeCode} /></>}
                  {v.ruleKey && ` · ${v.ruleKey}`}
                  {' · proposed by '}{p.proposedBy}
                </p>
                <pre className="mt-1 text-xs text-neutral-700 whitespace-pre-wrap">{JSON.stringify(v.ruleValue ?? p.proposedValue)}</pre>
                {canApprove && (own ? (
                  <StatusNotice>You proposed this change, so another rules approver must decide it.</StatusNotice>
                ) : (
                  <div className="mt-1 flex flex-wrap items-center gap-2">
                    <Input aria-label="Note (required to reject)" placeholder="Note (required to reject)" value={notes[p.proposalId] ?? ''}
                      onChange={(e) => setNotes((n) => ({ ...n, [p.proposalId]: e.target.value }))} />
                    <Button size="sm" onClick={() => void decide(p, 'approved')}>Approve</Button>
                    <Button size="sm" variant="secondary" disabled={!notes[p.proposalId]?.trim()} onClick={() => void decide(p, 'rejected')}>Reject</Button>
                  </div>
                ))}
              </li>
            );
          })}
        </ul>
      </CardBody>
    </Card>
  );
}
