import { type ChangeEvent, type FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import { RuleVersionsPanel } from '../components/RuleVersionsPanel.js';
import { Link, useParams } from 'react-router';
import { ChevronDown, ChevronUp } from 'lucide-react';
import {
  type Adjustment,
  type DisabilityDeclaration,
  type ExceptionalCircumstances,
  type IdentityPatch,
  type Student,
  type StudentNotification,
  type PersonStatusCode,
  getStudent,
  listAdjustments,
  listDisabilityDeclarations,
  listExceptionalCircumstances,
  type EcDetermination,
  listEcDeterminations,
  proposeEcDetermination,
  updateStudentIdentity,
  updateHesaId,
  updatePersonStatus,
  listStudentNotifications,
  uploadOutcomeDocument,
  downloadOutcomeDocument,
} from '../api/students.js';
import {
  type CorrectionCase,
  type AmendableEntityType,
  listCorrectionCases,
  createCorrectionCase,
  updateCaseStatus,
  addCaseAmendment,
  distributeAmendment,
  type CaseAmendment,
  listCaseAmendments,
} from '../api/corrections.js';
import { getAuditLog, type AuditEntry } from '../api/auditLog.js';
import {
  type CreateEnrolmentInput,
  type Enrolment,
  createEnrolment,
  getEnrolmentHistory,
  listStudentEnrolments,
} from '../api/enrolments.js';
import {
  type ModuleRegistration,
  type TimetableEntry,
  completeRegistration,
  getTimetable,
  listAllModuleRegistrations,
  listModuleRegistrations,
  withdrawRegistration,
} from '../api/registrations.js';
import {
  type Mark,
  type ModuleResult,
  type AssessmentComponent,
  listMarks,
  getModuleResult,
  listComponents,
} from '../api/marks.js';
import {
  type CasCase,
  listCasCaseWorklist,
  openCasCase,
} from '../api/casCases.js';
import { CasCasePanel } from '../components/CasCasePanel.js';
import { ApiError } from '../api/client.js';
import { Badge } from '../components/Badge.js';
import { Spinner } from '../components/Spinner.js';
import { useValueSet } from '../hooks/useValueSet.js';
import { useAuth } from '../auth/AuthContext.js';
import { userHasAnyPermission } from '../auth/RequirePermission.js';
import { ExternalRecordsTab } from './ExternalRecordsTab.js';
import { SupportEmploymentTab } from './SupportEmploymentTab.js';
import { AcademicExceptionsTab } from './AcademicExceptionsTab.js';
import { AwardsTab } from './AwardsTab.js';
import { StatusCasesTab } from './StatusCasesTab.js';
import { MisconductTab } from './MisconductTab.js';
import { IdentityVerificationSection } from './IdentityVerificationSection.js';
import { FinancialRegistrationSection } from './FinancialRegistrationSection.js';
import { RightToStudySection } from './RightToStudySection.js';
import { EntitlementsSection } from './EntitlementsSection.js';
import {
  PageHeader, Card, CardHeader, CardBody, Button, Input, Select, Textarea, LabelledField, Table, TableHead, TableHeaderCell, TableBody, TableRow, TableCell, Dialog, DialogClose, Tabs, TabsList, TabsTrigger, TabsContent, CodeBadge, CodeLabel, useCodes, formatDate, useFocusAfterChange,
} from '@revelation-srs/ui';

type Tab = 'identity' | 'enrolments' | 'status' | 'misconduct' | 'credit' | 'awards' | 'registrations' | 'assessment' | 'history' | 'wellbeing' | 'corrections' | 'cas' | 'communications' | 'other-systems' | 'support';

export function StudentDetailPage() {
  const { roles } = useAuth();
  const { personId } = useParams<{ personId: string }>();
  const [student, setStudent]  = useState<Student | null>(null);
  const [loading, setLoading]  = useState(true);
  const [error, setError]      = useState('');
  const [tab, setTab]          = useState<Tab>('identity');

  const reload = useCallback(async () => {
    if (!personId) return;
    setLoading(true);
    setError('');
    try {
      setStudent(await getStudent(personId));
    } catch (e) {
      // BL-519: say what happened, not "Person '<uuid>' not found".
      setError(e instanceof ApiError && e.status === 404
        ? 'This student record could not be found. It may have been merged into another record, or the link may be wrong. Search for the student again.'
        : e instanceof ApiError ? (e.detail ?? e.message) : 'The student record could not be loaded. Try again.');
    } finally {
      setLoading(false);
    }
  }, [personId]);

  useEffect(() => { void reload(); }, [reload]);

  // BL-514: a refresh after a save keeps the page (and focus) in place; only
  // the first load shows the spinner.
  if (loading && !student) return <div className="flex justify-center py-16"><Spinner /></div>;
  if (error)   return <p className="text-danger-600" role="alert">{error}</p>;
  if (!student) return null;

  const displayName = student.identity
    ? `${student.identity.legalFirstName} ${student.identity.legalFamilyName}`
    : student.personId;
  const canReadEnrolments = userHasAnyPermission(roles, ['enrolment:read:all']);
  const canWriteStudent = userHasAnyPermission(roles, ['student:write']);
  const canReadRegistrations = userHasAnyPermission(roles, ['module-registration:read:all']);
  const canReadAssessment = userHasAnyPermission(roles, ['mark:read:all']);
  const canReadCorrections = userHasAnyPermission(roles, ['exam-board:read']);
  const canRatify = userHasAnyPermission(roles, ['exam-board:ratify']);
  const canReadCas = userHasAnyPermission(roles, ['cas:read']);
  const canWriteCas = userHasAnyPermission(roles, ['cas:prepare']);
  const canReadDisability = userHasAnyPermission(roles, ['disability-status:read']);  // the HESA declaration; support cases need disability:read (BL-493)
  const canReadAdjustments = userHasAnyPermission(roles, ['adjustment:read:all']);
  const canWriteAdjustments = userHasAnyPermission(roles, ['adjustment:write']);
  const canReadCircumstances = userHasAnyPermission(roles, ['circumstances:read']);
  const canReadNotifications = userHasAnyPermission(roles, ['notifications:read']);
  const canReadExceptions = userHasAnyPermission(roles, ['academic-exception:read']);
  const canReadProgression = userHasAnyPermission(roles, ['progression:read']);
  const tabs: Tab[] = [
    'identity',
    ...(canReadEnrolments ? ['enrolments', 'history'] as Tab[] : []),
    ...(canReadEnrolments && userHasAnyPermission(roles, ['status-case:read']) ? ['status'] as Tab[] : []),
    ...(canReadEnrolments && canReadExceptions ? ['credit'] as Tab[] : []),
    ...(canReadEnrolments && canReadProgression ? ['awards'] as Tab[] : []),
    ...(canReadEnrolments && canReadCorrections ? ['corrections'] as Tab[] : []),
    ...(canReadEnrolments && canReadCas ? ['cas'] as Tab[] : []),
    ...(canReadRegistrations ? ['registrations'] as Tab[] : []),
    ...(canReadAssessment ? ['assessment'] as Tab[] : []),
    ...(userHasAnyPermission(roles, ['misconduct:read']) ? ['misconduct'] as Tab[] : []),
    ...(canReadDisability || canReadAdjustments || canReadCircumstances ? ['wellbeing'] as Tab[] : []),
    ...(canReadNotifications ? ['communications'] as Tab[] : []),
    ...(userHasAnyPermission(roles, ['external-record:read']) ? ['other-systems'] as Tab[] : []),
    ...(userHasAnyPermission(roles, ['support:read', 'employment-link:read']) ? ['support'] as Tab[] : []),
  ];

  return (
    <div>
      <PageHeader
        breadcrumbs={[{ label: 'Students', to: '/students' }]}
        title={displayName}
        description={<span className="font-mono">{student.studentNumber}</span>}
        actions={<CodeBadge entity="person" field="person_status_code" code={student.personStatusCode} />}
      />

      <Tabs value={tab} onValueChange={(v) => setTab(v as Tab)}>
        <TabsList className="mb-6">
          {tabs.map((t) => (
            <TabsTrigger key={t} value={t} className="capitalize">{t === 'cas' ? 'CAS' : t === 'other-systems' ? 'Other systems' : t === 'support' ? 'Support & employment' : t === 'credit' ? 'Credit & exceptions' : t === 'status' ? 'Status changes' : t}</TabsTrigger>
          ))}
        </TabsList>

        <TabsContent value="status">
          {personId && <StatusCasesTab personId={personId} canOpen={userHasAnyPermission(roles, ['status-case:write'])} />}
        </TabsContent>
        <TabsContent value="awards">
          {personId && (
            <AwardsTab
              personId={personId}
              permissions={{
                canRecommend: userHasAnyPermission(roles, ['award:recommend']),
                canConfer: userHasAnyPermission(roles, ['award:confer']),
                canReadPlans: userHasAnyPermission(roles, ['reassessment:read']),
                canWritePlans: userHasAnyPermission(roles, ['reassessment:write']),
                canReadBoards: userHasAnyPermission(roles, ['exam-board:read']),
                canRunProgression: userHasAnyPermission(roles, ['progression:write']),
                canDecideProgression: userHasAnyPermission(roles, ['exam-board:ratify']),
                canReadDocuments: userHasAnyPermission(roles, ['document:read']),
                canIssueDocuments: userHasAnyPermission(roles, ['document:issue']),
                canRevokeDocuments: userHasAnyPermission(roles, ['document:revoke']),
              }}
            />
          )}
        </TabsContent>
        <TabsContent value="credit">
          {personId && (
            <AcademicExceptionsTab
              personId={personId}
              canPropose={userHasAnyPermission(roles, ['academic-exception:propose'])}
              canApprove={userHasAnyPermission(roles, ['academic-exception:approve'])}
              canReadBinding={userHasAnyPermission(roles, ['curriculum-binding:read'])}
              canChangeBinding={userHasAnyPermission(roles, ['curriculum-binding:write'])}
            />
          )}
        </TabsContent>
        <TabsContent value="support">
          {personId && <SupportEmploymentTab personId={personId} />}
        </TabsContent>
        <TabsContent value="other-systems">
          {personId && <ExternalRecordsTab personId={personId} canWrite={userHasAnyPermission(roles, ['external-record:write'])} />}
          {personId && userHasAnyPermission(roles, ['student:read:all']) && <div className="mt-6"><EntitlementsSection personId={personId} /></div>}
        </TabsContent>
        <TabsContent value="identity">
          <IdentityTab student={student} onUpdated={reload} canWrite={canWriteStudent} />
          {personId && userHasAnyPermission(roles, ['identity-verification:read']) && (
            <div className="mt-6"><IdentityVerificationSection personId={personId} canWrite={canWriteStudent} /></div>
          )}
          {personId && userHasAnyPermission(roles, ['right-to-study:read']) && (
            <div className="mt-6"><RightToStudySection personId={personId} /></div>
          )}
        </TabsContent>
        <TabsContent value="misconduct">
          {personId && <MisconductTab personId={personId} canRecord={userHasAnyPermission(roles, ['misconduct:record'])} />}
        </TabsContent>
        <TabsContent value="enrolments">
          {personId && <EnrolmentsTab personId={personId} student={student} onUpdated={reload} onOpenStatusCases={userHasAnyPermission(roles, ['status-case:read']) ? () => setTab('status') : undefined} />}
          {personId && userHasAnyPermission(roles, ['financial-registration:read', 'fee-status:propose']) && <PersonFinances personId={personId} />}
        </TabsContent>
        <TabsContent value="registrations">
          {personId && <RegistrationsTab personId={personId} />}
        </TabsContent>
        <TabsContent value="assessment">
          {personId && <AssessmentTab personId={personId} />}
        </TabsContent>
        <TabsContent value="history">
          {personId && <HistoryTab personId={personId} />}
        </TabsContent>
        <TabsContent value="wellbeing">
          {personId && (
            <WellbeingTab personId={personId} canReadDisability={canReadDisability}
              canReadAdjustments={canReadAdjustments} canReadCircumstances={canReadCircumstances}
              canWriteAdjustments={canWriteAdjustments} />
          )}
        </TabsContent>
        <TabsContent value="corrections">
          {personId && <CorrectionsTab personId={personId} canRatify={canRatify} />}
        </TabsContent>
        <TabsContent value="cas">
          {personId && <CasTab personId={personId} canWrite={canWriteCas} />}
        </TabsContent>
        <TabsContent value="communications">
          {personId && <CommunicationsTab personId={personId} />}
        </TabsContent>
      </Tabs>
    </div>
  );
}

// ── Identity tab ──────────────────────────────────────────────────────────────

function IdentityTab({
  student,
  onUpdated,
  canWrite,
}: {
  student: Student;
  onUpdated: () => void;
  canWrite: boolean;
}) {
  const [editing, setEditing]     = useState(false);
  const [editHesa, setEditHesa]   = useState(false);
  const [saving, setSaving]       = useState(false);
  const [error, setError]         = useState('');
  const { members: nationalities } = useValueSet('person_identity', 'nationality_code');
  const id = student.identity;
  // BL-514: Edit moves focus into the form; Save or Cancel back to the button.
  const identityFormRef = useRef<HTMLFormElement>(null);
  const identityEditRef = useRef<HTMLButtonElement>(null);
  const hesaInputRef    = useRef<HTMLInputElement>(null);
  const hesaEditRef     = useRef<HTMLButtonElement>(null);
  useFocusAfterChange(editing, () => editing ? identityFormRef.current?.querySelector('input') : identityEditRef.current);
  useFocusAfterChange(editHesa, () => editHesa ? hesaInputRef.current : hesaEditRef.current);

  async function handleIdentitySave(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const patch: IdentityPatch = {};
    const fields: Array<keyof IdentityPatch> = [
      'legalFirstName', 'legalFamilyName', 'preferredName',
      'emailInstitutional', 'emailPersonal', 'phoneMobile', 'dateOfBirth',
    ];
    for (const f of fields) {
      const v = String(fd.get(f) ?? '').trim();
      if (v) patch[f] = v;
    }
    setSaving(true); setError('');
    try {
      await updateStudentIdentity(student.personId, patch);
      setEditing(false);
      onUpdated();
    } catch (err) {
      setError(err instanceof ApiError ? (err.detail ?? err.message) : 'Save failed');
    } finally { setSaving(false); }
  }

  async function handleHesaSave(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const hesaId = String(fd.get('hesaId') ?? '').trim();
    if (!hesaId) return;
    setSaving(true); setError('');
    try {
      await updateHesaId(student.personId, hesaId);
      setEditHesa(false);
      onUpdated();
    } catch (err) {
      setError(err instanceof ApiError ? (err.detail ?? err.message) : 'Save failed');
    } finally { setSaving(false); }
  }

  async function handleStatusChange(statusCode: PersonStatusCode) {
    setSaving(true); setError('');
    try {
      await updatePersonStatus(student.personId, statusCode);
      onUpdated();
    } catch (err) {
      setError(err instanceof ApiError ? (err.detail ?? err.message) : 'Save failed');
    } finally { setSaving(false); }
  }

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
      {/* Identity card */}
      <Card>
        <CardHeader
          title="Personal identity"
          actions={canWrite && !editing && (
            <button ref={identityEditRef} onClick={() => setEditing(true)} className="text-xs text-primary-600 hover:underline">
              Edit
            </button>
          )}
        />
        <CardBody>
        {editing ? (
          <form ref={identityFormRef} aria-label="Edit personal identity" onSubmit={(e) => void handleIdentitySave(e)} className="space-y-3">
            <IdentityField name="legalFirstName"    label="Legal first name"     defaultValue={id?.legalFirstName} />
            <IdentityField name="legalFamilyName"   label="Legal family name"    defaultValue={id?.legalFamilyName} />
            <IdentityField name="preferredName"     label="Preferred name"       defaultValue={id?.preferredName ?? ''} />
            <IdentityField name="dateOfBirth"       label="Date of birth"        defaultValue={id?.dateOfBirth ?? ''} type="date" />
            <IdentityField name="emailInstitutional" label="Institutional email" defaultValue={id?.emailInstitutional ?? ''} type="email" />
            <IdentityField name="emailPersonal"     label="Personal email"       defaultValue={id?.emailPersonal ?? ''} type="email" />
            <IdentityField name="phoneMobile"       label="Mobile phone"         defaultValue={id?.phoneMobile ?? ''} />
            {error && <p className="text-xs text-danger-600">{error}</p>}
            <div className="flex gap-2 pt-1">
              <Button type="submit" size="sm" disabled={saving}>{saving ? 'Saving…' : 'Save'}</Button>
              <Button type="button" variant="ghost" size="sm" onClick={() => setEditing(false)}>Cancel</Button>
            </div>
          </form>
        ) : (
          <dl className="space-y-2 text-sm">
            <IdentityRow label="Legal name"   value={id ? `${id.legalFirstName} ${id.legalFamilyName}` : '—'} />
            <IdentityRow label="Preferred"    value={id?.preferredName} />
            <IdentityRow label="Date of birth" value={id?.dateOfBirth} />
            <IdentityRow
              label="Nationality"
              value={
                id?.nationalityCode
                  ? (nationalities.find(n => n.code === id.nationalityCode)?.displayLabel ?? id.nationalityCode)
                  : undefined
              }
            />
            <IdentityRow label="Email (inst.)" value={id?.emailInstitutional} />
            <IdentityRow label="Email (pers.)" value={id?.emailPersonal} />
            <IdentityRow label="Mobile"        value={id?.phoneMobile} />
          </dl>
        )}
        {!editing && id && (
          <p className="text-xs text-neutral-600 pt-1">
            Updated {formatDate(id.recordedAt)}
          </p>
        )}
        </CardBody>
      </Card>

      {/* Right column: HESA ID + status */}
      <div className="space-y-4">
        {/* HESA ID */}
        <Card>
          <CardHeader
            title="HESA identifier"
            actions={canWrite && !editHesa && (
              <button ref={hesaEditRef} onClick={() => setEditHesa(true)} className="text-xs text-primary-600 hover:underline">
                {student.hesaId ? 'Update' : 'Add'}
              </button>
            )}
          />
          <CardBody>
          {editHesa ? (
            <form onSubmit={(e) => void handleHesaSave(e)} className="flex gap-2">
              <Input
                ref={hesaInputRef}
                name="hesaId"
                aria-label="HESA identifier"
                defaultValue={student.hesaId ?? ''}
                className="flex-1 font-mono"
              />
              <Button type="submit" size="sm" disabled={saving}>Save</Button>
              <Button type="button" variant="ghost" size="sm" onClick={() => setEditHesa(false)}>Cancel</Button>
            </form>
          ) : (
            <p className="text-sm font-mono text-neutral-900">{student.hesaId ?? <span className="text-neutral-600 font-sans">Not set</span>}</p>
          )}
          </CardBody>
        </Card>

        {/* Person status */}
        <Card>
          <CardHeader title="Lifecycle status" />
          <CardBody>
          <div className="flex items-center gap-3 flex-wrap">
            <CodeBadge entity="person" field="person_status_code" code={student.personStatusCode} />
            {canWrite && (['prospective','student','alumnus','deceased','merged'] as PersonStatusCode[]).map((s) => (
              s !== student.personStatusCode && (
                <button
                  key={s}
                  disabled={saving}
                  onClick={() => void handleStatusChange(s)}
                  className="text-xs text-neutral-500 hover:text-primary-600 hover:underline disabled:opacity-40"
                >
                  → {s}
                </button>
              )
            ))}
          </div>
          {error && <p className="mt-2 text-xs text-danger-600">{error}</p>}
          </CardBody>
        </Card>
      </div>
    </div>
  );
}

function IdentityField({ name, label, defaultValue, type = 'text' }: {
  name: string; label: string; defaultValue?: string | null; type?: string;
}) {
  return (
    <LabelledField label={label} htmlFor={`id-${name}`}>
      <Input id={`id-${name}`} name={name} type={type} defaultValue={defaultValue ?? ''} />
    </LabelledField>
  );
}

function IdentityRow({ label, value }: { label: string; value?: string | null }) {
  return (
    <div className="flex gap-2">
      <dt className="w-32 flex-shrink-0 text-neutral-500">{label}</dt>
      <dd className="text-neutral-900">{value ?? <span className="text-neutral-600">—</span>}</dd>
    </div>
  );
}

// ── Enrolments tab ────────────────────────────────────────────────────────────

function EnrolmentsTab({
  personId,
  student,
  onUpdated,
  onOpenStatusCases,
}: {
  personId:  string;
  student:   Student;
  /** Status changes go through a status case (D-1); this opens the Status changes tab. */
  onOpenStatusCases?: () => void;
  onUpdated: () => void;
}) {
  const [enrolments, setEnrolments] = useState<Enrolment[]>([]);
  const [loading, setLoading]       = useState(true);
  const [error, setError]           = useState('');
  const [showCreate, setShowCreate] = useState(false);
  const [expanded, setExpanded]     = useState<string | null>(null);

  const reload = useCallback(async () => {
    setLoading(true);
    try {
      setEnrolments(await listStudentEnrolments(personId));
      setError('');
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Failed to load enrolments');
    } finally { setLoading(false); }
  }, [personId]);

  useEffect(() => { void reload(); }, [reload]);

  function handleCreated() {
    setShowCreate(false);
    void reload();
    onUpdated(); // person status may change
  }

  if (loading) return <div className="flex justify-center py-8"><Spinner /></div>;

  return (
    <div>
      <div className="flex items-center justify-between mb-4">
        <h2 className="text-sm font-semibold text-neutral-700">Enrolments</h2>
        <Button size="sm" onClick={() => setShowCreate(true)}>New enrolment</Button>
      </div>

      {error && <p className="mb-3 text-sm text-danger-600">{error}</p>}

      {enrolments.length === 0 ? (
        <p className="text-sm text-neutral-600">No enrolments on record.</p>
      ) : (
        <div className="space-y-3">
          {enrolments.map((e) => (
            <EnrolmentCard
              key={e.enrolmentId}
              enrolment={e}
              expanded={expanded === e.enrolmentId}
              onToggle={() => setExpanded(expanded === e.enrolmentId ? null : e.enrolmentId)}
              onOpenStatusCases={onOpenStatusCases}
            />
          ))}
        </div>
      )}

      <Dialog open={showCreate} onOpenChange={(open) => { if (!open) setShowCreate(false); }} title="New enrolment">
        <CreateEnrolmentForm
          personId={personId}
          onClose={() => setShowCreate(false)}
          onCreated={handleCreated}
        />
      </Dialog>
    </div>
  );
}

function EnrolmentCard({
  enrolment,
  expanded,
  onToggle,
  onOpenStatusCases,
}: {
  enrolment:      Enrolment;
  expanded:       boolean;
  onToggle:       () => void;
  onOpenStatusCases?: () => void;
}) {
  const [timetable, setTimetable]          = useState<TimetableEntry[] | null>(null);
  const [registrations, setRegistrations]  = useState<ModuleRegistration[] | null>(null);
  const [loadingDetails, setLoadingDetails] = useState(false);
  const changeable = enrolment.statusCode !== 'withdrawn' && enrolment.statusCode !== 'graduated';

  useEffect(() => {
    if (!expanded) return;
    setLoadingDetails(true);
    Promise.all([
      listModuleRegistrations(enrolment.enrolmentId),
      getTimetable(enrolment.enrolmentId),
    ])
      .then(([regs, tt]) => { setRegistrations(regs); setTimetable(tt); })
      .catch(() => { /* non-critical */ })
      .finally(() => setLoadingDetails(false));
  }, [expanded, enrolment.enrolmentId]);

  return (
    <Card className="overflow-hidden">
      <button
        type="button"
        aria-expanded={expanded}
        className="flex w-full items-center gap-4 px-4 py-3 text-left cursor-pointer hover:bg-neutral-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary-600 focus-visible:-outline-offset-2"
        onClick={onToggle}
      >
        <div className="flex-1 min-w-0">
          <p className="text-sm font-medium text-neutral-900">
            {enrolment.academicYearOfEntry} · <CodeLabel entity="enrolment" field="mode_of_study_code" code={enrolment.modeOfStudyCode} />
          </p>
          <p className="text-xs text-neutral-500 mt-0.5 truncate">
            {enrolment.programmeName
              ? <>{enrolment.programmeCode && <span className="font-mono mr-1">{enrolment.programmeCode}</span>}{enrolment.programmeName}</>
              : <span className="text-neutral-600 italic">No programme assigned</span>
            }
          </p>
        </div>
        <CodeBadge entity="enrolment" field="status_code" code={enrolment.statusCode} />
        {expanded
          ? <ChevronUp className="h-4 w-4 text-neutral-500" aria-hidden="true" />
          : <ChevronDown className="h-4 w-4 text-neutral-500" aria-hidden="true" />}
      </button>

      {expanded && (
        <div className="border-t border-neutral-100 px-4 py-4 space-y-4">
          {/* Details row */}
          <div className="grid grid-cols-2 gap-x-6 gap-y-2 text-sm">
            <InfoRow label="Start date"     value={enrolment.startDate} />
            <InfoRow label="Expected end"   value={enrolment.expectedEndDate} />
            <InfoRow label="Funding source" value={enrolment.fundingSourceCode} />
            <InfoRow label="Fee band"       value={enrolment.feeBandCode} />
            {enrolment.actualEndDate && <InfoRow label="Actual end" value={enrolment.actualEndDate} />}
          </div>

          {/* Status changes are governed (D-1) */}
          {changeable && onOpenStatusCases && (
            <p className="text-xs text-neutral-600">
              To interrupt, suspend, withdraw or transfer, or to record a return, open a status case.{' '}
              <button type="button" className="text-primary-600 hover:underline" onClick={onOpenStatusCases}>Go to Status changes</button>
            </p>
          )}

          {/* Module registrations */}
          {loadingDetails ? (
            <div className="flex justify-center py-4"><Spinner size="sm" /></div>
          ) : timetable && timetable.length > 0 ? (
            <div>
              <p className="text-xs text-neutral-500 mb-2">Active registrations</p>
              <div className="divide-y divide-neutral-100 rounded border border-neutral-100 overflow-hidden">
                {timetable.map((t) => (
                  <div key={t.moduleRegistrationId} className="flex items-center gap-3 px-3 py-2 text-sm bg-neutral-50">
                    <span className="font-mono text-xs text-neutral-600 w-20 flex-shrink-0">{t.moduleCode}</span>
                    <span className="flex-1 text-neutral-900 truncate">{t.moduleTitle}</span>
                    <span className="text-xs text-neutral-600">{t.periodCode}</span>
                  </div>
                ))}
              </div>
            </div>
          ) : registrations !== null && registrations.length === 0 ? (
            <p className="text-xs text-neutral-600">No active module registrations.</p>
          ) : null}
        </div>
      )}

    </Card>
  );
}

function CreateEnrolmentForm({
  personId,
  onClose,
  onCreated,
}: {
  personId:  string;
  onClose:   () => void;
  onCreated: () => void;
}) {
  const [saving, setSaving] = useState(false);
  const [error, setError]   = useState('');

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const input: CreateEnrolmentInput = {
      personId,
      modeOfStudyCode:     String(fd.get('modeOfStudyCode') ?? '').trim(),
      academicYearOfEntry: String(fd.get('academicYearOfEntry') ?? '').trim(),
      startDate:           String(fd.get('startDate') ?? '').trim(),
    };
    const expectedEndDate  = String(fd.get('expectedEndDate') ?? '').trim();
    const fundingSourceCode = String(fd.get('fundingSourceCode') ?? '').trim();
    const feeBandCode       = String(fd.get('feeBandCode') ?? '').trim();
    if (expectedEndDate)  input.expectedEndDate   = expectedEndDate;
    if (fundingSourceCode) input.fundingSourceCode = fundingSourceCode;
    if (feeBandCode)       input.feeBandCode        = feeBandCode;

    if (!input.modeOfStudyCode || !input.academicYearOfEntry || !input.startDate) {
      setError('Mode of study, academic year, and start date are required.');
      return;
    }
    setSaving(true); setError('');
    try {
      await createEnrolment(input);
      onCreated();
    } catch (err) {
      setError(err instanceof ApiError ? (err.detail ?? err.message) : 'Failed to create enrolment');
    } finally { setSaving(false); }
  }

  return (
    <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3">
      <EnrolField name="modeOfStudyCode"     label="Mode of study"     required placeholder="full-time" />
      <EnrolField name="academicYearOfEntry" label="Academic year"     required placeholder="2025-26" />
      <EnrolField name="startDate"           label="Start date"        required placeholder="2025-09-22" />
      <EnrolField name="expectedEndDate"     label="Expected end date" placeholder="2028-06-30" />
      <EnrolField name="fundingSourceCode"   label="Funding source"    placeholder="slc" />
      <EnrolField name="feeBandCode"         label="Fee band"          placeholder="home-undergraduate" />
      {error && <p className="text-xs text-danger-600">{error}</p>}
      <div className="flex justify-end gap-3 pt-2">
        <DialogClose asChild>
          <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
        </DialogClose>
        <Button type="submit" disabled={saving}>{saving ? 'Creating…' : 'Create'}</Button>
      </div>
    </form>
  );
}

function EnrolField({ name, label, placeholder, required }: { name: string; label: string; placeholder?: string; required?: boolean }) {
  return (
    <LabelledField label={label} htmlFor={`enrol-${name}`} required={required}>
      <Input id={`enrol-${name}`} name={name} placeholder={placeholder} />
    </LabelledField>
  );
}

function InfoRow({ label, value }: { label: string; value?: string | null }) {
  return (
    <div className="flex gap-2">
      <dt className="w-28 flex-shrink-0 text-neutral-500 text-xs pt-0.5">{label}</dt>
      <dd className="text-neutral-900">{value ?? <span className="text-neutral-600">—</span>}</dd>
    </div>
  );
}

// ── Registrations tab ─────────────────────────────────────────────────────────

function RegistrationsTab({ personId }: { personId: string }) {
  const enrolmentStatuses = useCodes('enrolment', 'status_code');
  const [enrolments,    setEnrolments]    = useState<Enrolment[]>([]);
  const [registrations, setRegistrations] = useState<ModuleRegistration[]>([]);
  const [loading,       setLoading]       = useState(true);
  const [error,         setError]         = useState('');
  const [confirmId,     setConfirmId]     = useState<string | null>(null);
  const [confirmAction, setConfirmAction] = useState<'complete' | 'withdraw' | null>(null);
  const [acting,        setActing]        = useState(false);
  const [selectedEnrolmentId, setSelectedEnrolmentId] = useState('');

  const load = useCallback(async (enrolmentId: string) => {
    if (!enrolmentId) return;
    setLoading(true); setError('');
    try {
      setRegistrations(await listAllModuleRegistrations(enrolmentId));
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Failed to load registrations');
    } finally { setLoading(false); }
  }, []);

  useEffect(() => {
    (async () => {
      try {
        const enrols = await listStudentEnrolments(personId);
        setEnrolments(enrols);
        const first = enrols[0];
        if (first) {
          setSelectedEnrolmentId(first.enrolmentId);
          await load(first.enrolmentId);
        } else { setLoading(false); }
      } catch { setLoading(false); }
    })();
  }, [personId, load]);

  async function handleAction(regId: string, action: 'complete' | 'withdraw') {
    setActing(true); setError('');
    try {
      if (action === 'complete') await completeRegistration(regId);
      else                       await withdrawRegistration(regId);
      setConfirmId(null); setConfirmAction(null);
      await load(selectedEnrolmentId);
    } catch (e) {
      setError(e instanceof ApiError ? (e.detail ?? e.message) : 'Action failed');
    } finally { setActing(false); }
  }

  return (
    <div>
      {enrolments.length > 1 && (
        <div className="mb-4 flex items-center gap-3">
          <label className="text-sm text-neutral-500" htmlFor="reg-enrol-select">Enrolment:</label>
          <Select
            id="reg-enrol-select"
            value={selectedEnrolmentId}
            onChange={(e) => { setSelectedEnrolmentId(e.target.value); void load(e.target.value); }}
            className="w-auto"
          >
            {enrolments.map(e => (
              <option key={e.enrolmentId} value={e.enrolmentId}>
                {e.academicYearOfEntry} ({enrolmentStatuses.label(e.statusCode)})
              </option>
            ))}
          </Select>
        </div>
      )}
      {error && <p className="mb-3 text-sm text-danger-600">{error}</p>}
      {loading ? (
        <div className="flex justify-center py-8"><Spinner /></div>
      ) : registrations.length === 0 ? (
        <p className="text-sm text-neutral-600">No module registrations found.</p>
      ) : (
        <Card>
          <Table>
            <TableHead>
              <tr>
                <TableHeaderCell>Module</TableHeaderCell>
                <TableHeaderCell>Period</TableHeaderCell>
                <TableHeaderCell>Status</TableHeaderCell>
                <TableHeaderCell>Registered</TableHeaderCell>
                <TableHeaderCell><span className="sr-only">Actions</span></TableHeaderCell>
              </tr>
            </TableHead>
            <TableBody>
              {registrations.map(r => (
                <TableRow key={r.moduleRegistrationId}>
                  <TableCell className="text-neutral-900">
                    <span className="font-mono text-xs text-neutral-500 mr-1">{r.moduleCode}</span>
                    {r.moduleTitle}
                  </TableCell>
                  <TableCell>{r.periodCode}</TableCell>
                  <TableCell><CodeBadge entity="module_registration" field="status_code" code={r.statusCode} /></TableCell>
                  <TableCell className="text-xs">{r.registrationDate}</TableCell>
                  <TableCell className="text-right">
                    {r.statusCode === 'registered' && (
                      confirmId === r.moduleRegistrationId ? (
                        <span className="inline-flex items-center gap-2">
                          <span className="text-xs text-neutral-600">
                            {confirmAction === 'complete' ? 'Mark complete?' : 'Withdraw?'}
                          </span>
                          <Button
                            size="sm"
                            disabled={acting}
                            className={confirmAction === 'complete' ? 'bg-success-600 hover:bg-success-700' : 'bg-danger-600 hover:bg-danger-700'}
                            onClick={() => void handleAction(r.moduleRegistrationId, confirmAction!)}
                          >
                            {acting ? 'Saving…' : 'Confirm'}
                          </Button>
                          <Button variant="ghost" size="sm" onClick={() => { setConfirmId(null); setConfirmAction(null); }}>
                            Cancel
                          </Button>
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-2">
                          <Button
                            variant="secondary"
                            size="sm"
                            className="border-success-300 text-success-700 hover:bg-success-50"
                            onClick={() => { setConfirmId(r.moduleRegistrationId); setConfirmAction('complete'); }}
                          >
                            Complete
                          </Button>
                          <Button
                            variant="secondary"
                            size="sm"
                            className="border-danger-300 text-danger-600 hover:bg-danger-50"
                            onClick={() => { setConfirmId(r.moduleRegistrationId); setConfirmAction('withdraw'); }}
                          >
                            Withdraw
                          </Button>
                        </span>
                      )
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Card>
      )}
    </div>
  );
}

// ── Assessment tab ────────────────────────────────────────────────────────────

interface AssessmentRow {
  registration: ModuleRegistration;
  marks:        Mark[];
  components:   Map<string, AssessmentComponent>;
  result:       ModuleResult | null;
  error:        string;
}

function AssessmentTab({ personId }: { personId: string }) {
  const enrolmentStatuses = useCodes('enrolment', 'status_code');
  const [enrolments,          setEnrolments]          = useState<Enrolment[]>([]);
  const [selectedEnrolmentId, setSelectedEnrolmentId] = useState('');
  const [rows,                setRows]                = useState<AssessmentRow[]>([]);
  const [loading,             setLoading]             = useState(true);
  const [error,               setError]               = useState('');

  const loadAll = useCallback(async (enrolmentId: string) => {
    if (!enrolmentId) return;
    setLoading(true); setError('');
    try {
      const regs = await listAllModuleRegistrations(enrolmentId);
      const loaded = await Promise.all(
        regs.map(async (reg) => {
          try {
            const [marks, result, comps] = await Promise.all([
              listMarks(reg.moduleRegistrationId),
              getModuleResult(reg.moduleRegistrationId).catch(() => null),
              listComponents(reg.moduleOfferingId).catch(() => [] as AssessmentComponent[]),
            ]);
            const components = new Map(comps.map(c => [c.assessmentComponentId, c]));
            return { registration: reg, marks, components, result, error: '' };
          } catch (e) {
            const msg = e instanceof ApiError ? (e.detail ?? e.message) : 'Failed to load marks';
            return { registration: reg, marks: [], components: new Map<string, AssessmentComponent>(), result: null, error: msg };
          }
        }),
      );
      setRows(loaded);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Failed to load registrations');
    } finally { setLoading(false); }
  }, []);

  useEffect(() => {
    (async () => {
      try {
        const enrols = await listStudentEnrolments(personId);
        setEnrolments(enrols);
        const first = enrols[0];
        if (first) {
          setSelectedEnrolmentId(first.enrolmentId);
          await loadAll(first.enrolmentId);
        } else { setLoading(false); }
      } catch { setLoading(false); }
    })();
  }, [personId, loadAll]);

  return (
    <div>
      {enrolments.length > 1 && (
        <div className="mb-4 flex items-center gap-3">
          <label className="text-sm text-neutral-500" htmlFor="assess-enrol-select">Enrolment:</label>
          <Select
            id="assess-enrol-select"
            value={selectedEnrolmentId}
            onChange={(e) => { setSelectedEnrolmentId(e.target.value); void loadAll(e.target.value); }}
            className="w-auto"
          >
            {enrolments.map(e => (
              <option key={e.enrolmentId} value={e.enrolmentId}>
                {e.academicYearOfEntry} ({enrolmentStatuses.label(e.statusCode)})
              </option>
            ))}
          </Select>
        </div>
      )}
      {error && <p className="mb-3 text-sm text-danger-600">{error}</p>}
      {loading ? (
        <div className="flex justify-center py-8"><Spinner /></div>
      ) : rows.length === 0 ? (
        <p className="text-sm text-neutral-600">No module registrations found.</p>
      ) : (
        <div className="space-y-4">
          {rows.map((row) => (
            <Card key={row.registration.moduleRegistrationId} className="overflow-hidden">
              <div className="flex items-center gap-4 px-4 py-3 bg-neutral-50 border-b border-neutral-100">
                <div className="flex-1 min-w-0">
                  <span className="font-mono text-xs text-neutral-500 mr-2">{row.registration.moduleCode}</span>
                  <span className="text-sm font-medium text-neutral-900">{row.registration.moduleTitle}</span>
                </div>
                <span className="text-xs text-neutral-600">{row.registration.periodCode}</span>
                <CodeBadge entity="module_registration" field="status_code" code={row.registration.statusCode} />
                {row.result && <CodeBadge entity="module_result" field="result_code" code={row.result.resultCode} />}
                {row.result && (
                  <span className="text-sm font-semibold text-neutral-800">{row.result.aggregateMark}%</span>
                )}
                {row.result && (
                  <span className={`text-xs font-medium px-2 py-0.5 rounded ${
                    row.result.locked
                      ? 'bg-success-100 text-success-700'
                      : 'bg-warning-100 text-warning-700'
                  }`}>
                    {row.result.locked ? 'Locked' : 'Provisional'}
                  </span>
                )}
              </div>
              <div className="px-4 py-3">
                {row.result && <RuleVersionsPanel ruleVersions={row.result.ruleVersions ?? []} title="How the result was calculated" />}
                {row.error ? (
                  <p className="text-xs text-danger-600">{row.error}</p>
                ) : row.marks.length === 0 ? (
                  <p className="text-xs text-neutral-600">No marks recorded.</p>
                ) : (
                  <Table>
                    <TableHead>
                      <tr>
                        <TableHeaderCell>Component</TableHeaderCell>
                        <TableHeaderCell>Attempt</TableHeaderCell>
                        <TableHeaderCell>Raw</TableHeaderCell>
                        <TableHeaderCell>Adjusted</TableHeaderCell>
                        <TableHeaderCell>Penalty</TableHeaderCell>
                      </tr>
                    </TableHead>
                    <TableBody>
                      {row.marks.map((m) => {
                        const comp = row.components.get(m.assessmentComponentId);
                        return (
                        <TableRow key={m.markId}>
                          <TableCell>
                            {comp ? comp.title : <span className="text-xs text-neutral-600 font-mono">{m.assessmentComponentId.slice(0, 8)}</span>}
                          </TableCell>
                          <TableCell>{m.attemptNumber}</TableCell>
                          <TableCell className="font-semibold text-neutral-900">{m.rawMark}</TableCell>
                          <TableCell>{m.adjustedMark ?? '—'}</TableCell>
                          <TableCell>
                            {m.penaltyApplied ? `${m.penaltyPercent ?? '?'}%` : '—'}
                          </TableCell>
                        </TableRow>
                        );
                      })}
                    </TableBody>
                  </Table>
                )}
              </div>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}

// ── History tab ───────────────────────────────────────────────────────────────

function HistoryTab({ personId }: { personId: string }) {
  const enrolmentStatuses = useCodes('enrolment', 'status_code');
  const [enrolments,      setEnrolments]      = useState<Enrolment[]>([]);
  const [history,         setHistory]         = useState<Enrolment[]>([]);
  const [selectedEnrolId, setSelectedEnrolId] = useState('');
  const [loading,         setLoading]         = useState(true);
  const [error,           setError]           = useState('');

  const loadHistory = useCallback(async (enrolmentId: string) => {
    if (!enrolmentId) return;
    setLoading(true); setError('');
    try {
      setHistory(await getEnrolmentHistory(enrolmentId));
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Failed to load history');
    } finally { setLoading(false); }
  }, []);

  useEffect(() => {
    (async () => {
      try {
        const enrols = await listStudentEnrolments(personId);
        setEnrolments(enrols);
        const first = enrols[0];
        if (first) {
          setSelectedEnrolId(first.enrolmentId);
          await loadHistory(first.enrolmentId);
        } else { setLoading(false); }
      } catch { setLoading(false); }
    })();
  }, [personId, loadHistory]);

  return (
    <div>
      <p className="mb-4 text-xs text-neutral-500">
        Bitemporal history — all recorded versions of this enrolment.
      </p>
      {enrolments.length > 1 && (
        <div className="mb-4 flex items-center gap-3">
          <label className="text-sm text-neutral-500" htmlFor="hist-enrol-select">Enrolment:</label>
          <Select
            id="hist-enrol-select"
            value={selectedEnrolId}
            onChange={(e) => { setSelectedEnrolId(e.target.value); void loadHistory(e.target.value); }}
            className="w-auto"
          >
            {enrolments.map(e => (
              <option key={e.enrolmentId} value={e.enrolmentId}>
                {e.academicYearOfEntry} ({enrolmentStatuses.label(e.statusCode)})
              </option>
            ))}
          </Select>
        </div>
      )}
      {error && <p className="mb-3 text-sm text-danger-600">{error}</p>}
      {loading ? (
        <div className="flex justify-center py-8"><Spinner /></div>
      ) : history.length === 0 ? (
        <p className="text-sm text-neutral-600">No history records found.</p>
      ) : (
        <Card>
          <Table>
            <TableHead>
              <tr>
                <TableHeaderCell>Status</TableHeaderCell>
                <TableHeaderCell>Valid from</TableHeaderCell>
                <TableHeaderCell>Recorded at</TableHeaderCell>
                <TableHeaderCell>Mode</TableHeaderCell>
              </tr>
            </TableHead>
            <TableBody>
              {history.map((h, i) => (
                <TableRow key={i}>
                  <TableCell><CodeBadge entity="enrolment" field="status_code" code={h.statusCode} /></TableCell>
                  <TableCell className="text-xs font-mono">{h.validFrom}</TableCell>
                  <TableCell className="text-xs font-mono">{h.recordedAt}</TableCell>
                  <TableCell><CodeLabel entity="enrolment" field="mode_of_study_code" code={h.modeOfStudyCode} /></TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Card>
      )}
    </div>
  );
}

// Valid forward transitions — mirrors correction-service.ts ALLOWED_STATUS_TRANSITIONS
const CASE_FORWARD_TRANSITIONS: Record<string, string[]> = {
  'open':         ['under-review', 'not-upheld', 'withdrawn'],
  'under-review': ['upheld', 'not-upheld', 'withdrawn'],
  'upheld':       [],
  'not-upheld':   [],
  'withdrawn':    [],
};

// ── Corrections tab ───────────────────────────────────────────────────────────

function CorrectionsTab({ personId, canRatify }: { personId: string; canRatify: boolean }) {
  const enrolmentStatuses = useCodes('enrolment', 'status_code');
  const { members: caseTypes }   = useValueSet('post_ratification_case', 'case_type_code');
  const { members: caseStatuses } = useValueSet('post_ratification_case', 'status_code');
  const { members: errorCategories } = useValueSet('post_ratification_case', 'error_category_code');
  const { members: decisionAuthorities } = useValueSet('post_ratification_case', 'decision_authority_code');
  /** The error category chosen to uphold a case that was opened without one. */
  const [upholdCategory, setUpholdCategory] = useState<Record<string, string>>({});
  const [enrolments,   setEnrolments]   = useState<Enrolment[]>([]);
  const [cases,        setCases]        = useState<CorrectionCase[]>([]);
  const [selectedEnrolId, setSelectedEnrolId] = useState('');
  const [loading,      setLoading]      = useState(true);
  const [error,        setError]        = useState('');
  const [showCreate,   setShowCreate]   = useState(false);
  const [creating,     setCreating]     = useState(false);
  const [newCaseType,    setNewCaseType]    = useState<string>('');
  const [newCaseRef,     setNewCaseRef]     = useState<string>('');
  const [newErrorCategory, setNewErrorCategory] = useState<string>('');
  const [newEvidenceRef,   setNewEvidenceRef]   = useState<string>('');
  const [newAuthorisedBy,  setNewAuthorisedBy]  = useState<string>('');
  const [updatingId,     setUpdatingId]     = useState<string | null>(null);

  useEffect(() => {
    if (newCaseType === '' && caseTypes.length > 0) {
      setNewCaseType(caseTypes[0]!.code);
    }
  }, [caseTypes, newCaseType]);

  const loadCases = useCallback(async (enrolmentId: string) => {
    if (!enrolmentId) return;
    setLoading(true); setError('');
    try {
      setCases(await listCorrectionCases(enrolmentId));
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Failed to load cases');
    } finally { setLoading(false); }
  }, []);

  useEffect(() => {
    (async () => {
      try {
        const enrols = await listStudentEnrolments(personId);
        setEnrolments(enrols);
        const first = enrols[0];
        if (first) {
          setSelectedEnrolId(first.enrolmentId);
          await loadCases(first.enrolmentId);
        } else { setLoading(false); }
      } catch { setLoading(false); }
    })();
  }, [personId, loadCases]);

  async function handleCreateCase(e: FormEvent) {
    e.preventDefault();
    if (!selectedEnrolId) return;
    setCreating(true); setError('');
    try {
      await createCorrectionCase(selectedEnrolId, newCaseType, newCaseRef.trim() || undefined, {
        ...(newErrorCategory ? { errorCategoryCode: newErrorCategory } : {}),
        ...(newEvidenceRef.trim() ? { evidenceRef: newEvidenceRef.trim() } : {}),
        ...(newAuthorisedBy.trim() ? { authorisedBy: newAuthorisedBy.trim() } : {}),
      });
      setShowCreate(false);
      setNewCaseRef('');
      setNewErrorCategory('');
      setNewEvidenceRef('');
      setNewAuthorisedBy('');
      await loadCases(selectedEnrolId);
    } catch (err) {
      setError(err instanceof ApiError ? (err.detail ?? err.message) : 'Failed to create case');
    } finally { setCreating(false); }
  }

  async function handleStatusChange(caseId: string, statusCode: string) {
    setUpdatingId(caseId); setError('');
    try {
      await updateCaseStatus(caseId, statusCode, statusCode === 'upheld' ? upholdCategory[caseId] : undefined);
      await loadCases(selectedEnrolId);
    } catch (err) {
      // Upholding is refused for who may decide it, or an academic judgement (BL-270): say why.
      if (err instanceof ApiError && (err.status === 403 || err.status === 422) && err.detail) {
        setError(err.detail);
      } else if (err instanceof ApiError && (err.status === 422 || err.status === 400)) {
        setError('This status transition is not permitted.');
      } else {
        setError(err instanceof ApiError ? (err.detail ?? err.message) : 'Update failed');
      }
    } finally { setUpdatingId(null); }
  }

  return (
    <div>
      <div className="flex items-center justify-between mb-4">
        <h2 className="text-sm font-semibold text-neutral-700">Correction &amp; appeal cases</h2>
        <Button size="sm" onClick={() => setShowCreate(s => !s)}>New case</Button>
      </div>

      {showCreate && (
        <Card className="mb-4 border-primary-200 bg-primary-50">
          <CardBody>
          <form onSubmit={(e) => void handleCreateCase(e)} className="space-y-3">
            <LabelledField label="Type" htmlFor="cc-type">
              <Select id="cc-type" value={newCaseType} onChange={(e) => setNewCaseType(e.target.value)}>
                {caseTypes.map(({ code, displayLabel }) => <option key={code} value={code}>{displayLabel}</option>)}
              </Select>
            </LabelledField>
            <LabelledField label="Description" htmlFor="cc-desc">
              <Textarea
                id="cc-desc"
                value={newCaseRef}
                onChange={(e) => setNewCaseRef(e.target.value)}
                rows={3}
                placeholder="Brief description of the issue…"
              />
            </LabelledField>
            <LabelledField label="Error category" htmlFor="cc-error-category" hint="Optional — category of error this correction addresses">
              <Select id="cc-error-category" value={newErrorCategory} onChange={(e) => setNewErrorCategory(e.target.value)}>
                <option value="">Not specified</option>
                {errorCategories.map(({ code, displayLabel }) => <option key={code} value={code}>{displayLabel}</option>)}
              </Select>
            </LabelledField>
            <LabelledField label="Evidence reference" htmlFor="cc-evidence-ref" hint="Optional — evidence record ID supporting this case">
              <Input id="cc-evidence-ref" value={newEvidenceRef} onChange={(e) => setNewEvidenceRef(e.target.value)} />
            </LabelledField>
            <LabelledField label="Authorised by" htmlFor="cc-authorised-by" hint="Optional — actor who authorised opening this case, if different from the submitter">
              <Input id="cc-authorised-by" value={newAuthorisedBy} onChange={(e) => setNewAuthorisedBy(e.target.value)} />
            </LabelledField>
            <div className="flex gap-2 justify-end">
              <Button type="submit" disabled={creating}>{creating ? 'Creating…' : 'Create'}</Button>
              <Button type="button" variant="ghost" onClick={() => setShowCreate(false)}>Cancel</Button>
            </div>
          </form>
          </CardBody>
        </Card>
      )}

      {enrolments.length > 1 && (
        <div className="mb-4 flex items-center gap-3">
          <label className="text-sm text-neutral-500" htmlFor="cc-enrol-select">Enrolment:</label>
          <Select
            id="cc-enrol-select"
            value={selectedEnrolId}
            onChange={(e) => { setSelectedEnrolId(e.target.value); void loadCases(e.target.value); }}
            className="w-auto"
          >
            {enrolments.map(e => (
              <option key={e.enrolmentId} value={e.enrolmentId}>
                {e.academicYearOfEntry} ({enrolmentStatuses.label(e.statusCode)})
              </option>
            ))}
          </Select>
        </div>
      )}

      {error && <p className="mb-3 text-sm text-danger-600">{error}</p>}

      {loading ? (
        <div className="flex justify-center py-8"><Spinner /></div>
      ) : cases.length === 0 ? (
        <p className="text-sm text-neutral-600">No correction or appeal cases on record.</p>
      ) : (
        <div className="space-y-3">
          {cases.map(c => (
            <Card key={c.caseId}>
              <CardBody>
              <div className="flex items-start justify-between gap-4">
                <div>
                  <p className="text-sm font-medium text-neutral-900">{caseTypes.find(s => s.code === c.caseTypeCode)?.displayLabel ?? c.caseTypeCode}</p>
                  <p className="text-xs text-neutral-500 font-mono mt-0.5">{c.reference}</p>
                  {c.errorCategoryCode && (
                    <p className="text-xs text-neutral-500 mt-1">
                      Error category: {errorCategories.find(s => s.code === c.errorCategoryCode)?.displayLabel ?? c.errorCategoryCode}
                    </p>
                  )}
                  {c.evidenceRef && (
                    <p className="text-xs text-neutral-500 font-mono mt-0.5">Evidence: {c.evidenceRef}</p>
                  )}
                  {c.authorisedBy && (
                    <p className="text-xs text-neutral-500 mt-0.5">Authorised by: {c.authorisedBy}</p>
                  )}
                  {c.decidedBy && (
                    <p className="text-xs text-neutral-500 mt-0.5">
                      Upheld by {c.decidedBy}
                      {c.decisionAuthorityCode && ` (${decisionAuthorities.find(s => s.code === c.decisionAuthorityCode)?.displayLabel ?? c.decisionAuthorityCode})`}
                    </p>
                  )}
                </div>
                <Badge value={c.statusCode} label={caseStatuses.find(s => s.code === c.statusCode)?.displayLabel} />
              </div>
              {(() => {
                const validTargets = CASE_FORWARD_TRANSITIONS[c.statusCode] ?? [];
                const targetButtons = caseStatuses.filter(({ code }) => validTargets.includes(code));
                if (targetButtons.length === 0) return null;
                return (
                  <div className="mt-3 flex items-center gap-2 flex-wrap">
                    {validTargets.includes('upheld') && !c.errorCategoryCode && (
                      <LabelledField label="Error category (needed to uphold)" htmlFor={`uphold-cat-${c.caseId}`}>
                        <Select
                          id={`uphold-cat-${c.caseId}`}
                          value={upholdCategory[c.caseId] ?? ''}
                          onChange={(e) => setUpholdCategory((m) => ({ ...m, [c.caseId]: e.target.value }))}
                        >
                          <option value="">— Select —</option>
                          {errorCategories.map(({ code, displayLabel }) => <option key={code} value={code}>{displayLabel}</option>)}
                        </Select>
                      </LabelledField>
                    )}
                    <span className="text-xs text-neutral-500">Move to:</span>
                    {targetButtons.map(({ code, displayLabel }) => (
                      <Button
                        key={code}
                        variant="secondary"
                        size="sm"
                        disabled={updatingId === c.caseId}
                        onClick={() => void handleStatusChange(c.caseId, code)}
                      >
                        {displayLabel}
                      </Button>
                    ))}
                  </div>
                );
              })()}
              <CaseAmendmentsList caseId={c.caseId} />
              {canRatify && c.statusCode === 'upheld' && (
                <AmendmentSection caseId={c.caseId} />
              )}
              </CardBody>
            </Card>
          ))}
        </div>
      )}

      {selectedEnrolId && (
        <VleOverrideAuditSection enrolmentId={selectedEnrolId} />
      )}
    </div>
  );
}

/** Applied amendments: what changed, and the record version each replaced and created (D-37). */
function CaseAmendmentsList({ caseId }: { caseId: string }) {
  const [amendments, setAmendments] = useState<CaseAmendment[]>([]);
  useEffect(() => { void listCaseAmendments(caseId).then(setAmendments).catch(() => setAmendments([])); }, [caseId]);
  if (amendments.length === 0) return null;
  const version = (v: { versionId: string; recordedAt: string } | null) =>
    v ? `${v.versionId.slice(0, 8)} (${new Date(v.recordedAt).toLocaleString('en-GB')})` : 'not recorded';
  return (
    <div className="mt-3">
      <p className="text-xs font-medium text-neutral-700">Amendments</p>
      <ul className="mt-1 space-y-1 text-xs text-neutral-600">
        {amendments.map((a) => (
          <li key={a.amendmentId}>
            {a.entityType.replace('_', ' ')} {a.entityId.slice(0, 8)}: {JSON.stringify(a.afterValue)}, by {a.authorisedBy} on {new Date(a.amendedAt).toLocaleDateString('en-GB')}.
            <span className="ml-1 font-mono">Version {version(a.before)} → {version(a.after)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

const AMENDABLE_ENTITY_TYPES: AmendableEntityType[] = ['mark', 'module_result', 'progression_decision'];

// Post-ratification amendment + downstream distribution (BPR-D13). Only
// reachable once a case is upheld — applyAmendment/distribute both require
// exam-board:ratify, mirroring the backend's permission gate.
function AmendmentSection({ caseId }: { caseId: string }) {
  const [open, setOpen]           = useState(false);
  const [entityType, setEntityType] = useState<AmendableEntityType>('mark');
  const [entityId, setEntityId]   = useState('');
  const [afterValueJson, setAfterValueJson] = useState('{}');
  const [applying, setApplying]   = useState(false);
  const [error, setError]         = useState('');
  const [amendmentId, setAmendmentId] = useState<string | null>(null);

  const [targetSystemCodes, setTargetSystemCodes] = useState('');
  const [distributing, setDistributing] = useState(false);
  const [distributedIds, setDistributedIds] = useState<string[] | null>(null);

  async function handleApply(e: FormEvent) {
    e.preventDefault();
    let afterValue: Record<string, unknown>;
    try {
      afterValue = JSON.parse(afterValueJson) as Record<string, unknown>;
    } catch {
      setError('After-value must be valid JSON.');
      return;
    }
    if (!entityId.trim()) {
      setError('Entity ID is required.');
      return;
    }
    setApplying(true); setError('');
    try {
      const { amendmentId: id } = await addCaseAmendment(caseId, { entityType, entityId: entityId.trim(), afterValue });
      setAmendmentId(id);
    } catch (err) {
      setError(err instanceof ApiError ? (err.detail ?? err.message) : 'Failed to apply amendment');
    } finally { setApplying(false); }
  }

  async function handleDistribute(e: FormEvent) {
    e.preventDefault();
    const codes = targetSystemCodes.split(',').map(s => s.trim()).filter(Boolean);
    if (codes.length === 0 || !amendmentId) return;
    setDistributing(true); setError('');
    try {
      const { distributionItemIds } = await distributeAmendment(amendmentId, codes);
      setDistributedIds(distributionItemIds);
    } catch (err) {
      setError(err instanceof ApiError ? (err.detail ?? err.message) : 'Failed to distribute amendment');
    } finally { setDistributing(false); }
  }

  if (!open) {
    return (
      <div className="mt-3">
        <Button variant="secondary" size="sm" onClick={() => setOpen(true)}>Apply amendment</Button>
      </div>
    );
  }

  return (
    <div className="mt-3 rounded-md border border-neutral-200 bg-neutral-50 p-3 space-y-3">
      {!amendmentId ? (
        <form onSubmit={(e) => void handleApply(e)} className="space-y-2">
          <p className="text-xs font-semibold text-neutral-700">Apply post-ratification amendment</p>
          <LabelledField label="Entity type" htmlFor="am-entity-type">
            <Select id="am-entity-type" value={entityType} onChange={(e) => setEntityType(e.target.value as AmendableEntityType)}>
              {AMENDABLE_ENTITY_TYPES.map(t => <option key={t} value={t}>{t}</option>)}
            </Select>
          </LabelledField>
          <LabelledField label="Entity ID" htmlFor="am-entity-id">
            <Input id="am-entity-id" value={entityId} onChange={(e) => setEntityId(e.target.value)} className="font-mono" />
          </LabelledField>
          <LabelledField label="After value" htmlFor="am-after-value">
            <Textarea
              id="am-after-value"
              value={afterValueJson}
              onChange={(e) => setAfterValueJson(e.target.value)}
              rows={3}
              className="font-mono"
              placeholder='{"rawMark": 62}'
            />
          </LabelledField>
          {error && <p className="text-xs text-danger-600">{error}</p>}
          <div className="flex gap-2 justify-end">
            <Button type="button" variant="ghost" size="sm" onClick={() => setOpen(false)}>Cancel</Button>
            <Button type="submit" size="sm" disabled={applying}>{applying ? 'Applying…' : 'Apply amendment'}</Button>
          </div>
        </form>
      ) : distributedIds ? (
        <p className="text-xs text-success-700">
          Distributed to {distributedIds.length} downstream {distributedIds.length === 1 ? 'system' : 'systems'}.
        </p>
      ) : (
        <form onSubmit={(e) => void handleDistribute(e)} className="space-y-2">
          <p className="text-xs font-semibold text-neutral-700">
            Amendment applied. Distribute to downstream systems:
          </p>
          <Input
            value={targetSystemCodes}
            onChange={(e) => setTargetSystemCodes(e.target.value)}
            placeholder="hesa, slc, ucas"
          />
          {error && <p className="text-xs text-danger-600">{error}</p>}
          <div className="flex gap-2 justify-end">
            <Button type="submit" size="sm" disabled={distributing}>{distributing ? 'Distributing…' : 'Distribute'}</Button>
          </div>
        </form>
      )}
    </div>
  );
}

/** Each enrolment's fees and financial registration (D-18). */
function PersonFinances({ personId }: { personId: string }) {
  const [enrols, setEnrols] = useState<Enrolment[]>([]);
  useEffect(() => { listStudentEnrolments(personId).then(setEnrols).catch(() => undefined); }, [personId]);
  return (
    <div className="mt-6 flex flex-col gap-4">
      {enrols.filter((e) => e.statusCode !== 'withdrawn').map((e) => (
        <div key={e.enrolmentId}>
          <p className="mb-2 text-sm font-medium text-neutral-700">{e.programmeCode ?? 'Enrolment'} {e.academicYearOfEntry}</p>
          <FinancialRegistrationSection enrolmentId={e.enrolmentId} feeStatusCode={e.feeStatusCode ?? null} />
        </div>
      ))}
    </div>
  );
}

// ── CAS tab ────────────────────────────────────────────────────────────────────
// The one CAS record (Phase 3 D-16): a new entrant's CAS is opened on the
// application; an enrolled student's in-country extension is opened here.

function CasTab({ personId, canWrite }: { personId: string; canWrite: boolean }) {
  const enrolmentStatuses = useCodes('enrolment', 'status_code');
  const [enrolments, setEnrolments] = useState<Enrolment[]>([]);
  const [cases, setCases] = useState<CasCase[] | null>(null);
  const [selectedEnrolId, setSelectedEnrolId] = useState('');
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setError('');
    try { setCases(await listCasCaseWorklist({ personId })); } catch (e) { setError(e instanceof ApiError ? (e.detail ?? e.message) : 'Failed to load CAS cases'); }
  }, [personId]);

  useEffect(() => {
    void load();
    listStudentEnrolments(personId).then((enrols) => { setEnrolments(enrols); setSelectedEnrolId(enrols[0]?.enrolmentId ?? ''); }).catch(() => undefined);
  }, [personId, load]);

  async function handleOpenCase(e: FormEvent) {
    e.preventDefault();
    if (!selectedEnrolId) return;
    setError('');
    try { await openCasCase(selectedEnrolId); await load(); } catch (err) { setError(err instanceof ApiError ? (err.detail ?? err.message) : 'Failed to open CAS case'); }
  }

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <h2 className="text-sm font-semibold text-neutral-700">CAS cases</h2>
        {canWrite && enrolments.length > 0 && (
          <form className="flex items-end gap-2" onSubmit={(e) => void handleOpenCase(e)}>
            <LabelledField label="In-country CAS for enrolment" htmlFor="cas-enrol-select">
              <Select id="cas-enrol-select" value={selectedEnrolId} onChange={(e) => setSelectedEnrolId(e.target.value)} className="w-auto">
                {enrolments.map((en) => <option key={en.enrolmentId} value={en.enrolmentId}>{en.academicYearOfEntry} ({enrolmentStatuses.label(en.statusCode)})</option>)}
              </Select>
            </LabelledField>
            <Button size="sm" type="submit">Open CAS case</Button>
          </form>
        )}
      </div>
      {error && <p className="mb-3 text-sm text-danger-600" role="alert">{error}</p>}
      {!cases ? <div className="flex justify-center py-8"><Spinner /></div>
        : cases.length === 0 ? <p className="text-sm text-neutral-600">No CAS cases on record. A new entrant&apos;s CAS is opened from their application.</p> : (
          <div className="space-y-3">
            {cases.map((c) => <Card key={c.casCaseId}><CardBody><CasCasePanel item={c} onChanged={() => void load()} /></CardBody></Card>)}
          </div>
        )}
    </div>
  );
}

// ── Communications tab ────────────────────────────────────────────────────────

function CommunicationsTab({ personId }: { personId: string }) {
  const [notifications, setNotifications] = useState<StudentNotification[]>([]);
  const [loading, setLoading]             = useState(true);
  const [error, setError]                 = useState('');

  useEffect(() => {
    setLoading(true);
    listStudentNotifications(personId)
      .then(rows => { setNotifications(rows); setError(''); })
      .catch(e => setError(e instanceof ApiError ? e.message : 'Failed to load communications'))
      .finally(() => setLoading(false));
  }, [personId]);

  if (loading) return <div className="flex justify-center py-8"><Spinner /></div>;

  return (
    <div>
      <h2 className="text-sm font-semibold text-neutral-700 mb-4">Communications</h2>
      {error && <p className="mb-3 text-sm text-danger-600">{error}</p>}
      {notifications.length === 0 ? (
        <p className="text-sm text-neutral-600">No communications on record for this student.</p>
      ) : (
        <div className="space-y-3">
          {notifications.map((n) => (
            <Card key={n.id}>
              <CardBody className="flex items-start justify-between gap-4">
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-medium text-neutral-900">{n.title}</p>
                  <p className="text-sm text-neutral-600 mt-0.5">{n.body}</p>
                  {n.linkUrl && (
                    <a href={n.linkUrl} className="text-xs text-primary-600 hover:underline mt-1 inline-block">
                      {n.linkUrl}
                    </a>
                  )}
                </div>
                <div className="text-right flex-shrink-0">
                  <span className="inline-block px-2 py-0.5 rounded text-xs font-medium bg-neutral-100 text-neutral-600">
                    {n.category}
                  </span>
                  <p className="text-xs text-neutral-600 mt-1">
                    {new Date(n.createdAt).toLocaleString('en-GB')}
                  </p>
                  {n.readAt && (
                    <p className="text-xs text-success-600 mt-0.5">
                      Read {new Date(n.readAt).toLocaleString('en-GB')}
                    </p>
                  )}
                </div>
              </CardBody>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}

// ── VLE enrolment override audit trail (R-VLE-002) ───────────────────────────

function VleOverrideAuditSection({ enrolmentId }: { enrolmentId: string }) {
  const [entries, setEntries] = useState<AuditEntry[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    setLoading(true);
    getAuditLog('enrolment', enrolmentId)
      .then(all => setEntries(all.filter(e =>
        e.actorId.includes('vle') || e.actorType === 'integration-service' ||
        (e.changes as { sourceSystem?: string } | null)?.sourceSystem === 'vle',
      )))
      .catch(() => { /* non-critical — audit trail may not be available */ })
      .finally(() => setLoading(false));
  }, [enrolmentId]);

  if (loading || entries.length === 0) return null;

  return (
    <div className="mt-6">
      <h3 className="text-xs font-semibold text-neutral-500 uppercase tracking-wide mb-3">
        VLE enrolment override history (R-VLE-002)
      </h3>
      <Card className="overflow-hidden">
        <Table className="text-xs">
          <TableHead>
            <tr>
              <TableHeaderCell>When</TableHeaderCell>
              <TableHeaderCell>Event</TableHeaderCell>
              <TableHeaderCell>Actor</TableHeaderCell>
            </tr>
          </TableHead>
          <TableBody>
            {entries.map(e => (
              <TableRow key={e.id}>
                <TableCell className="whitespace-nowrap font-mono">
                  {new Date(e.recordedAt).toLocaleString('en-GB')}
                </TableCell>
                <TableCell>{e.eventType}</TableCell>
                <TableCell className="font-mono">{e.actorId}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Card>
    </div>
  );
}

// ── Wellbeing tab ─────────────────────────────────────────────────────────────

function WellbeingTab({
  personId,
  canReadDisability,
  canReadAdjustments,
  canReadCircumstances,
  canWriteAdjustments,
}: {
  personId: string;
  canReadDisability: boolean;
  canReadAdjustments: boolean;
  canReadCircumstances: boolean;
  canWriteAdjustments: boolean;
}) {
  const [declarations, setDeclarations] = useState<DisabilityDeclaration[] | null>(null);
  const [adjustments,  setAdjustments]  = useState<Adjustment[] | null>(null);
  const [ecs,          setEcs]          = useState<ExceptionalCircumstances[] | null>(null);
  const [loading,      setLoading]      = useState(true);
  const { roles: authRoles } = useAuth();
  const canWriteCircumstances = userHasAnyPermission(authRoles, ['circumstances:write']);
  const [error,        setError]        = useState('');

  const amountUnits                       = useValueSet('reasonable_adjustment',  'amount_unit_code');
  const { members: ecOutcomes }           = useValueSet('exceptional_circumstances', 'outcome_code');

  useEffect(() => {
    setLoading(true);
    Promise.all([
      canReadDisability ? listDisabilityDeclarations(personId) : Promise.resolve([]),
      canReadAdjustments ? listAdjustments(personId) : Promise.resolve([]),
      canReadCircumstances ? listExceptionalCircumstances(personId) : Promise.resolve([]),
    ])
      .then(([d, a, e]) => { setDeclarations(d); setAdjustments(a); setEcs(e); })
      .catch(err => setError(err instanceof ApiError ? err.message : 'Failed to load wellbeing data'))
      .finally(() => setLoading(false));
  }, [canReadAdjustments, canReadCircumstances, canReadDisability, personId]);

  if (loading) return <div className="flex justify-center py-10"><Spinner /></div>;
  if (error)   return <p className="text-danger-600 text-sm">{error}</p>;


  const canOpenDisabilityCases = userHasAnyPermission(authRoles, ['disability:read']);
  const canOpenMhCases = userHasAnyPermission(authRoles, ['mental-health-case:read']);

  return (
    <div className="space-y-8">

      {(canOpenDisabilityCases || canOpenMhCases) && (
        <nav aria-label="Wellbeing service cases" className="flex flex-wrap gap-4 text-sm">
          <span className="text-neutral-600">Cases held by the wellbeing service:</span>
          {canOpenDisabilityCases && <Link className="text-primary-600 hover:underline" to={`/wellbeing/disability-cases?personId=${personId}`}>Disability support cases</Link>}
          {canOpenMhCases && <Link className="text-primary-600 hover:underline" to={`/wellbeing/mental-health-cases?personId=${personId}`}>Mental health cases</Link>}
        </nav>
      )}

      {/* Disability declarations */}
      <section>
        <h2 className="text-sm font-semibold text-neutral-700 uppercase tracking-wide mb-3">Disability Declarations</h2>
        {declarations?.length === 0 ? (
          <p className="text-sm text-neutral-600">No disability declarations on record.</p>
        ) : (
          <Card>
            <Table>
              <TableHead>
                <tr>
                  <TableHeaderCell>Category</TableHeaderCell>
                  <TableHeaderCell>Status</TableHeaderCell>
                  <TableHeaderCell>Declared</TableHeaderCell>
                  <TableHeaderCell>Notes</TableHeaderCell>
                </tr>
              </TableHead>
              <TableBody>
                {declarations?.map(d => (
                  <TableRow key={d.declarationId}>
                    <TableCell className="text-neutral-800"><CodeLabel entity="disability_declaration" field="disability_category_code" code={d.disabilityCategoryCode} /></TableCell>
                    <TableCell><CodeBadge entity="disability_declaration" field="declaration_status_code" code={d.declarationStatusCode} /></TableCell>
                    <TableCell>{new Date(d.declaredAt).toLocaleDateString('en-GB')}</TableCell>
                    <TableCell className="text-neutral-500">{d.notes ?? '—'}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Card>
        )}
      </section>

      {/* Reasonable adjustments */}
      <section>
        <h2 className="text-sm font-semibold text-neutral-700 uppercase tracking-wide mb-3">Reasonable Adjustments</h2>
        {adjustments?.length === 0 ? (
          <p className="text-sm text-neutral-600">No reasonable adjustments on record.</p>
        ) : (
          <Card>
            <Table>
              <TableHead>
                <tr>
                  <TableHeaderCell>Type</TableHeaderCell>
                  <TableHeaderCell>Scope</TableHeaderCell>
                  <TableHeaderCell>Amount</TableHeaderCell>
                  <TableHeaderCell>Valid From</TableHeaderCell>
                  <TableHeaderCell>Valid To</TableHeaderCell>
                  <TableHeaderCell>Notes</TableHeaderCell>
                  <TableHeaderCell>Outcome document</TableHeaderCell>
                </tr>
              </TableHead>
              <TableBody>
                {adjustments?.filter(a => a.recordedUntil === null).map(a => (
                  <TableRow key={a.adjustmentId}>
                    <TableCell className="text-neutral-800"><CodeLabel entity="reasonable_adjustment" field="adjustment_type_code" code={a.adjustmentTypeCode} /></TableCell>
                    <TableCell><CodeLabel entity="reasonable_adjustment" field="scope_code" code={a.scopeCode} /></TableCell>
                    <TableCell>{a.amount ? `${a.amount.value} ${amountUnits.label(a.amount.unitCode).toLowerCase()}` : '—'}</TableCell>
                    <TableCell>{new Date(a.validFrom).toLocaleDateString('en-GB')}</TableCell>
                    <TableCell>{a.validTo ? new Date(a.validTo).toLocaleDateString('en-GB') : 'Open-ended'}</TableCell>
                    <TableCell className="text-neutral-500">{a.notes ?? '—'}</TableCell>
                    <TableCell>
                      <OutcomeDocumentCell
                        personId={personId}
                        adjustment={a}
                        canWrite={canWriteAdjustments}
                        onUploaded={() => { void listAdjustments(personId).then(setAdjustments); }}
                      />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Card>
        )}
      </section>

      {/* Exceptional circumstances */}
      <section>
        <h2 className="text-sm font-semibold text-neutral-700 uppercase tracking-wide mb-3">Exceptional Circumstances</h2>
        {ecs?.length === 0 ? (
          <p className="text-sm text-neutral-600">No exceptional circumstances on record.</p>
        ) : (
          <Card>
            <Table>
              <TableHead>
                <tr>
                  <TableHeaderCell>Module</TableHeaderCell>
                  <TableHeaderCell>Outcome</TableHeaderCell>
                  <TableHeaderCell>Determination Date</TableHeaderCell>
                  <TableHeaderCell>Notes</TableHeaderCell>
                  {canWriteCircumstances && <TableHeaderCell>Determination</TableHeaderCell>}
                </tr>
              </TableHead>
              <TableBody>
                {ecs?.filter(e => e.recordedUntil === null).map(e => (
                  <TableRow key={e.exceptionalCircumstancesId}>
                    <TableCell className="text-neutral-800">
                      {e.moduleCode
                        ? <><span className="font-mono text-xs text-neutral-500 mr-1">{e.moduleCode}</span>{e.moduleTitle}</>
                        : <span className="text-neutral-600">—</span>}
                    </TableCell>
                    <TableCell><CodeBadge entity="exceptional_circumstances" field="outcome_code" code={e.outcomeCode} /></TableCell>
                    <TableCell>{new Date(e.determinationDate).toLocaleDateString('en-GB')}</TableCell>
                    <TableCell className="text-neutral-500">{e.notes ?? '—'}</TableCell>
                    {canWriteCircumstances && <TableCell><ProposeEcOutcome ecId={e.exceptionalCircumstancesId} current={e.outcomeCode} outcomes={ecOutcomes} /></TableCell>}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Card>
        )}
      </section>

    </div>
  );
}

/**
 * Proposes an EC outcome (D-41): someone else decides it on the EC
 * determinations page, and the claim keeps its outcome until then.
 */
function ProposeEcOutcome({ ecId, current, outcomes }: { ecId: string; current: string; outcomes: Array<{ code: string; displayLabel: string }> }) {
  const [pending, setPending] = useState<EcDetermination | null | undefined>(undefined);
  const [outcome, setOutcome] = useState('');
  const [reasonCode, setReasonCode] = useState('');
  const [reasonNote, setReasonNote] = useState('');
  const [studentReason, setStudentReason] = useState('');
  const [error, setError] = useState('');
  // BL-742: a coded reason; the rationale stays in the EC case system (ADR-028).
  const { members: reasons } = useValueSet('ec_determination', 'reason_code');
  useEffect(() => { void listEcDeterminations({ ecId, statusCode: 'proposed' }).then((r) => setPending(r[0] ?? null)).catch(() => setPending(null)); }, [ecId]);
  if (pending === undefined) return null;
  if (pending) return <span className="text-xs text-neutral-600">Proposed: <CodeLabel entity="ec_determination" field="proposed_outcome_code" code={pending.proposedOutcomeCode} />, awaiting a decision</span>;
  return (
    <form className="flex flex-wrap items-center gap-2" onSubmit={(e) => {
      e.preventDefault(); setError('');
      void proposeEcDetermination(ecId, { outcomeCode: outcome, reasonCode, ...(reasonNote.trim() ? { reasonNote: reasonNote.trim() } : {}), studentReason: studentReason.trim() }).then(setPending)
        .catch((err: unknown) => setError(err instanceof ApiError ? (err.detail ?? err.message) : 'The proposal failed'));
    }}>
      <Select aria-label="Proposed outcome" value={outcome} onChange={(e) => setOutcome(e.target.value)} className="w-auto">
        <option value="">Propose an outcome…</option>
        {outcomes.filter((o) => o.code !== current && o.code !== 'pending').map((o) => <option key={o.code} value={o.code}>{o.displayLabel}</option>)}
      </Select>
      <Select aria-label="Reason for the proposal (staff only)" value={reasonCode} onChange={(e) => setReasonCode(e.target.value)} className="w-auto">
        <option value="">Reason (staff only)…</option>
        {reasons.filter((r) => r.code !== 'determined-in-wellbeing' && r.code !== 'recorded-with-claim').map((r) => <option key={r.code} value={r.code}>{r.displayLabel}</option>)}
      </Select>
      <Input aria-label="Note (staff only, restricted): no diagnosis, allegation or third-party detail" placeholder="Note (optional, staff only)" maxLength={1000} value={reasonNote} onChange={(e) => setReasonNote(e.target.value)} />
      <Input aria-label="Reason for the student (the student sees this if upheld)" placeholder="Reason for the student" maxLength={2000} value={studentReason} onChange={(e) => setStudentReason(e.target.value)} />
      <Button size="sm" type="submit" disabled={!outcome || !reasonCode || (reasonCode === 'other' && !reasonNote.trim()) || !studentReason.trim()}>Propose</Button>
      {error && <span className="text-xs text-danger-600" role="alert">{error}</span>}
    </form>
  );
}

// A detail document expanding on the coded adjustment (e.g. a specific
// seating/equipment/software specification), when type/scope/notes alone
// aren't expressive enough. Stored independently in core SRS's own
// document store, not the wellbeing module's — see
// AdjustmentService#attachOutcomeDocument's doc comment for why.
function OutcomeDocumentCell({
  personId, adjustment, canWrite, onUploaded,
}: {
  personId: string;
  adjustment: Adjustment;
  canWrite: boolean;
  onUploaded: () => void;
}) {
  const [uploading, setUploading] = useState(false);
  const [error, setError]         = useState('');

  async function handleUpload(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUploading(true); setError('');
    try {
      await uploadOutcomeDocument(personId, adjustment.adjustmentId, file);
      onUploaded();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to upload outcome document');
    } finally {
      setUploading(false);
    }
  }

  async function handleDownload() {
    setError('');
    try {
      const blob = await downloadOutcomeDocument(personId, adjustment.adjustmentId);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `outcome-${adjustment.adjustmentId.slice(0, 8)}`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to download outcome document');
    }
  }

  return (
    <div className="flex items-center gap-2">
      {adjustment.outcomeDocumentId ? (
        <button type="button" onClick={() => void handleDownload()} className="text-xs text-primary-600 hover:underline">
          Download
        </button>
      ) : (
        <span className="text-xs text-neutral-500">None</span>
      )}
      {canWrite && (
        <label className="text-xs text-primary-600 hover:underline cursor-pointer">
          {uploading ? 'Uploading…' : adjustment.outcomeDocumentId ? 'Replace' : 'Upload'}
          <input
            type="file"
            accept=".pdf,.png,.jpg,.jpeg,.doc,.docx"
            className="sr-only"
            disabled={uploading}
            onChange={(e) => void handleUpload(e)}
          />
        </label>
      )}
      {error && <span className="text-xs text-danger-600">{error}</span>}
    </div>
  );
}
