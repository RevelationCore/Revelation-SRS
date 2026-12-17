import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { expectNoA11yViolations } from '../../../test/axe.mjs';
import { server } from '../../../test/msw-server.mjs';
import { renderWithProviders } from './render.js';
import { RightsRequestClockCard } from '../src/pages/RightsRequestClockCard.js';

const API = 'http://localhost:3000/bff/srs';
const route = {
  controller: 'You can complain to us about how we handled your request.',
  supervisoryAuthority: { name: "Information Commissioner's Office", url: 'https://ico.org.uk/make-a-complaint/', telephone: '0303 123 1113' },
  judicialRemedy: 'You can also apply to a court.',
};
const detail = (over: Record<string, unknown>) => ({
  individualRightsRequestId: 'rr-1', personId: 'p-1', requestTypeCode: 'access', statusCode: 'open', ownerId: 'dpo-01',
  receivedAt: '2026-12-01T09:00:00.000Z', statutoryDeadlineDate: '2027-01-04', processId: 'BP-08-003',
  clockPausedAt: null, clockPauseReasonCode: null, pausedDays: 0, extensionMonths: 0, extensionReasonCode: null, extensionPersonInformedAt: null,
  acknowledgedAt: null, decided: false,
  process: { processId: 'BP-08-003', article: 'UK GDPR Art. 15', onDecision: 'Send the person a copy of their data.' },
  decision: null, complaintRoute: route,
  ...over,
});

describe('a rights request\'s statutory clock on screen (BL-623)', () => {
  it('shows the deadline, and stops the clock with a reason', async () => {
    let current = detail({});
    const paused: unknown[] = [];
    server.use(
      http.get(`${API}/api/v1/rights-requests/rr-1`, () => HttpResponse.json(current)),
      http.post(`${API}/api/v1/rights-requests/rr-1/clock-pause`, async ({ request }) => {
        paused.push(await request.json());
        current = detail({ clockPausedAt: '2026-12-02T10:00:00.000Z', clockPauseReasonCode: 'awaiting-identity' });
        return new HttpResponse(null, { status: 204 });
      }),
    );
    const { container } = renderWithProviders(<RightsRequestClockCard requestId="rr-1" />, { roles: ['dpo'] });
    expect(await screen.findByText('4 Jan 2027')).toBeInTheDocument();
    expect(screen.getByText('UK GDPR Art. 15, process BP-08-003.')).toBeInTheDocument();
    await expectNoA11yViolations(container);

    await userEvent.click(screen.getByRole('button', { name: 'Stop the clock' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Choose why the clock is stopped.');
    await userEvent.selectOptions(screen.getByLabelText('Stop the clock because'), 'awaiting-identity');
    await userEvent.click(screen.getByRole('button', { name: 'Stop the clock' }));
    await waitFor(() => expect(paused).toEqual([{ reasonCode: 'awaiting-identity' }]));
    expect(await screen.findByRole('button', { name: 'Restart the clock' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Extend by two months' })).not.toBeInTheDocument();
  });

  it('a complaint is acknowledged, not stopped or extended', async () => {
    server.use(http.get(`${API}/api/v1/rights-requests/rr-1`, () => HttpResponse.json(detail({
      requestTypeCode: 'complaint', process: { processId: 'BP-08-003', article: 'DPA 2018 s.164A', onDecision: 'Tell the person the outcome.' },
    }))));
    renderWithProviders(<RightsRequestClockCard requestId="rr-1" />, { roles: ['dpo'] });
    expect(await screen.findByText('Acknowledge by')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Record acknowledgement' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Stop the clock' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Extend by two months' })).not.toBeInTheDocument();
  });

  it('a decided request shows its reason, exemptions and the route to complain to the ICO', async () => {
    server.use(http.get(`${API}/api/v1/rights-requests/rr-1`, () => HttpResponse.json(detail({
      decided: true,
      decision: {
        decisionId: 'd-1', decisionTypeCode: 'partially-granted', decisionReasonCode: 'exemption-applies', exemptionCodes: ['sch2-para16-third-party'],
        legalBasis: null, decidedBy: 'dpo-01', decidedAt: '2026-12-20T10:00:00.000Z',
      },
    }))));
    renderWithProviders(<RightsRequestClockCard requestId="rr-1" />, { roles: ['dpo'] });
    expect(await screen.findByText(/third-party data/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'https://ico.org.uk/make-a-complaint/' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Stop the clock' })).not.toBeInTheDocument();
  });
});
