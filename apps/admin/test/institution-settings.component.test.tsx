import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { expectNoA11yViolations } from '../../../test/axe.mjs';
import { server } from '../../../test/msw-server.mjs';
import { renderWithProviders } from './render.js';
import { TenantConfigPage } from '../src/pages/TenantConfigPage.js';

const API = 'http://localhost:3000/bff/srs/api/v1';

const base = {
  defaultRationale: 'Why the product chose it.', effect: 'What it changes.', consequence: 'What changing it means.',
  owner: 'Academic Registrar', setupDecision: false, checklistItem: null, reference: 'SME-38', lastChange: null,
};
const catalogue = {
  sections: [
    { code: 'access', title: 'Account access for leavers', description: 'How long leavers keep access.' },
    { code: 'privacy', title: 'Privacy', description: 'Protection for small groups.' },
  ],
  settings: [
    { ...base, key: 'access.graceDays.withdrawn', section: 'access', label: 'Account access after withdrawal', purpose: 'How long a withdrawn student keeps access.',
      type: { kind: 'integer', min: 0, max: 3660, unit: 'days' }, default: 90, value: 45, source: 'institution', checklistItem: 'A-61',
      lastChange: { changedBy: 'Pat Admin', changedAt: '2026-12-01T10:00:00.000Z' } },
    { ...base, key: 'access.graceDays.graduated', section: 'access', label: 'Account access after graduation', purpose: 'How long a graduate keeps access.',
      type: { kind: 'integer', min: 0, max: 3660, unit: 'days' }, default: 90, value: 90, source: 'product-default', checklistItem: 'A-61' },
    { ...base, key: 'privacy.restriction.notifyRecipientsOnLift', section: 'privacy', label: 'Tell recipients when a restriction is lifted',
      purpose: 'Whether recipients are told.', type: { kind: 'boolean' }, default: true, value: true, source: 'product-default' },
    { ...base, key: 'privacy.aggregate.minimumCellSize', section: 'privacy', label: 'Smallest group shown in reports', purpose: 'The smallest group a report shows.',
      type: { kind: 'integer', min: 1, max: 100, unit: 'people' }, default: 5, value: 5, source: 'product-default', checklistItem: 'A-92' },
  ],
  unrecognised: ['legacyKey'],
};

const handlers = () => [
  http.get(`${API}/tenant/configuration/catalogue`, () => HttpResponse.json(catalogue)),
  http.get(`${API}/programmes`, () => HttpResponse.json([])),
];

describe('Institution settings (BL-633)', () => {
  it('explains each setting, its default and the value in force, without a11y violations', async () => {
    server.use(...handlers());
    const { container } = renderWithProviders(<TenantConfigPage />, { roles: ['tenant-administrator'] });
    const field = await screen.findByRole('spinbutton', { name: 'Account access after withdrawal' });
    expect(field).toHaveValue(45);
    expect(field).toHaveAccessibleDescription(/How long a withdrawn student keeps access\. Product default: 90 days\. Why the product chose it\./);
    expect(screen.getByText('Your institution’s value')).toBeVisible();
    expect(screen.getByText(/values? this system does not recognise.*legacyKey/)).toBeVisible();
    expect(screen.getByText('By Pat Admin on 1 Dec 2026')).toBeInTheDocument();
    await expectNoA11yViolations(container);
  });

  it('filters to adoption-checklist settings not yet decided', async () => {
    server.use(...handlers());
    renderWithProviders(<TenantConfigPage />, { roles: ['tenant-administrator'] });
    await userEvent.click(await screen.findByLabelText(/Only adoption-checklist settings not yet decided \(2\)/));
    expect(screen.getByText('Showing 2 of 4 settings.')).toBeVisible();
    expect(screen.queryByRole('heading', { name: 'Account access after withdrawal' })).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Account access after graduation' })).toBeVisible();
  });

  it('saves a section: own values are sent, settings on the default are left out', async () => {
    let body: unknown;
    server.use(...handlers(), http.put(`${API}/tenant/configuration/sections/access`, async ({ request }) => { body = await request.json(); return HttpResponse.json({}); }));
    renderWithProviders(<TenantConfigPage />, { roles: ['tenant-administrator'] });
    const field = await screen.findByRole('spinbutton', { name: 'Account access after withdrawal' });
    await userEvent.clear(field);
    await userEvent.type(field, '60');
    await userEvent.click(screen.getByRole('button', { name: 'Save account access for leavers settings' }));
    expect(await screen.findByText('Account access for leavers settings saved.')).toBeVisible();
    expect(body).toEqual({ values: { 'access.graceDays.withdrawn': 60 } });
  });

  it('keeps unsaved edits when the search or a filter changes (IS-02)', async () => {
    server.use(...handlers());
    renderWithProviders(<TenantConfigPage />, { roles: ['tenant-administrator'] });
    const field = await screen.findByRole('spinbutton', { name: 'Account access after withdrawal' });
    await userEvent.clear(field);
    await userEvent.type(field, '61');
    await userEvent.type(screen.getByRole('searchbox', { name: 'Search settings' }), 'privacy');
    await userEvent.clear(screen.getByRole('searchbox', { name: 'Search settings' }));
    expect(await screen.findByRole('spinbutton', { name: 'Account access after withdrawal' })).toHaveValue(61);
  });

  it('names repeated controls by their setting (IS-06)', async () => {
    server.use(...handlers());
    renderWithProviders(<TenantConfigPage />, { roles: ['tenant-administrator'] });
    expect(await screen.findByRole('checkbox', { name: 'Use the product default Account access after graduation' })).toBeChecked();
    expect(screen.getByRole('spinbutton', { name: 'Account access after graduation' })).toHaveAccessibleDescription(/days, from 0 to 3660$/);
  });

  it('shows each problem the API names against its setting', async () => {
    server.use(...handlers(), http.put(`${API}/tenant/configuration/sections/access`, () => HttpResponse.json({
      type: 'about:blank', title: 'Validation error', status: 422, detail: 'The settings were not saved.',
      errors: [{ field: 'access.graceDays.graduated', message: 'Must be a whole number from 0 to 3660 (days)' }],
    }, { status: 422 })));
    renderWithProviders(<TenantConfigPage />, { roles: ['tenant-administrator'] });
    const card = (await screen.findByRole('region', { name: 'Account access for leavers' }));
    // Graduation is on the product default: untick it so the section has a change to save.
    await userEvent.click(within(card).getByRole('checkbox', { name: 'Use the product default Account access after graduation' }));
    await userEvent.click(within(card).getByRole('button', { name: 'Save account access for leavers settings' }));
    const alert = await within(card).findByRole('alert');
    expect(alert).toHaveFocus();
    expect(alert).toHaveTextContent(/One setting needs correcting:\s*Account access after graduation: Must be a whole number from 0 to 3660 \(days\)/);
    expect(within(card).getByRole('spinbutton', { name: 'Account access after graduation' })).toHaveAccessibleDescription(/Must be a whole number from 0 to 3660 \(days\)/);
  });

  it('a reader without config:write sees the values in force and cannot save', async () => {
    server.use(...handlers());
    renderWithProviders(<TenantConfigPage />, { roles: ['registry-administrator'] });
    expect((await screen.findAllByText(/In force:/)).length).toBe(4);
    expect(screen.queryByRole('button', { name: /^Save / })).not.toBeInTheDocument();
    expect(screen.getByText(/a tenant administrator changes them/)).toBeVisible();
  });
});
