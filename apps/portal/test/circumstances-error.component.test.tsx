import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { expect, it } from 'vitest';
import { server } from '../../../test/msw-server.mjs';
import { renderWithProviders } from './render.js';
import { CircumstancesPage } from '../src/pages/CircumstancesPage.js';

const API = 'http://localhost:3000/bff/srs/api/v1';
const WELLBEING = 'http://localhost:3000/bff/wellbeing/api/v1';

function baseHandlers() {
  return [
    http.get(`${API}/students/:id/enrolments`, () => HttpResponse.json([{ enrolmentId: 'e1', programmeId: 'p1', statusCode: 'enrolled', academicYearOfEntry: '2026-27' }])),
    http.get(`${API}/module-registrations`, () => HttpResponse.json([
      { moduleOfferingId: 'mo1', moduleCode: 'CS101', moduleTitle: 'Programming', periodCode: '2026-S1', statusCode: 'registered' },
    ])),
    http.get(`${API}/students/:id/exceptional-circumstances`, () => HttpResponse.json([])),
  ];
}

// BL-517: a refused submission shows the API's reason, not a generic message.
it('shows the reason the API gives when a submission is refused', async () => {
  server.use(
    ...baseHandlers(),
    http.get(`${WELLBEING}/ec-claims/own`, () => HttpResponse.json({ items: [] })),
    http.post(`${WELLBEING}/ec-claims/own`, () =>
      HttpResponse.json({ title: 'Validation error', status: 422, detail: 'The submission window for this period has closed.' }, { status: 422 })),
  );
  renderWithProviders(<CircumstancesPage />);
  await userEvent.click(await screen.findByRole('button', { name: 'Submit claim' }));
  await userEvent.type(await screen.findByRole('textbox', { name: /Description/ }), 'I was in hospital.');
  await userEvent.click(screen.getByRole('button', { name: 'Submit' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('The submission window for this period has closed.');
});

// BL-253: the student's account goes to the EC case system, never to core SRS.
it('sends the claim and its description to the EC case system, not to core, and lists it', async () => {
  let sent: unknown;
  let coreCalled = false;
  const claims: unknown[] = [];
  server.use(
    ...baseHandlers(),
    http.post(`${API}/exceptional-circumstances/submissions`, () => { coreCalled = true; return HttpResponse.json({}, { status: 404 }); }),
    http.get(`${WELLBEING}/ec-claims/own`, () => HttpResponse.json({ items: claims })),
    http.post(`${WELLBEING}/ec-claims/own`, async ({ request }) => {
      sent = await request.json();
      claims.push({ id: 'c1', enrolmentId: 'e1', assessmentPeriodRef: '2026-S1', affectedModuleCodes: ['CS101'], statusCode: 'submitted',
        submittedAt: '2026-12-16T10:00:00Z', evidenceDeadline: null, circumstancesNarrative: 'I was in hospital.' });
      return HttpResponse.json({ id: 'c1' }, { status: 201 });
    }),
  );
  renderWithProviders(<CircumstancesPage />);
  await userEvent.click(await screen.findByRole('button', { name: 'Submit claim' }));
  await userEvent.selectOptions(await screen.findByLabelText(/Related module/), 'mo1');
  await userEvent.type(screen.getByRole('textbox', { name: /Description/ }), 'I was in hospital.');
  await userEvent.click(screen.getByRole('button', { name: 'Submit' }));

  expect(await screen.findByText('Claims you have submitted')).toBeVisible();
  expect(sent).toEqual({ enrolmentId: 'e1', assessmentPeriodRef: '2026-S1', affectedModuleCodes: ['CS101'], circumstancesNarrative: 'I was in hospital.' });
  expect(coreCalled).toBe(false);
  expect(screen.getByText('I was in hospital.')).toBeVisible();
});

// BL-514 (F-06, F-17): opening the form moves focus to its heading, Cancel
// back to the toggle, and a submission to its confirmation, which survives
// the refresh of the claims list.
it('moves focus to the form, back to the toggle, and to the confirmation after submitting', async () => {
  const claims: unknown[] = [];
  server.use(
    ...baseHandlers(),
    http.get(`${WELLBEING}/ec-claims/own`, () => HttpResponse.json({ items: claims })),
    http.post(`${WELLBEING}/ec-claims/own`, () => {
      claims.push({ id: 'c1', enrolmentId: 'e1', assessmentPeriodRef: '2026-S1', affectedModuleCodes: [], statusCode: 'submitted',
        submittedAt: '2026-12-16T10:00:00Z', evidenceDeadline: null, circumstancesNarrative: 'I was in hospital.' });
      return HttpResponse.json({ id: 'c1' }, { status: 201 });
    }),
  );
  renderWithProviders(<CircumstancesPage />);
  await userEvent.click(await screen.findByRole('button', { name: 'Submit claim' }));
  expect(screen.getByRole('heading', { level: 2, name: /./ })).toHaveFocus();

  await userEvent.click(screen.getAllByRole('button', { name: 'Cancel' }).at(-1)!);
  expect(screen.getByRole('button', { name: 'Submit claim' })).toHaveFocus();

  await userEvent.click(screen.getByRole('button', { name: 'Submit claim' }));
  await userEvent.type(screen.getByRole('textbox', { name: /Description/ }), 'I was in hospital.');
  await userEvent.click(screen.getByRole('button', { name: 'Submit' }));
  const confirmation = await screen.findByRole('status');
  await waitFor(() => expect(confirmation).toHaveFocus());
  expect(await screen.findByText('Claims you have submitted')).toBeVisible();
  expect(confirmation).toHaveFocus();
});
