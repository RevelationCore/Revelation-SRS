import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { server } from '../../../test/msw-server.mjs';
import { renderWithProviders } from './render.js';
import { EcDeterminationsPage } from '../src/pages/EcDeterminationsPage.js';

const API = 'http://localhost:3000/bff/srs';

const det = {
  id: 'det-1', exceptionalCircumstancesId: 'ec-1', proposedOutcomeCode: 'defer', reason: 'Internal: GP letter seen', studentReason: 'You were unwell.',
  statusCode: 'proposed', proposedBy: 'officer-1', proposedAt: '2027-11-10T10:00:00Z', recordedBy: 'officer-0', decidedBy: null, decidedAt: null, decisionReason: null,
};

describe('EC determinations', () => {
  it('shows the staff reason and the student reason apart, and the decider can reword the student reason before upholding (SME-72)', async () => {
    let body: unknown;
    server.use(
      http.get(`${API}/api/v1/fields/:entity/:field/value-set`, () => HttpResponse.json({ setCode: 'x', displayName: 'x', members: [{ code: 'defer', displayLabel: 'Deferral', description: null, sortOrder: 0 }] })),
      http.get(`${API}/api/v1/ec-determinations`, () => HttpResponse.json(body ? [] : [det])),
      http.post(`${API}/api/v1/ec-determinations/det-1/decision`, async ({ request }) => { body = await request.json(); return HttpResponse.json({ ...det, statusCode: 'upheld' }); }),
    );
    renderWithProviders(<EcDeterminationsPage />, { roles: ['ec-decision-maker'] });
    expect(await screen.findByText('Internal: GP letter seen')).toBeVisible();
    const studentReason = screen.getByLabelText(/^Reason for the student/);
    expect(studentReason).toHaveValue('You were unwell.');
    await userEvent.clear(studentReason);
    await userEvent.type(studentReason, 'You were unwell when the assessment was due.');
    await userEvent.click(screen.getByRole('button', { name: 'Uphold' }));
    await expect.poll(() => body).toEqual({ decisionCode: 'upheld', studentReason: 'You were unwell when the assessment was due.' });
  });
});
