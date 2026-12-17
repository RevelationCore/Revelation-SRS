import { type FormEvent, useCallback, useEffect, useState } from 'react';
import { type PlaceOutsideNation, type Tenant, createTenant, listTenants } from '../api/tenant.js';
import { ApiError } from '../api/client.js';
import { useAuth } from '../auth/AuthContext.js';
import { Badge } from '../components/Badge.js';
import { Spinner } from '../components/Spinner.js';
import { useValueSet } from '../hooks/useValueSet.js';
import {
  PageHeader, Card, CardHeader, CardBody, Button, Input, Select, LabelledField,
  Table, TableHead, TableHeaderCell, TableBody, TableRow, TableCell,
} from '@revelation-srs/ui';

import { InstitutionSettings } from './InstitutionSettings.js';

export function TenantConfigPage() {
  const { roles }         = useAuth();
  const isSysAdmin        = roles.includes('system-administrator');

  return (
    <div>
      <PageHeader title="Institution settings" description="Every setting that tailors the system to your institution, what it is for, and the value in force." />
      <div className="space-y-8">
        <InstitutionSettings />
        {isSysAdmin && <TenantsPanel />}
      </div>
    </div>
  );
}

// ── System-admin: tenants list ────────────────────────────────────────────────

function TenantsPanel() {
  const [tenants,    setTenants]    = useState<Tenant[]>([]);
  const [loading,    setLoading]    = useState(true);
  const [error,      setError]      = useState('');
  const [showCreate, setShowCreate] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setTenants(await listTenants());
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Failed to load tenants');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  return (
    <Card>
      <CardHeader
        title="All tenants (system admin)"
        actions={<Button size="sm" onClick={() => setShowCreate(s => !s)}>New tenant</Button>}
      />
      <CardBody>
      {showCreate && (
        <NewTenantForm
          onCreated={async () => { setShowCreate(false); await load(); }}
          onCancel={() => setShowCreate(false)}
        />
      )}

      {error && <p className="mb-3 text-sm text-danger-600">{error}</p>}

      {loading ? (
        <div className="flex justify-center py-4"><Spinner /></div>
      ) : tenants.length === 0 ? (
        <p className="text-sm text-neutral-600">No tenants found.</p>
      ) : (
        <Table>
          <TableHead>
            <tr>
              <TableHeaderCell>Slug</TableHeaderCell>
              <TableHeaderCell>Name</TableHeaderCell>
              <TableHeaderCell>Status</TableHeaderCell>
              <TableHeaderCell>Created</TableHeaderCell>
            </tr>
          </TableHead>
          <TableBody>
            {tenants.map(t => (
              <TableRow key={t.tenantId}>
                <TableCell className="font-mono text-xs text-neutral-700">{t.code}</TableCell>
                <TableCell className="text-neutral-900">{t.name}</TableCell>
                <TableCell><Badge value={t.active ? 'active' : 'inactive'} label={t.active ? 'Active' : 'Inactive'} /></TableCell>
                <TableCell className="text-xs">{new Date(t.createdAt).toLocaleDateString('en-GB')}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      </CardBody>
    </Card>
  );
}

// ── System-admin: provision a production tenant (SME-45, BL-555) ─────────────

const NO = { franchised: false, apprenticeships: false, secondRegulator: false };

export function NewTenantForm({ onCreated, onCancel }: { onCreated: () => Promise<void>; onCancel: () => void }) {
  const { members: nations }    = useValueSet('tenant_jurisdiction_declaration', 'nation_code');
  const { members: categories } = useValueSet('tenant_jurisdiction_declaration', 'ofs_registration_category_code');
  const { members: types }      = useValueSet('tenant_jurisdiction_declaration', 'provider_type_code');
  const [slug,        setSlug]        = useState('');
  const [displayName, setDisplayName] = useState('');
  const [nation,      setNation]      = useState('');
  const [category,    setCategory]    = useState('');
  const [providerType, setProviderType] = useState('');
  const [flags,       setFlags]       = useState(NO);
  const [locations,   setLocations]   = useState<PlaceOutsideNation[]>([]);
  const [partners,    setPartners]    = useState<PlaceOutsideNation[]>([]);
  const [decisionRef, setDecisionRef] = useState('');
  const [creating,    setCreating]    = useState(false);
  const [error,       setError]       = useState('');

  async function handleCreate(e: FormEvent) {
    e.preventDefault();
    if (!slug.trim() || !displayName.trim() || !nation || !category || !providerType) {
      setError('Enter the slug and name, and choose the nation, OfS registration category and provider type');
      return;
    }
    setCreating(true);
    setError('');
    try {
      await createTenant({
        code: slug.trim(),
        name: displayName.trim(),
        declaration: {
          nationCode: nation,
          ofsRegistrationCategoryCode: category,
          providerTypeCode: providerType,
          franchisedOrSubcontractedProvision: flags.franchised,
          apprenticeshipProvision: flags.apprenticeships,
          secondRegulatorProvision: flags.secondRegulator,
          teachingLocationsOutsideNation: locations.filter((l) => l.name.trim()),
          partnersOutsideNation: partners.filter((p) => p.name.trim()),
          ...(decisionRef.trim() ? { productOwnerDecisionRef: decisionRef.trim() } : {}),
        },
      });
      await onCreated();
    } catch (err) {
      setError(err instanceof ApiError ? (err.detail ?? err.message) : 'Create failed');
    } finally {
      setCreating(false);
    }
  }

  const flag = (key: keyof typeof NO, label: string) => (
    <label className="flex items-center gap-2 text-sm text-neutral-700">
      <input type="checkbox" checked={flags[key]} onChange={(e) => setFlags((f) => ({ ...f, [key]: e.target.checked }))} />
      {label}
    </label>
  );

  return (
    <form onSubmit={(e) => void handleCreate(e)} className="space-y-3 mb-4 p-4 bg-primary-50 rounded-lg" aria-label="New production tenant">
      <p className="text-sm text-neutral-700">
        During Beta a production tenant must be an English provider registered with the OfS (Approved or Approved (fee cap)).
        The declaration below is kept with the tenant. Demonstration tenants are created by the demo-data tool, not here.
      </p>
      <div className="grid gap-3 sm:grid-cols-2">
        <LabelledField label="Slug" htmlFor="nt-code" required><Input id="nt-code" value={slug} onChange={(e) => setSlug(e.target.value)} /></LabelledField>
        <LabelledField label="Name" htmlFor="nt-name" required><Input id="nt-name" value={displayName} onChange={(e) => setDisplayName(e.target.value)} /></LabelledField>
        <LabelledField label="Nation of registration" htmlFor="nt-nation" required>
          <Select id="nt-nation" value={nation} onChange={(e) => setNation(e.target.value)}>
            <option value="">Choose…</option>
            {nations.map((m) => <option key={m.code} value={m.code}>{m.displayLabel}</option>)}
          </Select>
        </LabelledField>
        <LabelledField label="OfS registration category" htmlFor="nt-category" required>
          <Select id="nt-category" value={category} onChange={(e) => setCategory(e.target.value)}>
            <option value="">Choose…</option>
            {categories.map((m) => <option key={m.code} value={m.code}>{m.displayLabel}</option>)}
          </Select>
        </LabelledField>
        <LabelledField label="Provider type" htmlFor="nt-type" required>
          <Select id="nt-type" value={providerType} onChange={(e) => setProviderType(e.target.value)}>
            <option value="">Choose…</option>
            {types.map((m) => <option key={m.code} value={m.code}>{m.displayLabel}</option>)}
          </Select>
        </LabelledField>
      </div>
      <fieldset className="space-y-1">
        <legend className="text-sm font-medium text-neutral-900">Its provision</legend>
        {flag('franchised', 'Some provision is franchised to, or subcontracted with, a partner')}
        {flag('apprenticeships', 'It delivers apprenticeships')}
        {flag('secondRegulator', 'Some provision is registered with or funded by a second UK regulator (for example Medr or the SFC)')}
      </fieldset>
      <PlacesEditor legend="Teaching locations outside its nation" idPrefix="nt-loc" places={locations} onChange={setLocations} nations={nations} />
      <PlacesEditor legend="Partners delivering its provision outside its nation" idPrefix="nt-partner" places={partners} onChange={setPartners} nations={nations} />
      <LabelledField label="Product-owner decision reference" htmlFor="nt-decision" hint="Only for a provider type outside the Beta scope that the product owner has agreed to; it cannot allow another nation or a second regulator">
        <Input id="nt-decision" value={decisionRef} onChange={(e) => setDecisionRef(e.target.value)} />
      </LabelledField>
      {error && <p role="alert" className="text-sm text-danger-600">{error}</p>}
      <div className="flex gap-3">
        <Button type="submit" disabled={creating}>{creating ? 'Creating…' : 'Create'}</Button>
        <Button type="button" variant="ghost" onClick={onCancel}>Cancel</Button>
      </div>
    </form>
  );
}

function PlacesEditor({ legend, idPrefix, places, onChange, nations }: {
  legend: string; idPrefix: string; places: PlaceOutsideNation[];
  onChange: (places: PlaceOutsideNation[]) => void;
  nations: Array<{ code: string; displayLabel: string }>;
}) {
  const set = (i: number, patch: Partial<PlaceOutsideNation>) => onChange(places.map((p, j) => (j === i ? { ...p, ...patch } : p)));
  return (
    <fieldset className="space-y-2">
      <legend className="text-sm font-medium text-neutral-900">{legend}</legend>
      {places.map((p, i) => (
        <div key={i} className="flex items-end gap-2">
          <LabelledField label="Name" htmlFor={`${idPrefix}-${i}-name`}>
            <Input id={`${idPrefix}-${i}-name`} value={p.name} onChange={(e) => set(i, { name: e.target.value })} />
          </LabelledField>
          <LabelledField label="Nation" htmlFor={`${idPrefix}-${i}-nation`}>
            <Select id={`${idPrefix}-${i}-nation`} value={p.nationCode} onChange={(e) => set(i, { nationCode: e.target.value })}>
              {nations.map((m) => <option key={m.code} value={m.code}>{m.displayLabel}</option>)}
            </Select>
          </LabelledField>
          <Button type="button" variant="ghost" size="sm" onClick={() => onChange(places.filter((_, j) => j !== i))}>Remove</Button>
        </div>
      ))}
      <Button type="button" variant="ghost" size="sm" onClick={() => onChange([...places, { name: '', nationCode: nations[0]?.code ?? '' }])}>Add</Button>
    </fieldset>
  );
}
