import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { expectNoA11yViolations } from '../../../test/axe.mjs';
import { server } from '../../../test/msw-server.mjs';
import { renderWithProviders } from './render.js';
import { DeadlinesPage } from '../src/pages/DeadlinesPage.js';

const API = 'http://localhost:3000/bff/srs';

const deadline = (over: Record<string, unknown>) => ({
  id: 'd-1', processId: 'BP-08-004', deadlineTypeCode: 'restriction-statutory-release', statutory: true,
  subjectType: 'person', subjectId: 'person-001', businessCaseId: null, dueAt: '2026-12-10T17:00:00.000Z', warnAt: null,
  statusCode: 'open', warnedAt: null, missedAt: null, ownerRoleCode: 'dpo', ownerActorId: null, escalatedToRoleCode: null, needsAttention: false,
  ...over,
});

describe('the Deadlines queue (ADR-041)', () => {
  it('shows missed deadlines first, with the statutory badge, the escalation and a link to the subject; tabs change the scope', async () => {
    const queries: string[] = [];
    server.use(http.get(`${API}/api/v1/case-deadlines`, ({ request }) => {
      const q = new URL(request.url).search;
      queries.push(q);
      return HttpResponse.json({
        items: q.includes('attention=true')
          ? [deadline({ id: 'd-warned', warnedAt: '2026-12-08T09:00:00.000Z', needsAttention: true }),
             deadline({ id: 'd-missed', statusCode: 'missed', missedAt: '2026-12-11T00:00:00.000Z', escalatedToRoleCode: 'tenant-administrator', needsAttention: true, dueAt: '2026-12-11T00:00:00.000Z' })]
          : [],
        nextCursor: null,
      });
    }));
    const { container } = renderWithProviders(<DeadlinesPage />, { roles: ['dpo'] });

    const rows = await screen.findAllByRole('row');
    expect(rows[1]).toHaveTextContent('Missed');
    expect(rows[1]).toHaveTextContent('Escalated to tenant-administrator');
    expect(rows[2]).toHaveTextContent('Due soon');
    expect(within(rows[1]!).getByText('Statutory')).toBeInTheDocument();
    expect(within(rows[1]!).getByRole('link', { name: 'person' })).toHaveAttribute('href', '/students/person-001');
    await expectNoA11yViolations(container);

    // The DPO may see every deadline; the Team tab asks for team scope.
    expect(screen.getByRole('tab', { name: 'All' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('tab', { name: 'Team' }));
    await waitFor(() => expect(queries.at(-1)).toBe('?scope=team'));
    expect(await screen.findByText('No deadlines here.')).toBeInTheDocument();
  });

  it('offers no All tab without case-deadline:read:all', async () => {
    server.use(http.get(`${API}/api/v1/case-deadlines`, () => HttpResponse.json({ items: [], nextCursor: null })));
    renderWithProviders(<DeadlinesPage />, { roles: ['regulatory-officer'] });
    expect(await screen.findByText('No deadlines here.')).toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: 'All' })).not.toBeInTheDocument();
  });
});
