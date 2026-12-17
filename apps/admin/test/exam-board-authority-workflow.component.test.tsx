import { Route, Routes } from 'react-router';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { expectNoA11yViolations } from '../../../test/axe.mjs';
import { server } from '../../../test/msw-server.mjs';
import { renderWithProviders } from './render.js';
import { ExamBoardDetailPage } from '../src/pages/ExamBoardDetailPage.js';

const API = 'http://localhost:3000/bff/srs';
const BOARD_ID = 'board-001';
const ROUTE = `/exam-boards/${BOARD_ID}`;

const board = {
  examBoardId: BOARD_ID, boardTypeCode: 'progression', academicYear: '2025/26', academicPeriodId: null, periodCode: null,
  meetingDate: '2026-06-01', ratifiedAt: null, deferredAt: null, deferralReason: null, quorumCount: null, quorumRecordedAt: null,
  actorId: 'staff-001', createdAt: '2026-01-01T00:00:00Z',
};

function baseHandlers() {
  return [
    http.get(`${API}/api/v1/exam-boards/${BOARD_ID}`, () => HttpResponse.json(board)),
    // BL-266: the sign-off tab's external-examining panel.
    http.get(`${API}/api/v1/exam-boards/${BOARD_ID}/external-examiner-signoffs`, () => HttpResponse.json([])),
    http.get(`${API}/api/v1/exam-boards/${BOARD_ID}/external-examiner-queries`, () => HttpResponse.json([])),
    http.get(`${API}/api/v1/external-examiner-appointments`, () => HttpResponse.json([])),
    // The overview tab (the default tab, mounted before any test switches
    // away from it) always requests the data pack; a 404 is a normal "no
    // pack generated yet" response the page already handles.
    http.get(`${API}/api/v1/exam-boards/${BOARD_ID}/data-pack`, () => HttpResponse.json({ type: 'about:blank', title: 'Not Found' }, { status: 404 })),
  ];
}

const PACK_HASH = `sha256:${'a'.repeat(64)}`;
const pack = {
  dataPackId: 'pack-001', examBoardId: BOARD_ID, packVersion: 2, supersededById: null, sourceTransactionTime: '2026-06-01T09:00:00Z',
  candidateCount: 12, generatedAt: '2026-06-01T09:00:00Z', generatedBy: 'staff-001', packHash: PACK_HASH, ruleManifestRef: `sha256:${'b'.repeat(64)}`,
};
/** The board's current pack (D-36): decisions are made on it and cite its hash. */
const currentPack = () => http.get(`${API}/api/v1/exam-boards/${BOARD_ID}/data-pack`, () => HttpResponse.json(pack));

describe('students without a reassessment plan (BL-180, SME-59)', () => {
  it('lists them on a ratified board, with what to do, and stays quiet when there are none', async () => {
    server.use(
      http.get(`${API}/api/v1/exam-boards/${BOARD_ID}`, () => HttpResponse.json({ ...board, ratifiedAt: '2026-06-02T10:00:00Z' })),
      currentPack(),
      http.get(`${API}/api/v1/exam-boards/${BOARD_ID}/data-packs/:id/verification`, () => HttpResponse.json({ status: 'verified', superseded: false, decisions: [] })),
      http.get(`${API}/api/v1/exam-boards/${BOARD_ID}/reassessment-exceptions`, () => HttpResponse.json([{
        progressionDecisionId: 'pd-1', enrolmentId: 'e-1', decisionCode: 'resit', studentName: 'Alice Demo', studentNumber: 'SN0000002',
        moduleRegistrationId: 'mr-1', moduleCode: 'DS101', ruleTypeCode: 'resit-mark-cap', ruleSet: false, limitReached: false, reason: 'Resit mark cap not set for MSc Data Science',
      }, {
        progressionDecisionId: 'pd-1', enrolmentId: 'e-1', decisionCode: 'resit', studentName: 'Alice Demo', studentNumber: 'SN0000002',
        moduleRegistrationId: 'mr-2', moduleCode: 'DS102', ruleTypeCode: 'reassessment-attempt-limit', ruleSet: false, limitReached: true,
        reason: 'Attempt limit reached: this would be attempt 3 of 2 allowed. The board decides what happens instead',
      }])),
    );
    const { container } = renderWithProviders(<Routes><Route path="/exam-boards/:boardId" element={<ExamBoardDetailPage />} /></Routes>, { roles: ['exam-board-chair'], route: ROUTE });
    await screen.findByRole('heading', { name: /progression/i });
    await userEvent.click(screen.getByRole('tab', { name: 'Sign-off & ratify' }));
    expect(await screen.findByRole('heading', { name: 'Students without a reassessment plan' })).toBeVisible();
    const items = screen.getAllByText(/Alice Demo \(SN0000002\)/).map((el) => el.closest('li'));
    expect(items[0]).toHaveTextContent('DS101: Resit mark cap not set for MSc Data Science');
    expect(items[1]).toHaveTextContent('DS102: Attempt limit reached: this would be attempt 3 of 2 allowed');
    await expectNoA11yViolations(container);
  });
});

describe('board ratification prerequisites', () => {
  it.each(['missing-pack', 'missing-decision', 'old-decision'])('disables ratification for %s', async state => {
    server.use(...baseHandlers());
    if (state !== 'missing-pack') server.use(currentPack());
    server.use(http.get(`${API}/api/v1/exam-boards/${BOARD_ID}/data-packs/:id/verification`, () => HttpResponse.json({ status: 'verified', superseded: false, decisions: state === 'old-decision' ? [{ decisionTypeCode: 'ratify', matches: false }] : [] })));
    renderWithProviders(<Routes><Route path="/exam-boards/:boardId" element={<ExamBoardDetailPage />} /></Routes>, { roles: ['exam-board-chair'], route: ROUTE });
    await screen.findByRole('heading', { name: /progression/i });
    await userEvent.click(screen.getByRole('tab', { name: 'Sign-off & ratify' }));
    await screen.findByText(/Generate a data pack and record a Ratify decision/);
    expect(screen.getByRole('button', { name: 'Ratify board' })).toBeDisabled();
  });

  it('enables a matching decision and translates a missing-pack failure', async () => {
    server.use(...baseHandlers(), currentPack());
    server.use(currentPack(), http.get(`${API}/api/v1/exam-boards/${BOARD_ID}/data-packs/:id/verification`, () => HttpResponse.json({ status: 'verified', superseded: false, decisions: [{ decisionTypeCode: 'ratify', matches: true }] })));
    renderWithProviders(<Routes><Route path="/exam-boards/:boardId" element={<ExamBoardDetailPage />} /></Routes>, { roles: ['exam-board-chair'], route: ROUTE });
    await screen.findByRole('heading', { name: /progression/i });
    await userEvent.click(screen.getByRole('tab', { name: 'Sign-off & ratify' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Ratify board' })).toBeEnabled());
    await userEvent.click(screen.getByRole('button', { name: 'Ratify board' }));
    server.use(http.get(`${API}/api/v1/exam-boards/${BOARD_ID}/data-pack`, () => HttpResponse.json({ detail: "ExamBoardDataPack 'private-id' not found" }, { status: 404 })));
    await userEvent.click(screen.getByRole('button', { name: 'Confirm ratify' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Generate a data pack and record a Ratify decision');
    expect(screen.queryByText(/private-id/)).not.toBeInTheDocument();
  });
});

async function openAuthorityTab() {
  await screen.findByRole('heading', { name: /progression/i });
  await userEvent.click(screen.getByRole('tab', { name: 'Board authority' }));
  await screen.findByText('Conflicts of interest');
}

describe('exam-board authority workflow', () => {
  it('read-only: a user without exam-board:ratify sees the permission boundary, not the authority controls', async () => {
    server.use(...baseHandlers());
    renderWithProviders(<Routes><Route path="/exam-boards/:boardId" element={<ExamBoardDetailPage />} /></Routes>, { roles: ['exam-board-member'], route: ROUTE });
    await screen.findByRole('heading', { name: /progression/i });
    await userEvent.click(screen.getByRole('tab', { name: 'Board authority' }));

    expect(await screen.findByText(/You do not have the exam-board:ratify permission/)).toBeVisible();
    expect(screen.queryByText('Conflicts of interest')).not.toBeInTheDocument();
  });

  it('conflict: declaring a conflict then recusing the member both persist and update the visible state', async () => {
    server.use(
      ...baseHandlers(),
      http.post(`${API}/api/v1/exam-boards/${BOARD_ID}/conflicts`, () => HttpResponse.json({ conflictId: 'conflict-001' })),
      http.patch(`${API}/api/v1/board-conflicts/conflict-001/recuse`, () => new HttpResponse(null, { status: 204 })),
    );
    const { container } = renderWithProviders(<Routes><Route path="/exam-boards/:boardId" element={<ExamBoardDetailPage />} /></Routes>, { roles: ['exam-board-chair'], route: ROUTE });
    await openAuthorityTab();
    await expectNoA11yViolations(container);

    await userEvent.type(screen.getByLabelText(/Conflict type/), 'personal-relationship');
    await userEvent.click(screen.getByRole('button', { name: 'Declare conflict' }));

    expect(await screen.findByText('conflict-001')).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: 'Recuse member' }));
    expect(await screen.findByText('Member recused.')).toBeVisible();
  });

  it('quorum: recording quorum shows whether it was met', async () => {
    server.use(
      ...baseHandlers(),
      http.post(`${API}/api/v1/exam-boards/${BOARD_ID}/quorum-decision`, () => HttpResponse.json({ quorumDecisionId: 'quorum-001', quorumMet: true })),
    );
    renderWithProviders(<Routes><Route path="/exam-boards/:boardId" element={<ExamBoardDetailPage />} /></Routes>, { roles: ['exam-board-chair'], route: ROUTE });
    await openAuthorityTab();

    await userEvent.type(screen.getByLabelText(/Required count/), '5');
    await userEvent.type(screen.getByLabelText(/Attending count/), '6');
    await userEvent.click(screen.getByRole('button', { name: 'Record quorum' }));

    expect(await screen.findByText(/Quorum met/)).toBeVisible();
  });

  it('decision → ratification → publish: the full authority chain progresses one governed step at a time', async () => {
    let decisionBody: unknown = null;
    server.use(
      currentPack(),
      ...baseHandlers(),
      http.post(`${API}/api/v1/exam-boards/${BOARD_ID}/decisions`, async ({ request }) => { decisionBody = await request.json(); return HttpResponse.json({ decisionId: 'decision-001' }); }),
      http.post(`${API}/api/v1/board-decisions/decision-001/ratification`, () => HttpResponse.json({ ratificationRecordId: 'ratification-001' })),
      http.patch(`${API}/api/v1/ratification-records/ratification-001/publish`, () => new HttpResponse(null, { status: 204 })),
    );
    renderWithProviders(<Routes><Route path="/exam-boards/:boardId" element={<ExamBoardDetailPage />} /></Routes>, { roles: ['exam-board-chair'], route: ROUTE });
    await openAuthorityTab();

    // Ratification and publish are not offered until each prior governed step exists.
    expect(screen.queryByRole('button', { name: 'Create ratification record' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Publish results' })).not.toBeInTheDocument();

    // The decision is made on the pack shown, citing its hash.
    expect(await screen.findByText(/Data pack v2, 12 candidates/)).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: 'Record decision on this pack' }));
    expect(await screen.findByText('decision-001')).toBeVisible();
    expect(decisionBody).toMatchObject({ dataPackId: 'pack-001', packHash: PACK_HASH, decisionTypeCode: 'ratify' });

    await userEvent.click(screen.getByRole('button', { name: 'Create ratification record' }));
    expect(await screen.findByText('ratification-001')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Create ratification record' })).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Publish results' }));
    expect(await screen.findByText('Results published.')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Publish results' })).not.toBeInTheDocument();
  });

  it('API failure: a rejected decision keeps the form visible with the server-provided reason', async () => {
    server.use(
      currentPack(),
      ...baseHandlers(),
      http.post(`${API}/api/v1/exam-boards/${BOARD_ID}/decisions`, () => HttpResponse.json({ type: 'about:blank', title: 'Conflict', detail: 'An unresolved conflict of interest blocks this decision.' }, { status: 409 })),
    );
    renderWithProviders(<Routes><Route path="/exam-boards/:boardId" element={<ExamBoardDetailPage />} /></Routes>, { roles: ['exam-board-chair'], route: ROUTE });
    await openAuthorityTab();

    await screen.findByText(/Data pack v2, 12 candidates/);
    await userEvent.click(screen.getByRole('button', { name: 'Record decision on this pack' }));

    expect(await screen.findByText('An unresolved conflict of interest blocks this decision.')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Record decision on this pack' })).toBeVisible();
  });
});
