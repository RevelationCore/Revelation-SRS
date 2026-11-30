import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Button, CodeLabel, PageHeader, Table, TableBody, TableCell, TableHead, TableHeaderCell, TableRow,
  Tabs, TabsContent, TabsList, TabsTrigger,
} from '@revelation-srs/ui';

import { api, ApiError } from '../api/client.js';
import { useAuth } from '../auth/AuthContext.js';
import { userHasAnyPermission } from '../auth/RequirePermission.js';
import { Spinner } from '../components/Spinner.js';
import { useValueSet } from '../hooks/useValueSet.js';
import { deadlineSubjectLink } from '../lib/deadline-links.js';

interface CaseDeadline {
  id: string; processId: string; deadlineTypeCode: string; statutory: boolean;
  subjectType: string; subjectId: string; dueAt: string; statusCode: 'open' | 'missed';
  warnedAt: string | null; missedAt: string | null; ownerRoleCode: string; escalatedToRoleCode: string | null; needsAttention: boolean;
}

type Tab = 'attention' | 'open' | 'team' | 'all';
const QUERY: Record<Tab, string> = {
  attention: 'scope=mine&attention=true',
  open: 'scope=mine',
  team: 'scope=team',
  all: 'scope=all',
};

/**
 * The Deadlines queue (ADR-041): case deadlines for the caller's roles, warned
 * and missed first. A deadline is met, moved or cancelled on its case, not here.
 */
export function DeadlinesPage() {
  const { roles } = useAuth();
  const canSeeAll = userHasAnyPermission(roles, ['case-deadline:read:all']);
  const { label: typeLabel } = useValueSet('case_deadline', 'deadline_type_code');
  const [tab, setTab] = useState<Tab>('attention');
  const [rows, setRows] = useState<CaseDeadline[] | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [error, setError] = useState('');

  const load = useCallback(async (from: string | null) => {
    setError('');
    try {
      const page = await api.get<{ items: CaseDeadline[]; nextCursor: string | null }>(
        `/api/v1/case-deadlines?${QUERY[tab]}${from ? `&cursor=${encodeURIComponent(from)}` : ''}`);
      // Needs attention: missed first, then warned, each by due date (the API orders by due date).
      const items = tab === 'attention' ? [...page.items].sort((a, b) => Number(b.statusCode === 'missed') - Number(a.statusCode === 'missed')) : page.items;
      setRows((prev) => (from && prev ? [...prev, ...items] : items));
      setCursor(page.nextCursor);
    } catch (err) {
      setError(err instanceof ApiError ? (err.detail ?? err.message) : 'Failed to load deadlines');
    }
  }, [tab]);
  useEffect(() => { setRows(null); void load(null); }, [load]);

  return (
    <div>
      <PageHeader title="Deadlines" description="Case deadlines for your roles. Missed and due-soon deadlines need attention; act on the case itself." />
      <Tabs value={tab} onValueChange={(v) => setTab(v as Tab)}>
        <TabsList className="mb-4">
          <TabsTrigger value="attention">Needs attention</TabsTrigger>
          <TabsTrigger value="open">All open</TabsTrigger>
          <TabsTrigger value="team">Team</TabsTrigger>
          {canSeeAll && <TabsTrigger value="all">All</TabsTrigger>}
        </TabsList>
        {(['attention', 'open', 'team', ...(canSeeAll ? ['all'] : [])] as Tab[]).map((t) => (
          <TabsContent key={t} value={t}>{t === tab && body()}</TabsContent>
        ))}
      </Tabs>
    </div>
  );

  function body() {
    return (
      <>
      {error && <p className="mb-4 text-sm text-danger-600" role="alert">{error}</p>}
      {rows === null && !error ? <Spinner /> : rows && rows.length === 0 ? (
        <p className="text-sm text-neutral-600">No deadlines here.</p>
      ) : rows && (
        <>
          <Table>
            <TableHead>
              <TableRow>
                <TableHeaderCell>Due</TableHeaderCell>
                <TableHeaderCell>Status</TableHeaderCell>
                <TableHeaderCell>Deadline</TableHeaderCell>
                <TableHeaderCell>Process</TableHeaderCell>
                <TableHeaderCell>Owner</TableHeaderCell>
                <TableHeaderCell>Subject</TableHeaderCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {rows.map((d) => {
                const link = deadlineSubjectLink(d.subjectType, d.subjectId);
                return (
                  <TableRow key={d.id}>
                    <TableCell>{new Date(d.dueAt).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })}</TableCell>
                    <TableCell>
                      <span className={d.statusCode === 'missed' ? 'font-medium text-danger-700' : d.warnedAt ? 'font-medium text-warning-700' : 'text-neutral-700'}>
                        {d.statusCode === 'missed' ? 'Missed' : d.warnedAt ? 'Due soon' : 'Open'}
                      </span>
                    </TableCell>
                    <TableCell>
                      {typeLabel(d.deadlineTypeCode)}
                      {d.statutory && <span className="ml-2 inline-flex rounded-full bg-danger-50 px-2 py-0.5 text-xs font-medium text-danger-700">Statutory</span>}
                    </TableCell>
                    <TableCell>{d.processId}</TableCell>
                    <TableCell>
                      <CodeLabel entity="case_deadline" field="owner_role_code" code={d.ownerRoleCode} />
                      {d.escalatedToRoleCode && <span className="block text-xs text-neutral-600">Escalated to <CodeLabel entity="case_deadline" field="escalated_to_role_code" code={d.escalatedToRoleCode} /></span>}
                    </TableCell>
                    <TableCell>
                      {link ? <Link className="text-primary-700 underline" to={link}>{d.subjectType}</Link> : <span className="font-mono text-xs">{d.subjectType} {d.subjectId}</span>}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
          {cursor && <Button className="mt-4" variant="secondary" onClick={() => void load(cursor)}>Show more</Button>}
        </>
      )}
      </>
    );
  }
}
