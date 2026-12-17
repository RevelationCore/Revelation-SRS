import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it, vi } from 'vitest';
import { expectNoA11yViolations } from '../../../test/axe.mjs';
import { server } from '../../../test/msw-server.mjs';
import { renderWithProviders } from './render.js';
import { NewTenantForm } from '../src/pages/TenantConfigPage.js';

const API = 'http://localhost:3000/bff/srs';

const MEMBERS: Record<string, Array<[string, string]>> = {
  nation_code: [['england', 'England'], ['scotland', 'Scotland'], ['wales', 'Wales']],
  ofs_registration_category_code: [['approved-fee-cap', 'Approved (fee cap)'], ['not-registered', 'Not registered with the OfS']],
  provider_type_code: [['university', 'University or other higher education institution']],
};

function handlers(onCreate: (body: unknown) => Response | Promise<Response>) {
  return [
    http.get(`${API}/api/v1/fields/:entity/:field/value-set`, ({ params }) => HttpResponse.json({
      setCode: 'x', displayName: 'x',
      members: (MEMBERS[params['field'] as string] ?? []).map(([code, displayLabel], i) => ({ code, displayLabel, description: null, sortOrder: i })),
    })),
    http.post(`${API}/api/v1/tenants`, async ({ request }) => onCreate(await request.json())),
  ];
}

describe('provisioning a production tenant (SME-45, BL-555)', () => {
  it('sends the jurisdiction declaration with the tenant, with its locations outside the nation', async () => {
    let body: unknown;
    server.use(...handlers((b) => { body = b; return HttpResponse.json({ tenantId: 't-1' }, { status: 201 }); }));
    const onCreated = vi.fn(async () => {});
    const { container } = renderWithProviders(<NewTenantForm onCreated={onCreated} onCancel={() => {}} />, { roles: ['system-administrator'] });
    await screen.findByRole('option', { name: 'England' });
    await expectNoA11yViolations(container);

    await userEvent.type(screen.getByLabelText(/^Slug/), 'NEWU');
    await userEvent.type(screen.getByLabelText(/^Name/), 'New University');
    await userEvent.selectOptions(screen.getByLabelText(/Nation of registration/), 'england');
    await userEvent.selectOptions(screen.getByLabelText(/OfS registration category/), 'approved-fee-cap');
    await userEvent.selectOptions(screen.getByLabelText(/Provider type/), 'university');
    await userEvent.click(screen.getAllByRole('button', { name: 'Add' })[0]!);
    await userEvent.type(screen.getByLabelText('Name', { selector: '#nt-loc-0-name' }), 'Cardiff campus');
    await userEvent.selectOptions(screen.getByLabelText('Nation', { selector: '#nt-loc-0-nation' }), 'wales');
    await userEvent.click(screen.getByRole('button', { name: 'Create' }));

    await expect.poll(() => body).toEqual({
      code: 'NEWU', name: 'New University',
      declaration: {
        nationCode: 'england', ofsRegistrationCategoryCode: 'approved-fee-cap', providerTypeCode: 'university',
        franchisedOrSubcontractedProvision: false, apprenticeshipProvision: false, secondRegulatorProvision: false,
        teachingLocationsOutsideNation: [{ name: 'Cardiff campus', nationCode: 'wales' }], partnersOutsideNation: [],
      },
    });
    await expect.poll(() => onCreated.mock.calls.length).toBe(1);
  });

  it('shows the refusal when the declaration is outside the Beta scope', async () => {
    server.use(...handlers(() => HttpResponse.json(
      { type: 'about:blank', title: 'Validation failed', status: 422, detail: 'This tenant cannot be provisioned: Scotland is not supported for a production tenant', errors: [] },
      { status: 422 },
    )));
    renderWithProviders(<NewTenantForm onCreated={async () => {}} onCancel={() => {}} />, { roles: ['system-administrator'] });
    await screen.findByRole('option', { name: 'Scotland' });
    await userEvent.type(screen.getByLabelText(/^Slug/), 'SCOT');
    await userEvent.type(screen.getByLabelText(/^Name/), 'Scottish University');
    await userEvent.selectOptions(screen.getByLabelText(/Nation of registration/), 'scotland');
    await userEvent.selectOptions(screen.getByLabelText(/OfS registration category/), 'not-registered');
    await userEvent.selectOptions(screen.getByLabelText(/Provider type/), 'university');
    await userEvent.click(screen.getByRole('button', { name: 'Create' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/Scotland is not supported for a production tenant/);
  });
});
