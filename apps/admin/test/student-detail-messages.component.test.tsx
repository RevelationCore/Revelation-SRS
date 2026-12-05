import { screen } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { expect, it } from 'vitest';
import { Route, Routes } from 'react-router-dom';
import { server } from '../../../test/msw-server.mjs';
import { renderWithProviders } from './render.js';
import { StudentDetailPage } from '../src/pages/StudentDetailPage.js';

const API = 'http://localhost:3000/bff/srs/api/v1';
const ID = '9a1c2b3d-4e5f-4a6b-8c7d-0e1f2a3b4c5d';

// BL-519: no raw "Person '<uuid>' not found" on the student record.
it('explains a missing student record in plain words, without the id', async () => {
  server.use(http.get(`${API}/students/:id`, () =>
    HttpResponse.json({ title: 'Not Found', status: 404, detail: `Person '${ID}' not found` }, { status: 404 })));
  renderWithProviders(<Routes><Route path="/students/:personId" element={<StudentDetailPage />} /></Routes>,
    { roles: ['registry-administrator'], route: `/students/${ID}` });
  const alert = await screen.findByRole('alert');
  expect(alert).toHaveTextContent('This student record could not be found.');
  expect(alert).not.toHaveTextContent(ID);
});
