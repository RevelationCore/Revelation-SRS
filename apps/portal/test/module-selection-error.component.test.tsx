import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { expect, it } from 'vitest';
import { server } from '../../../test/msw-server.mjs';
import { renderWithProviders } from './render.js';
import { ModuleSelectionPage } from '../src/pages/ModuleSelectionPage.js';

const API = 'http://localhost:3000/bff/srs/api/v1';

it.each([
  ["No programme rule set is configured for this enrolment's programme", "Module choices for your programme aren't open online yet. Contact Registry for help choosing your modules."],
  ['The selection period has closed.', 'The selection period has closed.'],
])('explains the missing rule set without masking other errors (%s)', async (detail, expected) => {
  server.use(
    http.get(`${API}/students/:id/enrolments`, () => HttpResponse.json([{ enrolmentId: 'e1', programmeId: 'p1', statusCode: 'enrolled' }])),
    http.get(`${API}/programmes/:id`, () => HttpResponse.json({ fheqLevel: 4 })),
    http.get(`${API}/academic-periods`, () => HttpResponse.json([{ academicPeriodId: 'a1', academicYear: '2026/27', periodCode: 'Spring' }])),
    http.get(`${API}/module-selection-proposals`, () => HttpResponse.json([])),
    http.get(`${API}/module-offerings`, () => HttpResponse.json([])),
    http.post(`${API}/module-selection-proposals`, () => HttpResponse.json({ title: 'Validation error', detail }, { status: 422 })),
  );
  renderWithProviders(<ModuleSelectionPage />);
  await userEvent.selectOptions(await screen.findByRole('combobox'), 'a1');
  await userEvent.click(await screen.findByRole('button', { name: 'Start module selection' }));
  expect(await screen.findByText(expected)).toBeVisible();
});
