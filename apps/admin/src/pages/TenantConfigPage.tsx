import { type FormEvent, useCallback, useEffect, useState } from 'react';
import { type Tenant, createTenant, listTenants } from '../api/tenant.js';
import { ApiError } from '../api/client.js';
import { useAuth } from '../auth/AuthContext.js';
import { Badge } from '../components/Badge.js';
import { Spinner } from '../components/Spinner.js';
import {
  PageHeader, Card, CardHeader, CardBody, Button, Input,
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
  const [creating,   setCreating]   = useState(false);
  const [slug,       setSlug]       = useState('');
  const [displayName, setDisplayName] = useState('');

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

  async function handleCreate(e: FormEvent) {
    e.preventDefault();
    if (!slug.trim() || !displayName.trim()) return;
    setCreating(true);
    setError('');
    try {
      await createTenant({ code: slug.trim(), name: displayName.trim() });
      setSlug(''); setDisplayName(''); setShowCreate(false);
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? (err.detail ?? err.message) : 'Create failed');
    } finally {
      setCreating(false);
    }
  }

  return (
    <Card>
      <CardHeader
        title="All tenants (system admin)"
        actions={<Button size="sm" onClick={() => setShowCreate(s => !s)}>New tenant</Button>}
      />
      <CardBody>
      {showCreate && (
        <form onSubmit={(e) => void handleCreate(e)} className="flex items-center gap-3 mb-4 p-4 bg-primary-50 rounded-lg">
          <Input
            value={slug}
            onChange={(e) => setSlug(e.target.value)}
            placeholder="slug"
            className="w-32"
          />
          <Input
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
            placeholder="Display name"
            className="flex-1"
          />
          <Button type="submit" disabled={creating}>{creating ? 'Creating…' : 'Create'}</Button>
          <Button type="button" variant="ghost" onClick={() => setShowCreate(false)}>Cancel</Button>
        </form>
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
