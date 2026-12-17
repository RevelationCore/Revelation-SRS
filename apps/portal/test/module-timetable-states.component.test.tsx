import { screen, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { expect, it } from 'vitest';
import { server } from '../../../test/msw-server.mjs';
import { renderWithProviders } from './render.js';
import { ModulesPage } from '../src/pages/ModulesPage.js';
import { TimetablePage } from '../src/pages/TimetablePage.js';

const API = 'http://localhost:3000/bff/srs/api/v1';

it.each([['modules', ModulesPage], ['timetable', TimetablePage]] as const)('shows no enrolment instead of spinning (%s)', async (_name, Page) => {
  server.use(
    http.get(`${API}/students/:id/enrolments`, () => HttpResponse.json([])),
    http.get(`${API}/students/:id/module-registration-requests`, () => HttpResponse.json([])),
  );
  renderWithProviders(<Page />);
  await waitFor(() => expect(screen.getByText('You do not have an enrolment yet.')).toBeVisible());
});

it.each([['modules', ModulesPage], ['timetable', TimetablePage]] as const)('shows the failed enrolment lookup (%s)', async (_name, Page) => {
  server.use(
    http.get(`${API}/students/:id/enrolments`, () => HttpResponse.json({ title: 'Not found', detail: 'Your enrolment could not be loaded.' }, { status: 404 })),
    http.get(`${API}/students/:id/module-registration-requests`, () => HttpResponse.json([])),
  );
  renderWithProviders(<Page />);
  expect(await screen.findByRole('alert')).toHaveTextContent('Your enrolment could not be loaded.');
});
