import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { expect, it } from 'vitest';
import { Route, Routes } from 'react-router';
import { server } from '../../../test/msw-server.mjs';
import { renderWithProviders } from './render.js';
import { StudentDetailPage } from '../src/pages/StudentDetailPage.js';

// BL-270: the error category decides who may uphold a correction, so it is
// asked for when upholding a case opened without one, and the API's reason
// for refusing is shown as it is given.

const API = 'http://localhost:3000/bff/srs/api/v1';
const ID = '9a1c2b3d-4e5f-4a6b-8c7d-0e1f2a3b4c5d';
const categories = [{ code: 'data-entry', displayLabel: 'Data entry' }, { code: 'academic-judgement', displayLabel: 'Academic judgement' }];
const statuses = [{ code: 'under-review', displayLabel: 'Under review' }, { code: 'upheld', displayLabel: 'Upheld' }, { code: 'not-upheld', displayLabel: 'Not upheld' }];
const theCase = {
  caseId: 'case-1', enrolmentId: 'enr-1', caseTypeCode: 'appeal', statusCode: 'under-review', reference: 'REF-1', description: null,
  errorCategoryCode: null, evidenceRef: null, authorisedBy: null, decidedBy: null, decisionAuthorityCode: null,
  validFrom: '2026-12-01T00:00:00.000Z', validTo: null, recordedAt: '2026-12-01T00:00:00.000Z', recordedUntil: null,
};

it('asks for the error category when upholding, and shows why the API refuses', async () => {
  const bodies: unknown[] = [];
  server.use(
    http.get(`${API}/fields/:entity/:field/value-set`, ({ params }) => HttpResponse.json({
      members: params.field === 'error_category_code' ? categories : params.field === 'status_code' && params.entity === 'post_ratification_case' ? statuses : [],
    })),
    http.get(`${API}/students/:id`, () => HttpResponse.json({ personId: ID, hesaId: null, statusCode: 'active', identity: { legalFirstName: 'Ada', legalFamilyName: 'Lovelace' } })),
    http.get(`${API}/students/:id/enrolments`, () => HttpResponse.json([{ enrolmentId: 'enr-1', programmeCode: 'P1', statusCode: 'enrolled' }])),
    http.get(`${API}/enrolments/:id/correction-cases`, () => HttpResponse.json([theCase])),
    http.get(`${API}/correction-cases/:id/amendments`, () => HttpResponse.json([])),
    http.patch(`${API}/correction-cases/:id/status`, async ({ request }) => {
      bodies.push(await request.json());
      return HttpResponse.json({ type: 'https://srs.example.com/errors/validation', title: 'Validation', status: 422,
        detail: 'An academic judgement is not changed by correction: refer it to the board to reconsider, or the student may appeal' }, { status: 422 });
    }),
  );
  renderWithProviders(<Routes><Route path="/students/:personId" element={<StudentDetailPage />} /></Routes>,
    { roles: ['exam-board-chair', 'registry-administrator'], route: `/students/${ID}` });

  await userEvent.click(await screen.findByRole('tab', { name: /corrections/i }));
  const category = await screen.findByRole('combobox', { name: /Error category \(needed to uphold\)/ });
  await userEvent.selectOptions(category, 'academic-judgement');
  await userEvent.click(screen.getByRole('button', { name: 'Upheld' }));

  await waitFor(() => expect(bodies).toEqual([{ statusCode: 'upheld', errorCategoryCode: 'academic-judgement' }]));
  expect(await screen.findByText(/not changed by correction/)).toBeInTheDocument();
}, 20_000);
