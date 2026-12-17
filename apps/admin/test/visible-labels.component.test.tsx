import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { expect, it } from 'vitest';
import { server } from '../../../test/msw-server.mjs';
import { renderWithProviders } from './render.js';
import { ExamBoardsPage } from '../src/pages/ExamBoardsPage.js';
import { ModuleSelectionProposalsPage } from '../src/pages/ModuleSelectionProposalsPage.js';

const API = 'http://localhost:3000/bff/srs/api/v1';
const proposal = { moduleSelectionProposalId: 'proposal-1', enrolmentId: 'enrolment-1', statusCode: 'submitted', submittedAt: null, items: [{ proposalItemId: 'item-1', moduleCode: 'CS101', moduleTitle: 'Programming', validationMessages: [{ severity: 'warning', message: 'Check the timetable.' }] }] };

it('labels the exam-board year filter visibly', async () => {
  server.use(http.get(`${API}/exam-boards`, () => HttpResponse.json([])), http.get(`${API}/fields/:entity/:field/value-set`, () => HttpResponse.json({ members: [] })));
  renderWithProviders(<ExamBoardsPage />);
  expect(screen.getByLabelText('Academic year')).toBeVisible();
  expect(screen.getByText('Academic year', { selector: 'label' })).toBeVisible();
  await screen.findByText('No exam boards found.');
});

it('labels the revealed decision reason visibly and marks it required', async () => {
  server.use(http.get(`${API}/module-selection-proposals`, () => HttpResponse.json([proposal])), http.get(`${API}/fields/:entity/:field/value-set`, () => HttpResponse.json({ members: [] })));
  renderWithProviders(<ModuleSelectionProposalsPage />);
  await userEvent.click(await screen.findByRole('button', { name: 'Decide' }));
  expect(screen.getByRole('textbox', { name: 'Decision reason' })).toBeRequired();
  expect(screen.getByText('Decision reason', { selector: 'label' })).toBeVisible();
  expect(screen.getByText('Has warnings: Check the timetable.')).toBeVisible();
  expect(screen.getByText('CS101').closest('li')).toHaveTextContent('CS101 Programming');
});


it.each([['external-examiner', false], ['registry-administrator', true]])('offers New board only with create permission (%s)', async (role, allowed) => {
  server.use(http.get(`${API}/exam-boards`, () => HttpResponse.json([])), http.get(`${API}/fields/:entity/:field/value-set`, () => HttpResponse.json({ members: [] })));
  renderWithProviders(<ExamBoardsPage />, { roles: [role as string] });
  await screen.findByText('No exam boards found.');
  if (allowed) expect(await screen.findByRole('button', { name: 'New board' })).toBeVisible();
  else expect(screen.queryByRole('button', { name: 'New board' })).not.toBeInTheDocument();
});
