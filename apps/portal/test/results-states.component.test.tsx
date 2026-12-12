import { act, renderHook, screen, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { expect, it } from 'vitest';
import { server } from '../../../test/msw-server.mjs';
import { renderWithProviders } from './render.js';
import { ResultsPage } from '../src/pages/ResultsPage.js';
import { useApiData } from '../src/hooks/useApiData.js';

const API = 'http://localhost:3000/bff/srs/api/v1';

it('clears a disabled request and ignores its late response', async () => {
  let resolve!: (value: string) => void;
  const fetcher = () => new Promise<string>(r => { resolve = r; });
  const { result, rerender } = renderHook(({ fetch }) => useApiData(fetch), { initialProps: { fetch: null as (() => Promise<string>) | null } });
  expect(result.current).toEqual({ data: null, loading: false, error: null });
  rerender({ fetch: fetcher });
  expect(result.current.loading).toBe(true);
  rerender({ fetch: null });
  await act(async () => resolve('stale'));
  expect(result.current).toEqual({ data: null, loading: false, error: null });
});

it('shows an empty state when the student has no enrolment', async () => {
  server.use(http.get(`${API}/students/:id/enrolments`, () => HttpResponse.json([])));
  renderWithProviders(<ResultsPage />);
  expect(await screen.findByText('You do not have an enrolment yet.')).toBeVisible();
  expect(screen.queryByRole('status', { name: 'Loading…' })).not.toBeInTheDocument();
});

it.each([403, 500])('shows a result fetch failure (%s) instead of an empty state', async status => {
  server.use(
    http.get(`${API}/students/:id/enrolments`, () => HttpResponse.json([{ enrolmentId: 'e1', statusCode: 'enrolled' }])),
    http.get(`${API}/module-registrations`, () => HttpResponse.json([{ moduleRegistrationId: 'r1', moduleCode: 'CS101', moduleTitle: 'Programming' }])),
    http.get(`${API}/module-registrations/r1/result`, () => HttpResponse.json({ title: 'Failed', detail: 'Results could not be retrieved.' }, { status })),
  );
  renderWithProviders(<ResultsPage />);
  await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Results could not be retrieved.'));
  expect(screen.queryByText(/No published results/i)).not.toBeInTheDocument();
});

it('treats a missing result as unpublished', async () => {
  server.use(
    http.get(`${API}/students/:id/enrolments`, () => HttpResponse.json([{ enrolmentId: 'e1', statusCode: 'enrolled' }])),
    http.get(`${API}/module-registrations`, () => HttpResponse.json([{ moduleRegistrationId: 'r1' }])),
    http.get(`${API}/module-registrations/r1/result`, () => HttpResponse.json({ title: 'Not found' }, { status: 404 })),
  );
  renderWithProviders(<ResultsPage />);
  expect(await screen.findByText(/No published results/i)).toBeVisible();
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});
