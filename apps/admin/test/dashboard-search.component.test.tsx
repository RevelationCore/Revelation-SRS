import { Route, Routes } from 'react-router-dom';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { expect, it } from 'vitest';
import { server } from '../../../test/msw-server.mjs';
import { renderWithProviders } from './render.js';
import { DashboardPage } from '../src/pages/DashboardPage.js';
import { StudentsPage } from '../src/pages/StudentsPage.js';

it('carries the quick search to the student list and its API query', async () => {
  let search: string | null = null;
  server.use(
    http.get('*/api/v1/reporting/enrolment-volumes', () => HttpResponse.json({ byStatus: {}, total: 0 })),
    http.get('*/api/v1/fields/person/person_status_code/value-set', () => HttpResponse.json({ members: [] })),
    http.get('*/api/v1/students', ({ request }) => { search = new URL(request.url).searchParams.get('search'); return HttpResponse.json([]); }),
  );
  renderWithProviders(<Routes><Route path="/" element={<DashboardPage />} /><Route path="/students" element={<StudentsPage />} /></Routes>, { roles: ['registry-administrator'] });
  await userEvent.type(await screen.findByRole('textbox', { name: /Student number or name/ }), 'Smith & Jones');
  await userEvent.click(screen.getByRole('button', { name: 'View' }));
  await waitFor(() => expect(search).toBe('Smith & Jones'));
  expect(screen.getByRole('textbox', { name: 'Search students' })).toHaveValue('Smith & Jones');
});
