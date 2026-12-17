import { fireEvent, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { Route, Routes } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import { expectNoA11yViolations } from '../../../test/axe.mjs';
import { server } from '../../../test/msw-server.mjs';
import { renderWithProviders } from './render.js';
import { StatusCasesPage } from '../src/pages/StatusCasesPage.js';
import { StatusCaseDetailPage } from '../src/pages/StatusCaseDetailPage.js';

const API = 'http://localhost:3000/bff/srs';
const ME = 'test-user-001';
const subject = { personId: 'p-1', studentNumber: 'S1001', studentName: 'Ada Lovelace', programmeCode: 'BSC-CS', programmeTitle: 'BSc CS' };

const statusCase = (overrides: Record<string, unknown> = {}) => ({
  statusCaseId: 'sc-1', businessCaseId: 'bc-1', enrolmentId: 'enr-1', personId: 'p-1', caseTypeCode: 'interruption', initiatedByCode: 'student',
  reasonCategoryCode: 'health', requestedEffectiveDate: '2027-01-10', expectedReturnDate: '2027-09-20', destinationProgrammeId: null,
  destinationModeOfStudyCode: null, relatedCaseId: null, institutionalOutcomeRef: null, statusCode: 'requested', decidedBy: null, decidedAt: null,
  decisionReason: null, approvedEffectiveDate: null, approvedReturnDate: null, enrolmentStatusTransitionId: null, createdBy: 'student-ada',
  createdAt: '2026-11-01T10:00:00Z', assessments: [], conditions: [], outstandingReturnConditions: [], subject, ...overrides,
});

const valueSets = http.get(`${API}/api/v1/fields/:entity/:field/value-set`, ({ params }) => HttpResponse.json({
  setCode: 'x', displayName: 'x',
  members: ({
    assessor_role_code: [{ code: 'academic', displayLabel: 'Academic approver' }, { code: 'compliance', displayLabel: 'UKVI compliance' }],
    outcome_code: [{ code: 'supports', displayLabel: 'Supports' }],
    condition_type_code: [{ code: 'fitness-to-study', displayLabel: 'Fitness to study' }],
  } as Record<string, Array<{ code: string; displayLabel: string }>>)[String(params['field'])]?.map((m, i) => ({ ...m, description: null, sortOrder: i })) ?? [],
}));

const renderCase = (roles: string[]) => renderWithProviders(
  <Routes><Route path="/status-cases/:statusCaseId" element={<StatusCaseDetailPage />} /></Routes>, { roles, route: '/status-cases/sc-1' },
);

describe('leaver closures (BL-230)', () => {
  it('lists leavers whose closure is not approved, oldest first, with the closure or that none opened', async () => {
    server.use(
      http.get(`${API}/api/v1/status-cases`, () => HttpResponse.json([])),
      http.get(`${API}/api/v1/leaver-closures/unclosed`, () => HttpResponse.json([
        { enrolmentId: 'e-1', personId: 'p-old', statusCode: 'withdrawn', endedOn: '2020-06-30', daysSinceEnd: 2361, closureCaseId: null, openItems: 0, studentNumber: 'S0001', studentName: 'Old Leaver' },
        { enrolmentId: 'e-2', personId: 'p-new', statusCode: 'graduated', endedOn: '2026-07-01', daysSinceEnd: 169, closureCaseId: 'sc-9', openItems: 3, studentNumber: 'S0002', studentName: 'New Graduate' },
      ])),
    );
    const { container } = renderWithProviders(<StatusCasesPage />, { roles: ['registry-administrator'] });
    expect(await screen.findByRole('heading', { name: 'Leavers without an approved closure' })).toBeVisible();
    expect(screen.getByText('Not opened')).toBeVisible();
    expect(screen.getByRole('link', { name: '3 open items' })).toHaveAttribute('href', '/status-cases/sc-9');
    expect(screen.getByRole('link', { name: 'Old Leaver' })).toHaveAttribute('href', '/students/p-old');
    await expectNoA11yViolations(container);
  });

  it('a closure shows who owns each generated item and checks the record again', async () => {
    let regenerated = false;
    const closure = statusCase({
      caseTypeCode: 'leaver-closure', initiatedByCode: 'institution', createdBy: 'system:leaver-closure', openedAutomatically: true,
      conditions: [{ conditionId: 'c-1', statusCaseId: 'sc-1', conditionTypeCode: 'fee-clearance', description: 'Finance records the final fee liability and any balance owed or refunded',
        dueDate: null, statusCode: 'open', evidenceRef: null, resolvedBy: null, resolvedAt: null, resolutionNote: null, ownerRoleCode: 'finance-administrator', sourceCode: 'generated' }],
    });
    server.use(
      http.get(`${API}/api/v1/fields/:entity/:field/value-set`, ({ params }) => HttpResponse.json({ setCode: 'x', displayName: 'x', members:
        params['field'] === 'owner_role_code' ? [{ code: 'finance-administrator', displayLabel: 'Finance administrator', description: null, sortOrder: 1 }] : [] })),
      http.get(`${API}/api/v1/status-cases/sc-1`, () => HttpResponse.json(closure)),
      http.post(`${API}/api/v1/status-cases/sc-1/closure-items`, () => { regenerated = true; return HttpResponse.json(closure); }),
    );
    renderCase(['registry-administrator']);
    expect(await screen.findByText(/Opened automatically when the enrolment ended/)).toBeVisible();
    expect(screen.getByText(/Owner: Finance administrator · Generated/)).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: 'Check the record for new items' }));
    await vi.waitFor(() => expect(regenerated).toBe(true));
  });
});

describe('status cases', () => {
  it('the worklist names each case\'s student for assessors without student-record access', async () => {
    server.use(http.get(`${API}/api/v1/status-cases`, () => HttpResponse.json([statusCase(), statusCase({ statusCaseId: 'sc-2', caseTypeCode: 'withdrawal' })])),
      http.get(`${API}/api/v1/leaver-closures/unclosed`, () => HttpResponse.json([])));
    const { container } = renderWithProviders(<StatusCasesPage />, { roles: ['programme-approver'] });
    expect((await screen.findAllByText('Ada Lovelace')).length).toBe(2);
    expect(screen.getAllByText('S1001 · BSC-CS')[0]).toBeVisible();
    await expectNoA11yViolations(container);
    await userEvent.selectOptions(screen.getByLabelText('Type:'), 'withdrawal');
    expect(screen.getAllByText('Ada Lovelace')).toHaveLength(1);
  });

  it('an assessor records advice', async () => {
    let body: unknown;
    server.use(valueSets, http.get(`${API}/api/v1/status-cases/sc-1`, () => HttpResponse.json(statusCase())),
      http.post(`${API}/api/v1/status-cases/sc-1/assessments`, async ({ request }) => { body = await request.json(); return HttpResponse.json(statusCase()); }));
    renderCase(['programme-approver']);
    await userEvent.selectOptions(await screen.findByLabelText(/Advising as/), 'academic');
    await userEvent.selectOptions(screen.getByLabelText(/^Advice/), 'supports');
    await userEvent.click(screen.getByRole('button', { name: 'Record advice' }));
    await screen.findByText('Request');
    expect(body).toEqual({ assessorRoleCode: 'academic', outcomeCode: 'supports' });
    expect(screen.queryByRole('button', { name: 'Record decision' })).toBeNull();
  });

  it('whoever opened the case is told someone else must decide it', async () => {
    server.use(valueSets, http.get(`${API}/api/v1/status-cases/sc-1`, () => HttpResponse.json(statusCase({ createdBy: ME, initiatedByCode: 'institution' }))));
    renderCase(['registry-administrator']);
    expect(await screen.findByText('You opened this case, so someone else must decide it.')).toBeVisible();
  });

  it('a registry decider approves an interruption with its return date, and a refusal is shown', async () => {
    let body: unknown;
    server.use(valueSets, http.get(`${API}/api/v1/status-cases/sc-1`, () => HttpResponse.json(statusCase())),
      http.post(`${API}/api/v1/status-cases/sc-1/decision`, async ({ request }) => {
        body = await request.json();
        return HttpResponse.json({ type: 'about:blank', title: 'Conflict', status: 409, detail: 'This student is sponsored on a Student visa: record UKVI compliance advice before deciding' }, { status: 409 });
      }));
    renderCase(['registry-administrator']);
    await userEvent.type(await screen.findByLabelText(/^Reason \(staff only\)/), 'Medical evidence seen');
    // BL-215: the last date of attendance is required, and may not be after the effective date.
    expect(screen.getByRole('button', { name: 'Record decision' })).toBeDisabled();
    fireEvent.change(screen.getByLabelText(/^Last date of attendance/), { target: { value: '2027-01-12' } });
    expect(screen.getByText('Cannot be after the effective date')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Record decision' })).toBeDisabled();
    fireEvent.change(screen.getByLabelText(/^Last date of attendance/), { target: { value: '2027-01-08' } });
    expect(screen.queryByLabelText(/^New expected end date/)).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Record decision' }));
    expect(await screen.findByText(/record UKVI compliance advice/)).toBeVisible();
    expect(body).toEqual({ decisionCode: 'approved', reason: 'Medical evidence seen', effectiveDate: '2027-01-10', returnDate: '2027-09-20', lastAttendanceDate: '2027-01-08' });
  });

  it('a case the institution started needs a reason for the student before it can be decided (SME-72)', async () => {
    let body: unknown;
    server.use(valueSets, http.get(`${API}/api/v1/status-cases/sc-1`, () => HttpResponse.json(statusCase({
      caseTypeCode: 'suspension', initiatedByCode: 'institution', expectedReturnDate: null, institutionalOutcomeRef: 'conduct-panel:1', createdBy: 'registry-1',
    }))), http.post(`${API}/api/v1/status-cases/sc-1/decision`, async ({ request }) => {
      body = await request.json();
      return HttpResponse.json(statusCase({ statusCode: 'approved' }));
    }));
    renderCase(['registry-administrator']);
    await userEvent.type(await screen.findByLabelText(/^Reason \(staff only\)/), 'Panel minute 4');
    const submit = screen.getByRole('button', { name: 'Record decision' });
    expect(submit).toBeDisabled();
    await userEvent.type(screen.getByLabelText(/^Reason for the student/), 'The conduct panel found the allegation proven.');
    fireEvent.change(screen.getByLabelText(/^Last date of attendance/), { target: { value: '2027-01-09' } });
    expect(submit).toBeEnabled();
    await userEvent.click(submit);
    await expect.poll(() => body).toEqual({ decisionCode: 'approved', reason: 'Panel minute 4', effectiveDate: '2027-01-10', studentReason: 'The conduct panel found the allegation proven.', lastAttendanceDate: '2027-01-09' });
  });

  it('a return asks for the new expected end date, after the effective date (BL-218)', async () => {
    let body: unknown;
    server.use(valueSets, http.get(`${API}/api/v1/status-cases/sc-1`, () => HttpResponse.json(statusCase({ caseTypeCode: 'return', expectedReturnDate: null }))),
      http.post(`${API}/api/v1/status-cases/sc-1/decision`, async ({ request }) => { body = await request.json(); return HttpResponse.json(statusCase({ statusCode: 'approved' })); }));
    renderCase(['registry-administrator']);
    await userEvent.type(await screen.findByLabelText(/^Reason \(staff only\)/), 'Fit to return');
    expect(screen.queryByLabelText(/^Last date of attendance/)).toBeNull();
    const submit = screen.getByRole('button', { name: 'Record decision' });
    expect(submit).toBeDisabled();
    fireEvent.change(screen.getByLabelText(/^New expected end date/), { target: { value: '2027-01-10' } });
    expect(screen.getByText('Must be after the effective date')).toBeVisible();
    fireEvent.change(screen.getByLabelText(/^New expected end date/), { target: { value: '2030-07-31' } });
    await userEvent.click(submit);
    await expect.poll(() => body).toMatchObject({ decisionCode: 'approved', expectedEndDate: '2030-07-31' });
  });
});
