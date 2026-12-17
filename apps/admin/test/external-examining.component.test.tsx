import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { expect, it } from 'vitest';
import { server } from '../../../test/msw-server.mjs';
import { renderWithProviders } from './render.js';
import { ExternalExaminingPage } from '../src/pages/ExternalExaminingPage.js';

// BL-266, BL-556: the external examiner's own screen.
const API = 'http://localhost:3000/bff/srs/api/v1';
const board = { examBoardId: 'b1', boardTypeCode: 'module', academicYear: '2027-28', academicPeriodId: 'p1', periodCode: 'S1', meetingDate: '2028-02-10', ratifiedAt: null, deferredAt: null, deferralReason: null, quorumCount: null, quorumRecordedAt: null, actorId: 'x', createdAt: '2027-01-01T00:00:00Z' };
const view = {
  examBoardId: 'b1', dataPackId: 'd1', packHash: 'h', showNames: false,
  candidates: [{
    candidate: { enrolmentId: 'e1', studentNumber: 'S1234567' },
    moduleRegistrations: [{ moduleRegistrationId: 'r1', moduleOfferingId: 'o1', statusCode: 'registered', moduleResult: { aggregateMark: 58 } }],
    exceptionalCircumstances: [{ outcomeCode: 'defer', moduleOfferingId: 'o1' }],
    misconductFindings: [{ penaltyCode: 'mark-cap', effects: [] }],
  }],
};
const valueSet = (members: Array<[string, string]>) => HttpResponse.json({ members: members.map(([code, displayLabel]) => ({ code, displayLabel })) });

function handlers(posted: unknown[]) {
  return [
    http.get(`${API}/exam-boards`, () => HttpResponse.json([board])),
    http.get(`${API}/exam-boards/b1/external-view`, () => HttpResponse.json(view)),
    http.get(`${API}/exam-boards/b1/external-examiner-signoffs`, () => HttpResponse.json([])),
    http.get(`${API}/exam-boards/b1/external-examiner-queries`, () => HttpResponse.json([])),
    http.post(`${API}/exam-boards/b1/external-examiner-signoff`, async ({ request }) => { posted.push(await request.json()); return HttpResponse.json({ signoffId: 's1' }, { status: 201 }); }),
    http.get(`${API}/fields/external_examiner_signoff/status_code/value-set`, () => valueSet([['signed-off', 'Signed off'], ['qualified', 'Signed off with qualifications'], ['withheld', 'Sign-off withheld']])),
    http.get(`${API}/fields/:entity/:field/value-set`, () => valueSet([['defer', 'Deferred'], ['mark-cap', 'Mark capped'], ['module', 'Module']])),
  ];
}

it('shows the candidates by student number with indicators, and asks for a reason before withholding', async () => {
  const posted: unknown[] = [];
  server.use(...handlers(posted));
  renderWithProviders(<ExternalExaminingPage />, { roles: ['external-examiner'] });

  expect(await screen.findByText('S1234567')).toBeVisible();
  expect(screen.getByText('Shown by student number.')).toBeVisible();

  await userEvent.selectOptions(await screen.findByLabelText(/^Sign-off/), 'withheld');
  expect(screen.getByLabelText(/^Reason/)).toBeRequired();
  await userEvent.click(screen.getByRole('button', { name: 'Record sign-off' }));
  expect(posted).toEqual([]);

  await userEvent.type(screen.getByLabelText(/^Reason/), 'The moderation sample was missing');
  await userEvent.click(screen.getByRole('button', { name: 'Record sign-off' }));
  await waitFor(() => expect(posted).toEqual([{ statusCode: 'withheld', reason: 'The moderation sample was missing' }]));
  expect(await screen.findByRole('status')).toHaveTextContent('cannot ratify');
}, 20_000);

it('says so when the examiner holds no appointment', async () => {
  server.use(http.get(`${API}/exam-boards`, () => HttpResponse.json([])));
  renderWithProviders(<ExternalExaminingPage />, { roles: ['external-examiner'] });
  expect(await screen.findByText(/You hold no current appointment/)).toBeVisible();
});
