import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { expectNoA11yViolations } from '../../../test/axe.mjs';
import { server } from '../../../test/msw-server.mjs';
import { renderWithProviders } from './render.js';
import { AcademicRulesPage } from '../src/pages/AcademicRulesPage.js';

const API = 'http://localhost:3000/bff/srs';

const proposal = (over: Record<string, unknown> = {}) => ({
  proposalId: 'p-1', changeKindCode: 'create', academicRuleId: null,
  proposedValue: { ruleTypeCode: 'pass-mark', ruleKey: 'undergraduate-default', ruleValue: { mark: 45 } },
  proposedBy: 'author-1', proposedAt: '2026-12-16T10:00:00Z', statusCode: 'proposed',
  decidedBy: null, decidedAt: null, decisionNote: null, appliedRuleId: null, ...over,
});

function handlers(rows: unknown[], onDecide?: (body: unknown) => void) {
  return [
    http.get(`${API}/api/v1/fields/:entity/:field/value-set`, () => HttpResponse.json({ setCode: 'x', displayName: 'x', members: [{ code: 'pass-mark', displayLabel: 'Pass mark', description: null, sortOrder: 0 }] })),
    http.get(`${API}/api/v1/academic-rules`, () => HttpResponse.json([])),
    http.get(`${API}/api/v1/academic-rule-proposals`, () => HttpResponse.json(rows)),
    http.post(`${API}/api/v1/academic-rule-proposals/p-1/decision`, async ({ request }) => { onDecide?.(await request.json()); return HttpResponse.json(proposal({ statusCode: 'approved' })); }),
  ];
}

describe('academic rule proposals (SME-16, BL-467)', () => {
  it('a rules approver approves another person’s proposal; rejecting needs a note', async () => {
    let body: unknown;
    server.use(...handlers([proposal()], (b) => { body = b; }));
    const { container } = renderWithProviders(<AcademicRulesPage />, { roles: ['rules-approver'] });
    expect(await screen.findByRole('heading', { name: 'Rule changes awaiting approval' })).toBeVisible();
    expect(screen.getByText(/proposed by author-1/)).toBeVisible();
    expect(screen.getByRole('button', { name: 'Reject' })).toBeDisabled();
    await expectNoA11yViolations(container);
    await userEvent.click(screen.getByRole('button', { name: 'Approve' }));
    await expect.poll(() => body).toEqual({ decisionCode: 'approved' });
  });

  it('the author is told someone else must decide', async () => {
    server.use(...handlers([proposal({ proposedBy: 'test-user-001' })]));
    renderWithProviders(<AcademicRulesPage />, { roles: ['rules-approver'] });
    expect(await screen.findByText('You proposed this change, so another rules approver must decide it.')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull();
  });
});
