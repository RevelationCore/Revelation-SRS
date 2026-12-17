import { Route, Routes } from 'react-router';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it, vi } from 'vitest';
import { expectNoA11yViolations } from '../../../test/axe.mjs';
import { server } from '../../../test/msw-server.mjs';
import { renderWithProviders } from './render.js';
import { AdjustmentRequestPage } from '../src/pages/AdjustmentRequestPage.js';
import { AdjustmentCaseDetailPage } from '../src/pages/AdjustmentCaseDetailPage.js';

const WELLBEING_API = 'http://localhost:3000/bff/wellbeing';
const PERSON_ID = 'test-student-001';
const NEW_CASE_ID = 'new-case-001';

function renderApp() {
  return renderWithProviders(
    <Routes>
      <Route path="/adjustments/request" element={<AdjustmentRequestPage />} />
      <Route path="/adjustments/requests/:caseId" element={<AdjustmentCaseDetailPage />} />
    </Routes>,
    { route: '/adjustments/request' },
  );
}

describe('adjustment request workflow — student portal', () => {
  it('submits a request and navigates to the new case, showing it is open for evidence', async () => {
    server.use(
      http.post(`${WELLBEING_API}/api/v1/adjustment-cases`, async ({ request }) => {
        const body = await request.json() as { personId: string; adjustmentTypeCode: string };
        expect(body.personId).toBe(PERSON_ID);
        return HttpResponse.json({ id: NEW_CASE_ID }, { status: 201 });
      }),
      http.get(`${WELLBEING_API}/api/v1/adjustment-cases/${NEW_CASE_ID}`, () => HttpResponse.json({
        id: NEW_CASE_ID,
        personId: PERSON_ID,
        adjustmentTypeCode: 'exam-time',
        statusCode: 'referral_received',
        recommendedAdjustment: null,
        rationale: 'I need extra time due to my condition.',
        validFrom: '2026-06-01T00:00:00Z',
        evidence: [{ id: 'e1', evidenceTypeCode: 'medical-letter', uploadedAt: '2026-12-05T00:00:00Z', documentStatusCode: 'clean' }],
      })),
    );

    const { container } = renderApp();

    await userEvent.type(screen.getByLabelText(/tell us why you need this adjustment/i), 'I need extra time due to my condition.');
    await userEvent.click(screen.getByRole('button', { name: /submit request/i }));

    await screen.findByRole('heading', { name: /your adjustment request/i });
    expect(await screen.findByRole('button', { name: /Download .+/ })).toBeVisible();
    expect(screen.getByRole('button', { name: /Remove .+/ })).toBeVisible();
    expect(screen.getByText(/being reviewed/i)).toBeInTheDocument();
    expect(screen.getByText('I need extra time due to my condition.')).toBeInTheDocument();

    // Evidence upload is offered while the request is open
    expect(screen.getByLabelText(/^file$/i)).toBeInTheDocument();

    await expectNoA11yViolations(container);
  });

  it('shows the submit-error message when the request fails', async () => {
    server.use(
      http.post(`${WELLBEING_API}/api/v1/adjustment-cases`, () =>
        HttpResponse.json({ error: 'Could not create case' }, { status: 500 })),
    );

    renderApp();
    await userEvent.click(screen.getByRole('button', { name: /submit request/i }));

    await screen.findByRole('alert');
  });

  it('accepting an exam arrangement needs agreement to share; a review can be asked for with a reason (BL-241)', async () => {
    const posts: Array<{ url: string; body: unknown }> = [];
    let answered = false;
    server.use(
      http.get(`${WELLBEING_API}/api/v1/adjustment-cases/case-241`, () => HttpResponse.json({
        id: 'case-241', personId: PERSON_ID, adjustmentTypeCode: 'exam-time', statusCode: 'approved', recommendedAdjustment: '25% extra time',
        rationale: null, validFrom: '2026-09-01', evidence: [],
        offer: { offerId: 'o-1', adjustmentTypeCode: 'extra-time', assessmentAffecting: true, offeredAt: '2026-12-17T10:00:00Z', respondBy: null,
          responseCode: answered ? 'accepted' : null, shareAgreed: answered ? true : null, respondedAt: null },
      })),
      http.post(`${WELLBEING_API}/api/v1/adjustment-cases/case-241/offer-response`, async ({ request }) => {
        posts.push({ url: 'offer', body: await request.json() }); answered = true;
        return HttpResponse.json({ status: 'accepted', delivery: 'delivered' });
      }),
      http.post(`${WELLBEING_API}/api/v1/adjustment-cases/case-241/request-review`, async ({ request }) => {
        posts.push({ url: 'review', body: await request.json() });
        return new HttpResponse(null, { status: 204 });
      }),
    );
    const { container } = renderWithProviders(
      <Routes><Route path="/adjustments/requests/:caseId" element={<AdjustmentCaseDetailPage />} /></Routes>,
      { route: '/adjustments/requests/case-241' },
    );

    expect(await screen.findByText(/put in place only once you accept it/)).toBeVisible();
    const accept = screen.getByRole('button', { name: 'Accept' });
    expect(accept).toBeDisabled();
    await expectNoA11yViolations(container);
    await userEvent.click(screen.getByLabelText(/I agree that the type and scope/));
    await userEvent.click(accept);
    expect(await screen.findByText('You accepted this adjustment.')).toBeVisible();
    expect(posts[0]).toEqual({ url: 'offer', body: { response: 'accept', shareAgreed: true } });

    await userEvent.type(screen.getByLabelText('What would you like reviewed?'), 'My exams are now online');
    await userEvent.click(screen.getByRole('button', { name: 'Ask for a review' }));
    await vi.waitFor(() => expect(posts[1]).toEqual({ url: 'review', body: { reason: 'My exams are now online' } }));
  });
});
