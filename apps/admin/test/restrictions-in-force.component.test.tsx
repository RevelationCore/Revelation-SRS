import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { expectNoA11yViolations } from '../../../test/axe.mjs';
import { server } from '../../../test/msw-server.mjs';
import { renderWithProviders } from './render.js';
import { RestrictionsInForceCard } from '../src/pages/RestrictionsInForceCard.js';

const API = 'http://localhost:3000/bff/srs';
const PERSON = '11111111-1111-1111-1111-111111111111';

describe('restrictions in force (BL-285)', () => {
  it('shows a paused person\'s released flows, releases another on an Art. 18(2) ground, and withdraws one', async () => {
    const releases = [{ releaseId: 'rel-1', flowCode: 'F-SIS-IAM-01', groundCode: 'legal-claims', releasedBy: 'dpo-1', releasedAt: '2027-01-05T10:00:00Z' }];
    const posted: Array<{ url: string; body: unknown }> = [];
    server.use(
      http.get(`${API}/api/v1/rights-restrictions`, () => HttpResponse.json({
        restrictions: [{ restrictionId: 'r-1', restrictionTypeCode: 'processing-paused', appliedAt: '2027-01-02T09:00:00Z', releases }],
        outboundFlows: ['F-SIS-IAM-01', 'F-SIS-LIB-01', 'communications'],
      })),
      http.post(`${API}/api/v1/rights-restrictions/r-1/releases`, async ({ request }) => {
        posted.push({ url: 'release', body: await request.json() });
        return HttpResponse.json({ releaseId: 'rel-2' }, { status: 201 });
      }),
      http.post(`${API}/api/v1/rights-restriction-releases/rel-1/withdraw`, () => {
        posted.push({ url: 'withdraw', body: null });
        return new HttpResponse(null, { status: 204 });
      }),
    );
    const { container } = renderWithProviders(<RestrictionsInForceCard />, { roles: ['dpo'] });
    await userEvent.type(screen.getByLabelText(/Person ID/), PERSON);
    await userEvent.click(screen.getByRole('button', { name: 'Show restrictions' }));

    const table = await screen.findByRole('table', { name: 'Flows released from this restriction' });
    expect(within(table).getByText('F-SIS-IAM-01')).toBeVisible();
    expect(await within(table).findByText(/legal claims/i)).toBeVisible();
    await expectNoA11yViolations(container);

    // An already released flow is not offered again.
    const flow = screen.getByLabelText(/Flow to release/);
    expect(within(flow).queryByRole('option', { name: 'F-SIS-IAM-01' })).toBeNull();
    await userEvent.selectOptions(flow, 'communications');
    await userEvent.selectOptions(screen.getByLabelText(/Art\. 18\(2\) ground/), 'consent');
    await userEvent.click(screen.getByRole('button', { name: 'Release flow' }));
    expect(await screen.findByText('communications released')).toBeVisible();
    expect(posted).toContainEqual({ url: 'release', body: { flowCode: 'communications', groundCode: 'consent' } });

    await userEvent.click(screen.getByRole('button', { name: 'Withdraw the release of F-SIS-IAM-01' }));
    expect(await screen.findByText('F-SIS-IAM-01 stopped again')).toBeVisible();
    expect(posted.map((p) => p.url)).toContain('withdraw');
  });

  it('says so when nothing is in force', async () => {
    server.use(http.get(`${API}/api/v1/rights-restrictions`, () => HttpResponse.json({ restrictions: [], outboundFlows: [] })));
    renderWithProviders(<RestrictionsInForceCard />, { roles: ['dpo'] });
    await userEvent.type(screen.getByLabelText(/Person ID/), PERSON);
    await userEvent.click(screen.getByRole('button', { name: 'Show restrictions' }));
    expect(await screen.findByText('No restriction is in force for this person.')).toBeVisible();
  });
});
