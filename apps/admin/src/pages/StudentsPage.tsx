import { type FormEvent, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { type CreateStudentInput, type StudentSummary, createStudent, listStudents } from '../api/students.js';
import { Spinner } from '../components/Spinner.js';
import { ApiError } from '../api/client.js';
import {
  Dialog, DialogClose, PageHeader, Card, Table, TableHead, TableHeaderCell,
  TableBody, TableRow, TableCell, TableEmptyRow, Button, Input, Select, LabelledField,
} from '@revelation-srs/ui';
import { useValueSet } from '../hooks/useValueSet.js';
import { useAuth } from '../auth/AuthContext.js';
import { userHasAnyPermission } from '../auth/RequirePermission.js';

const PAGE_SIZE = 20;

export function StudentsPage() {
  const { roles } = useAuth();
  const [params] = useSearchParams();
  const initialSearch = params.get('search') ?? '';
  const canCreateStudent = userHasAnyPermission(roles, ['student:write']);
  const [students, setStudents]   = useState<StudentSummary[]>([]);
  const [loading, setLoading]     = useState(true);
  const [offset, setOffset]       = useState(0);
  const [error, setError]         = useState('');
  const [showCreate, setShowCreate] = useState(false);
  const [search, setSearch]       = useState(initialSearch);
  const [statusFilter, setStatusFilter] = useState('');
  const { members: personStatuses } = useValueSet('person', 'person_status_code');

  async function load(off: number, q?: string, status?: string) {
    setLoading(true);
    setError('');
    try {
      const data = await listStudents(PAGE_SIZE, off, q, status);
      setStudents(data);
      setOffset(off);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Failed to load students');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { setSearch(initialSearch); void load(0, initialSearch || undefined); }, [initialSearch]);

  function handleCreated() {
    setShowCreate(false);
    void load(offset);
  }

  function handleSearch(e: FormEvent) {
    e.preventDefault();
    void load(0, search || undefined, statusFilter || undefined);
  }

  return (
    <div>
      <PageHeader
        title="Students"
        actions={canCreateStudent && (
          <Button onClick={() => setShowCreate(true)}>New student</Button>
        )}
      />

      {/* Search / filter bar */}
      <form onSubmit={handleSearch} className="mb-4 flex items-center gap-3 flex-wrap">
        <LabelledField label="Search students" htmlFor="student-search">
        <Input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Name or student number…"
          className="flex-1 min-w-48"
        />
        </LabelledField>
        <Select
          aria-label="Filter by status"
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="w-auto"
        >
          <option value="">All statuses</option>
          {personStatuses.map(({ code, displayLabel }) => (
            <option key={code} value={code}>{displayLabel}</option>
          ))}
        </Select>
        <Button type="submit">Search</Button>
        {(search || statusFilter) && (
          <Button
            type="button"
            variant="secondary"
            onClick={() => { setSearch(''); setStatusFilter(''); void load(0); }}
          >
            Clear
          </Button>
        )}
      </form>

      {error && <p className="mb-4 text-sm text-danger-600">{error}</p>}

      {loading ? (
        <div className="flex justify-center py-16"><Spinner /></div>
      ) : (
        <Card>
          <Table>
            <TableHead>
              <tr>
                <TableHeaderCell>Student #</TableHeaderCell>
                <TableHeaderCell>Name</TableHeaderCell>
                <TableHeaderCell><span className="sr-only">Actions</span></TableHeaderCell>
              </tr>
            </TableHead>
            <TableBody>
              {students.length === 0 && (
                <TableEmptyRow colSpan={3}>No students found.</TableEmptyRow>
              )}
              {students.map((s) => (
                <TableRow key={s.personId}>
                  <TableCell className="font-mono text-neutral-700">{s.studentNumber}</TableCell>
                  <TableCell className="text-neutral-900">
                    {s.legalFirstName} {s.legalFamilyName}
                  </TableCell>
                  <TableCell className="text-right">
                    <Link
                      to={`/students/${s.personId}`}
                      className="text-sm text-primary-600 hover:text-primary-800"
                    >
                      View<span className="sr-only"> {s.legalFirstName} {s.legalFamilyName}</span> →
                    </Link>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>

          <div className="px-4 py-3 bg-neutral-50 border-t border-neutral-200 flex items-center gap-3 text-sm text-neutral-600">
            <Button
              variant="secondary"
              size="sm"
              onClick={() => void load(Math.max(0, offset - PAGE_SIZE), search || undefined, statusFilter || undefined)}
              disabled={offset === 0}
            >
              Previous
            </Button>
            {students.length > 0 && (
              <span>Showing {offset + 1}–{offset + students.length}</span>
            )}
            <Button
              variant="secondary"
              size="sm"
              onClick={() => void load(offset + PAGE_SIZE, search || undefined, statusFilter || undefined)}
              disabled={students.length < PAGE_SIZE}
            >
              Next
            </Button>
          </div>
        </Card>
      )}

      <Dialog
        open={canCreateStudent && showCreate}
        onOpenChange={(open) => { if (!open) setShowCreate(false); }}
        title="New student"
      >
        <CreateStudentForm
          onClose={() => setShowCreate(false)}
          onCreated={handleCreated}
        />
      </Dialog>
    </div>
  );
}

function CreateStudentForm({
  onClose,
  onCreated,
}: {
  onClose: () => void;
  onCreated: () => void;
}) {
  const [submitting, setSubmitting] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [error, setError]           = useState('');

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const input: CreateStudentInput = {
      legalFirstName:  String(fd.get('legalFirstName') ?? '').trim(),
      legalFamilyName: String(fd.get('legalFamilyName') ?? '').trim(),
    };
    const pref  = String(fd.get('preferredName') ?? '').trim();
    const email = String(fd.get('emailPersonal') ?? '').trim();
    if (pref)  input.preferredName  = pref;
    if (email) input.emailPersonal  = email;

    const missing: Record<string, string> = {};
    if (!input.legalFirstName) missing.legalFirstName = 'Enter the legal first name.';
    if (!input.legalFamilyName) missing.legalFamilyName = 'Enter the legal family name.';
    const emailField = e.currentTarget.elements.namedItem('emailPersonal');
    if (emailField instanceof HTMLInputElement && emailField.validity.typeMismatch) missing.emailPersonal = 'Enter a valid email address.';
    setFieldErrors(missing);
    if (Object.keys(missing).length > 0) return;
    setSubmitting(true);
    setError('');
    try {
      await createStudent(input);
      onCreated();
    } catch (err) {
      setError(err instanceof ApiError ? (err.detail ?? err.message) : 'Failed to create student');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4" noValidate>
      <LabelledField label="Legal first name" htmlFor="new-student-legalFirstName" required error={fieldErrors.legalFirstName}>
        <Input name="legalFirstName" autoComplete="given-name" type="text" aria-describedby={error ? 'create-student-error' : undefined} />
      </LabelledField>
      <LabelledField label="Legal family name" htmlFor="new-student-legalFamilyName" required error={fieldErrors.legalFamilyName}>
        <Input name="legalFamilyName" autoComplete="family-name" type="text" aria-describedby={error ? 'create-student-error' : undefined} />
      </LabelledField>
      <LabelledField label="Preferred name" htmlFor="new-student-preferredName" error={fieldErrors.preferredName}>
        <Input name="preferredName" autoComplete="nickname" type="text" aria-describedby={error ? 'create-student-error' : undefined} />
      </LabelledField>
      <LabelledField label="Personal email" htmlFor="new-student-emailPersonal" error={fieldErrors.emailPersonal}>
        <Input name="emailPersonal" autoComplete="email" type="email" aria-describedby={error ? 'create-student-error' : undefined} />
      </LabelledField>

      {error && <p id="create-student-error" className="text-sm text-danger-600" role="alert">{error}</p>}

      <div className="flex justify-end gap-3 pt-2">
        <DialogClose asChild>
          <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
        </DialogClose>
        <Button type="submit" disabled={submitting}>
          {submitting ? 'Creating…' : 'Create'}
        </Button>
      </div>
    </form>
  );
}
