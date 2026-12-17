import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { expect, it } from 'vitest';
import { Route, Routes } from 'react-router';
import { server } from '../../../test/msw-server.mjs';
import { renderWithProviders } from './render.js';
import { StudentDetailPage } from '../src/pages/StudentDetailPage.js';
import { ModuleSelectionProposalsPage } from '../src/pages/ModuleSelectionProposalsPage.js';

// BL-514 (WCAG 2.4.3, delegate AT testing F-06): when an inline edit or a
// decision replaces the focused control, focus moves to what replaced it,
// never to the page body.

const API = 'http://localhost:3000/bff/srs/api/v1';
const ID = '9a1c2b3d-4e5f-4a6b-8c7d-0e1f2a3b4c5d';
const valueSets = http.get(`${API}/fields/:entity/:field/value-set`, () => HttpResponse.json({ members: [] }));

it('Edit moves focus into the identity form, and Save returns it to Edit', async () => {
  const student = { personId: ID, hesaId: null, statusCode: 'active', identity: { legalFirstName: 'Ada', legalFamilyName: 'Lovelace' } };
  server.use(
    valueSets,
    http.get(`${API}/students/:id`, () => HttpResponse.json(student)),
    http.patch(`${API}/students/:id/identity`, () => new HttpResponse(null, { status: 204 })),
  );
  renderWithProviders(<Routes><Route path="/students/:personId" element={<StudentDetailPage />} /></Routes>,
    { roles: ['registry-administrator'], route: `/students/${ID}` });

  await userEvent.click(await screen.findByRole('button', { name: 'Edit' }));
  expect(screen.getByRole('textbox', { name: 'Legal first name' })).toHaveFocus();

  await userEvent.click(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(screen.getByRole('button', { name: 'Edit' })).toHaveFocus());
});

const proposal = { moduleSelectionProposalId: 'proposal-1', enrolmentId: 'enrolment-1', statusCode: 'submitted', submittedAt: null, items: [] };

it('Decide moves focus to the reason, and Cancel back to Decide', async () => {
  server.use(valueSets, http.get(`${API}/module-selection-proposals`, () => HttpResponse.json([proposal])));
  renderWithProviders(<ModuleSelectionProposalsPage />);

  await userEvent.click(await screen.findByRole('button', { name: 'Decide' }));
  expect(screen.getByRole('textbox', { name: 'Decision reason' })).toHaveFocus();

  await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  expect(screen.getByRole('button', { name: 'Decide' })).toHaveFocus();
});

it('a recorded decision moves focus to its result once the row has left the list', async () => {
  let decided = false;
  server.use(
    valueSets,
    http.get(`${API}/module-selection-proposals`, () => HttpResponse.json(decided ? [] : [proposal])),
    http.post(`${API}/module-selection-proposals/:id/decision`, () => { decided = true; return HttpResponse.json({}); }),
  );
  renderWithProviders(<ModuleSelectionProposalsPage />);

  await userEvent.click(await screen.findByRole('button', { name: 'Decide' }));
  await userEvent.type(screen.getByRole('textbox', { name: 'Decision reason' }), 'Prerequisites met');
  await userEvent.click(screen.getByRole('button', { name: 'Approve' }));

  const result = await screen.findByRole('status');
  expect(result).toHaveTextContent('Proposal approved.');
  expect(result).toHaveFocus();
  expect(await screen.findByText('No proposals found.')).toBeVisible();
  expect(result).toHaveFocus();
});
