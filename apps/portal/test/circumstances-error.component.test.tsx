import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { expect, it } from 'vitest';
import { server } from '../../../test/msw-server.mjs';
import { renderWithProviders } from './render.js';
import { CircumstancesPage } from '../src/pages/CircumstancesPage.js';

const API = 'http://localhost:3000/bff/srs/api/v1';

// BL-517: a refused submission shows the API's reason, not a generic message.
it('shows the reason the API gives when a submission is refused', async () => {
  server.use(
    http.get(`${API}/students/:id/enrolments`, () => HttpResponse.json([{ enrolmentId: 'e1', programmeId: 'p1', statusCode: 'enrolled' }])),
    http.get(`${API}/module-registrations`, () => HttpResponse.json([])),
    http.get(`${API}/students/:id/exceptional-circumstances`, () => HttpResponse.json([])),
    http.post(`${API}/exceptional-circumstances/submissions`, () =>
      HttpResponse.json({ title: 'Validation error', status: 422, detail: 'The submission window for this period has closed.' }, { status: 422 })),
  );
  renderWithProviders(<CircumstancesPage />);
  await userEvent.click(await screen.findByRole('button', { name: 'Submit claim' }));
  await userEvent.type(await screen.findByRole('textbox', { name: /Description/ }), 'I was in hospital.');
  await userEvent.click(screen.getByRole('button', { name: 'Submit' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('The submission window for this period has closed.');
});
