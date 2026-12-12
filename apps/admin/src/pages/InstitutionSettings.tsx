import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Card, CardBody, CardHeader, Button, Checkbox, Input, formatDate, formatDateTime } from '@revelation-srs/ui';

import { ApiError } from '../api/client.js';
import { getSettingsCatalogue, saveSettingsSection, type Setting, type SettingsCatalogue, type SettingsSection } from '../api/settings.js';
import { useAuth } from '../auth/AuthContext.js';
import { userHasAnyPermission } from '../auth/RequirePermission.js';
import { Spinner } from '../components/Spinner.js';

/**
 * BL-633: every institution setting, one section per catalogue section, each
 * explained from the catalogue (purpose, effect, default and why, consequence
 * of change, owner, checklist item) with the value in force and who last
 * changed it. Saving a section replaces it (PUT .../sections/{section}).
 * Accessibility fixes from the 2026-12-05 delegate audit are marked IS-nn.
 */

const DOCS_BASE = import.meta.env.VITE_DOCS_BASE_URL ?? 'https://github.com/RevelationCore/Revelation-SRS/blob/main';
const CHECKLIST_URL = `${DOCS_BASE}/docs/product/institution-adoption-checklist.md`;

/** One setting being edited: either the product default, or the institution's own value. */
interface Draft { useDefault: boolean; value: unknown }

/** A stable id stem for a setting's elements, so an error summary can link to them. */
const idFor = (key: string) => `setting-${key.replace(/[^A-Za-z0-9]/g, '-')}`;

/** `YYYY-MM-DDTHH:mm` in the browser's time, for a datetime-local input. */
function toLocalInput(iso: unknown): string {
  if (typeof iso !== 'string' || !iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** A setting's value in words, for defaults and read-only display. */
function describeValue(s: Setting, value: unknown): string {
  if (value === null || value === undefined || value === '') return 'Not set';
  const t = s.type;
  switch (t.kind) {
    case 'boolean': return value === true ? 'Yes' : 'No';
    // IS-09: "1 day", not "1 days".
    case 'integer': return `${String(value)} ${value === 1 && t.unit?.endsWith('s') ? t.unit.slice(0, -1) : t.unit ?? ''}`.trim();
    case 'choice': return t.options?.find((o) => o.code === value)?.label ?? String(value);
    case 'choice-list':
    case 'id-list': {
      const list = Array.isArray(value) ? value : [];
      if (list.length === 0) return 'None';
      const fallback = t.kind === 'id-list' ? 'A programme that no longer exists' : null;
      return list.map((c) => t.options?.find((o) => o.code === c)?.label ?? fallback ?? String(c)).join(', ');
    }
    case 'date-time': return formatDateTime(String(value));
    default: return String(value);
  }
}

function draftsFor(settings: Setting[]): Record<string, Draft> {
  const out: Record<string, Draft> = {};
  for (const s of settings) {
    const own = s.source === 'institution';
    const value = s.type.kind === 'integer' ? (s.value === null ? '' : String(s.value))
      : s.type.kind === 'date-time' ? toLocalInput(s.value)
      : s.value ?? (s.type.kind === 'choice-list' || s.type.kind === 'id-list' ? [] : '');
    out[s.key] = { useDefault: !own && s.default !== null, value };
  }
  return out;
}

/** The value to send for a draft, or undefined to leave the setting at its default / unset. */
function valueToSend(s: Setting, d: Draft): unknown {
  if (d.useDefault) return undefined;
  if (s.type.kind === 'integer') return d.value === '' ? undefined : Number(d.value);
  if (s.type.kind === 'date-time') return d.value ? new Date(String(d.value)).toISOString() : undefined;
  if (s.type.kind === 'text' || s.type.kind === 'time-zone') return String(d.value ?? '').trim() || undefined;
  if (s.type.kind === 'choice') return d.value || undefined;
  return d.value;
}

export function InstitutionSettings() {
  const { roles } = useAuth();
  const canWrite = userHasAnyPermission(roles, ['config:write']);
  const [catalogue, setCatalogue] = useState<SettingsCatalogue | null>(null);
  const [loadError, setLoadError] = useState('');
  const [search, setSearch] = useState('');
  const [onlyChanged, setOnlyChanged] = useState(false);
  const [onlyToDecide, setOnlyToDecide] = useState(false);

  const load = useCallback(async () => {
    try {
      setCatalogue(await getSettingsCatalogue());
      setLoadError('');
    } catch (e) {
      setLoadError(e instanceof ApiError ? (e.detail ?? e.message) : 'The settings could not be loaded. Try again.');
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  // IS-02: one stable list per section, so filtering never resets unsaved edits.
  const bySection = useMemo(() => {
    const map = new Map<string, Setting[]>();
    for (const s of catalogue?.settings ?? []) map.set(s.section, [...(map.get(s.section) ?? []), s]);
    return map;
  }, [catalogue]);

  const visible = useMemo(() => {
    if (!catalogue) return [];
    const q = search.trim().toLowerCase();
    return catalogue.settings.filter((s) =>
      (!onlyChanged || s.source === 'institution')
      && (!onlyToDecide || (s.checklistItem !== null && s.source !== 'institution'))
      && (!q || [s.label, s.purpose, s.effect, s.key].some((t) => t.toLowerCase().includes(q))));
  }, [catalogue, search, onlyChanged, onlyToDecide]);

  if (loadError) return <p className="text-sm text-danger-700" role="alert">{loadError}</p>;
  if (!catalogue) return <div className="flex justify-center py-8"><Spinner /></div>;

  const toDecide = catalogue.settings.filter((s) => s.checklistItem !== null && s.source !== 'institution').length;
  const visibleKeys = new Set(visible.map((s) => s.key));
  const shownSections = catalogue.sections.filter((sec) => visible.some((s) => s.section === sec.code));

  return (
    <div className="space-y-6">
      <Card>
        <CardBody>
          <p className="text-sm text-neutral-700">
            These settings tailor the system to your institution. Each one says what it is for, what it changes,
            the product default and why, and what changing it means for records already held.
            {canWrite ? ' Tenant administrators record them here; the decision itself belongs to the role named against each setting.'
              : ' You can read these settings; a tenant administrator changes them.'}
          </p>
          <div className="mt-4 flex flex-wrap items-end gap-4">
            <div>
              <label htmlFor="settings-search" className="block text-sm font-medium text-neutral-800">Search settings</label>
              <Input id="settings-search" type="search" value={search} onChange={(e) => setSearch(e.target.value)} className="w-72 max-w-full" />
            </div>
            <label htmlFor="settings-only-changed" className="flex items-center gap-2 text-sm text-neutral-800">
              <Checkbox id="settings-only-changed" checked={onlyChanged} onChange={(e) => setOnlyChanged(e.target.checked)} />
              Only settings your institution has set
            </label>
            <label htmlFor="settings-only-to-decide" className="flex items-center gap-2 text-sm text-neutral-800">
              <Checkbox id="settings-only-to-decide" checked={onlyToDecide} onChange={(e) => setOnlyToDecide(e.target.checked)} />
              Only adoption-checklist settings not yet decided ({toDecide})
            </label>
          </div>
          <p className="mt-3 text-sm text-neutral-700" role="status">
            Showing {visible.length} of {catalogue.settings.length} settings.
          </p>
          {shownSections.length > 0 && (
            <nav aria-label="Settings sections" className="mt-3">
              <ul className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
                {shownSections.map((sec) => (
                  <li key={sec.code}><a className="text-primary-700 underline" href={`#settings-${sec.code}`}>{sec.title}</a></li>
                ))}
              </ul>
            </nav>
          )}
        </CardBody>
      </Card>

      {catalogue.unrecognised.length > 0 && (
        // IS-12: a warning, not a success-styled notice.
        <div className="rounded-lg border border-warning-300 bg-warning-50 px-4 py-3 text-sm text-warning-900">
          Your configuration holds {catalogue.unrecognised.length} value{catalogue.unrecognised.length === 1 ? '' : 's'} this
          system does not recognise, so {catalogue.unrecognised.length === 1 ? 'it has' : 'they have'} no effect: {catalogue.unrecognised.join(', ')}.
        </div>
      )}

      {shownSections.length === 0 && <p className="text-sm text-neutral-700">No settings match.</p>}

      {/* Every section stays mounted (hidden when filtered out), so filters never lose unsaved edits (IS-02). */}
      {catalogue.sections.map((sec) => (
        <SectionCard
          key={sec.code}
          section={sec}
          all={bySection.get(sec.code) ?? []}
          visibleKeys={visibleKeys}
          hidden={!shownSections.includes(sec)}
          canWrite={canWrite}
          onSaved={load}
        />
      ))}
    </div>
  );
}

function SectionCard({ section, all, visibleKeys, hidden, canWrite, onSaved }: {
  section: SettingsSection; all: Setting[]; visibleKeys: Set<string>; hidden: boolean; canWrite: boolean; onSaved: () => Promise<void>;
}) {
  const initial = useMemo(() => draftsFor(all), [all]);
  const [drafts, setDrafts] = useState<Record<string, Draft>>(initial);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<{ message: string; fields: Array<{ key: string; label: string; message: string }> } | null>(null);
  const [saved, setSaved] = useState('');
  const alertRef = useRef<HTMLDivElement>(null);
  useEffect(() => { setDrafts(initial); }, [initial]);
  const dirty = JSON.stringify(drafts) !== JSON.stringify(initial);
  const fieldErrors = Object.fromEntries((error?.fields ?? []).map((f) => [f.key, f.message]));

  // IS-01/IS-08: after a failed save, move focus to the alert that lists each failing setting.
  useEffect(() => { if (error) alertRef.current?.focus(); }, [error]);

  function edit(key: string, d: Draft) {
    setDrafts((prev) => ({ ...prev, [key]: d }));
    setSaved('');
  }

  async function save() {
    // IS-01: the button stays focusable (aria-disabled), so focus is not lost while saving.
    if (saving || !dirty) return;
    setSaving(true); setError(null); setSaved('');
    const values: Record<string, unknown> = {};
    for (const s of all) {
      const v = valueToSend(s, drafts[s.key]!);
      if (v !== undefined) values[s.key] = v;
    }
    try {
      await saveSettingsSection(section.code, values);
      await onSaved();
      setSaved(`${section.title} settings saved.`);
    } catch (e) {
      if (e instanceof ApiError && e.fieldErrors.length > 0) {
        const fields = e.fieldErrors.map((f) => ({ key: f.field, label: all.find((s) => s.key === f.field)?.label ?? f.field, message: f.message }));
        setError({ message: `The settings were not saved. ${fields.length === 1 ? 'One setting needs' : `${fields.length} settings need`} correcting:`, fields });
      } else {
        setError({ message: e instanceof ApiError ? (e.detail ?? e.message) : 'The settings could not be saved. Try again.', fields: [] });
      }
    } finally {
      setSaving(false);
    }
  }

  function discard() {
    if (!dirty) return;
    setDrafts(initial); setError(null); setSaved('');
  }

  return (
    <section id={`settings-${section.code}`} aria-labelledby={`settings-${section.code}-title`} hidden={hidden}>
      <Card>
        <CardHeader title={<span id={`settings-${section.code}-title`}>{section.title}</span>} description={section.description} />
        <CardBody>
          {error && (
            <div ref={alertRef} tabIndex={-1} role="alert" className="mb-4 rounded border border-danger-300 bg-danger-50 px-3 py-2 text-sm text-danger-800">
              <p>{error.message}</p>
              {error.fields.length > 0 && (
                <ul className="mt-1 list-disc pl-5">
                  {error.fields.map((f) => (
                    <li key={f.key}><a className="underline" href={`#${idFor(f.key)}-control`}>{f.label}</a>: {f.message}</li>
                  ))}
                </ul>
              )}
            </div>
          )}
          {all.map((s) => (
            <SettingRow
              key={s.key}
              setting={s}
              hidden={!visibleKeys.has(s.key)}
              draft={drafts[s.key] ?? { useDefault: true, value: null }}
              error={fieldErrors[s.key]}
              canWrite={canWrite}
              onChange={(d) => edit(s.key, d)}
            />
          ))}
          <p className="mt-4 text-sm text-success-700" role="status">{saved}</p>
          {canWrite && (
            <div className="mt-2 flex flex-wrap items-center gap-3">
              <Button type="button" onClick={() => void save()} aria-disabled={saving || !dirty}>
                {saving ? 'Saving…' : `Save ${section.title.toLowerCase()} settings`}
              </Button>
              <Button type="button" variant="ghost" onClick={discard} aria-disabled={!dirty}>
                Discard changes
              </Button>
              {!dirty && <span className="text-xs text-neutral-700">No unsaved changes.</span>}
            </div>
          )}
        </CardBody>
      </Card>
    </section>
  );
}

function SettingRow({ setting: s, hidden, draft, error, canWrite, onChange }: {
  setting: Setting; hidden: boolean; draft: Draft; error: string | undefined; canWrite: boolean; onChange: (d: Draft) => void;
}) {
  const id = idFor(s.key);
  const controlId = `${id}-control`;
  const headingId = `${id}-heading`;
  const purposeId = `${id}-purpose`;
  const defaultId = `${id}-default`;
  const errorId = `${id}-error`;
  const describedBy = [purposeId, defaultId, error ? errorId : null].filter(Boolean).join(' ');
  const disabled = !canWrite || draft.useDefault;
  const differs = s.source === 'institution' && JSON.stringify(s.value) !== JSON.stringify(s.default);

  const sourceText = s.source === 'institution' ? (differs ? 'Your institution’s value' : 'Your institution’s value (same as the default)')
    : s.source === 'product-default' ? 'Product default' : 'Not set';

  return (
    <div className="border-t border-neutral-200 py-5 first:border-t-0 first:pt-0" data-setting={s.key} hidden={hidden}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 id={headingId} className="text-sm font-semibold text-neutral-900">{s.label}</h3>
        <p className="text-xs text-neutral-700">
          <span className={differs ? 'font-semibold text-primary-800' : ''}>{sourceText}</span>
          {s.setupDecision && <> · Decided at setup</>}
        </p>
      </div>
      <p id={purposeId} className="mt-1 text-sm text-neutral-800">{s.purpose}</p>
      <p id={defaultId} className="mt-1 text-sm text-neutral-700">
        {s.default !== null ? <>Product default: {describeValue(s, s.default)}. {s.defaultRationale}</> : <>No product default. {s.defaultRationale}</>}
      </p>

      <div className="mt-3">
        {s.default !== null && canWrite && (
          <label htmlFor={`${id}-use-default`} className="mb-2 flex items-center gap-2 text-sm text-neutral-800">
            {/* IS-06: named with its setting, the visible text first. */}
            <Checkbox
              id={`${id}-use-default`}
              aria-labelledby={`${id}-use-default-text ${headingId}`}
              checked={draft.useDefault}
              onChange={(e) => onChange({ ...draft, useDefault: e.target.checked })}
            />
            <span id={`${id}-use-default-text`}>Use the product default</span>
          </label>
        )}
        {canWrite
          ? <Control setting={s} draft={draft} disabled={disabled} controlId={controlId} describedBy={describedBy} invalid={!!error} onChange={(value) => onChange({ ...draft, value })} />
          : <p className="text-sm text-neutral-900"><span className="font-medium">In force: </span>{describeValue(s, s.value)}</p>}
        {error && <p id={errorId} className="mt-1 text-sm text-danger-700">{error}</p>}
      </div>

      <details className="mt-3 text-sm">
        <summary className="cursor-pointer text-primary-700 underline" aria-labelledby={`${id}-more ${headingId}`}>
          <span id={`${id}-more`}>More about this setting</span>
        </summary>
        {/* IS-04: no sideways scroll at 320 px. */}
        <dl className="mt-2 grid grid-cols-[minmax(0,1fr)] gap-x-4 gap-y-1 text-neutral-800 sm:grid-cols-[12rem_minmax(0,1fr)]">
          <dt className="font-medium">What it changes</dt><dd>{s.effect}</dd>
          <dt className="font-medium">If you change it</dt><dd>{s.consequence}</dd>
          <dt className="font-medium">Who decides</dt><dd>{s.owner}. A tenant administrator records the decision here.</dd>
          <dt className="font-medium">In force now</dt><dd>{describeValue(s, s.value)}</dd>
          <dt className="font-medium">Last changed</dt>
          <dd>{s.lastChange ? `By ${s.lastChange.changedBy} on ${formatDate(s.lastChange.changedAt)}` : 'Not changed here'}</dd>
          {s.checklistItem && (
            <><dt className="font-medium">Adoption checklist</dt><dd><a className="text-primary-700 underline" href={CHECKLIST_URL} target="_blank" rel="noreferrer">Item {s.checklistItem}<span className="sr-only"> (opens in a new tab)</span></a></dd></>
          )}
          <dt className="font-medium">Decided in</dt><dd>{s.reference}</dd>
          <dt className="font-medium">Setting key</dt><dd className="font-mono text-xs [overflow-wrap:anywhere]">{s.key}</dd>
        </dl>
      </details>
    </div>
  );
}

function Control({ setting: s, draft, disabled, controlId, describedBy, invalid, onChange }: {
  setting: Setting; draft: Draft; disabled: boolean; controlId: string; describedBy: string; invalid: boolean; onChange: (value: unknown) => void;
}) {
  const t = s.type;
  const shown = draft.useDefault ? s.default : draft.value;
  const hintId = `${controlId}-hint`;
  const label = <label htmlFor={controlId} className="block text-sm font-medium text-neutral-800">{s.label}</label>;
  // IS-07: the unit, range and "leave empty" hints are part of the field's description.
  const withHint = `${describedBy} ${hintId}`;

  switch (t.kind) {
    case 'boolean':
    case 'choice': {
      const options = t.kind === 'boolean' ? [{ code: 'true', label: 'Yes' }, { code: 'false', label: 'No' }] : t.options ?? [];
      const current = t.kind === 'boolean' ? (shown === true ? 'true' : shown === false ? 'false' : '') : String(shown ?? '');
      return (
        <fieldset id={controlId} tabIndex={-1} aria-describedby={describedBy} disabled={disabled}>
          <legend className="text-sm font-medium text-neutral-800">{s.label}</legend>
          <div className="mt-1 flex flex-col gap-1">
            {options.map((o) => (
              <label key={o.code} className="flex items-center gap-2 text-sm text-neutral-800">
                <input
                  type="radio"
                  name={controlId}
                  checked={current === o.code}
                  onChange={() => onChange(t.kind === 'boolean' ? o.code === 'true' : o.code)}
                />
                {o.label}
              </label>
            ))}
          </div>
        </fieldset>
      );
    }
    case 'choice-list':
    case 'id-list': {
      const options = t.options ?? [];
      const list = Array.isArray(shown) ? (shown as string[]) : [];
      return (
        <fieldset id={controlId} tabIndex={-1} aria-describedby={describedBy} disabled={disabled}>
          <legend className="text-sm font-medium text-neutral-800">{s.label}</legend>
          <div className="mt-1 flex max-h-64 flex-col gap-1 overflow-y-auto">
            {options.length === 0 && <p className="text-sm text-neutral-700">{t.kind === 'id-list' ? 'There are no programmes to choose from yet.' : 'There is nothing to choose from yet.'}</p>}
            {options.map((o) => (
              <label key={o.code} className="flex items-center gap-2 text-sm text-neutral-800">
                <Checkbox
                  checked={list.includes(o.code)}
                  aria-invalid={invalid || undefined}
                  onChange={(e) => onChange(e.target.checked ? [...list, o.code] : list.filter((c) => c !== o.code))}
                />
                {o.label}
              </label>
            ))}
          </div>
        </fieldset>
      );
    }
    case 'integer':
      return (
        <div>
          {label}
          <div className="mt-1 flex flex-wrap items-center gap-2">
            <Input id={controlId} disabled={disabled} aria-describedby={withHint} aria-invalid={invalid || undefined}
              type="number" inputMode="numeric" min={t.min} max={t.max} step={1} className="w-32" invalid={invalid}
              value={draft.useDefault ? String(s.default ?? '') : String(draft.value ?? '')}
              onChange={(e) => onChange(e.target.value)} />
            <span id={hintId} className="text-sm text-neutral-700">{t.unit}, from {t.min} to {t.max}</span>
          </div>
        </div>
      );
    case 'date-time':
      return (
        <div>
          {label}
          <Input id={controlId} disabled={disabled} aria-describedby={withHint} aria-invalid={invalid || undefined}
            type="datetime-local" className="mt-1 w-64 max-w-full" invalid={invalid}
            value={draft.useDefault ? '' : String(draft.value ?? '')} onChange={(e) => onChange(e.target.value)} />
          <p id={hintId} className="mt-1 text-xs text-neutral-700">In your computer’s local time. Leave empty to leave it unset.</p>
        </div>
      );
    default: {
      const hint = [t.patternHint ?? (t.kind === 'time-zone' ? 'A time zone such as Europe/London' : null), s.default === null ? 'Leave empty to leave it unset' : null]
        .filter(Boolean).join('. ');
      return (
        <div>
          {label}
          <Input id={controlId} disabled={disabled} aria-describedby={hint ? withHint : describedBy} aria-invalid={invalid || undefined}
            type="text" className="mt-1 w-80 max-w-full" invalid={invalid} maxLength={t.maxLength}
            value={draft.useDefault ? String(s.default ?? '') : String(draft.value ?? '')}
            onChange={(e) => onChange(e.target.value)} />
          {hint && <p id={hintId} className="mt-1 text-xs text-neutral-700">{hint}.</p>}
        </div>
      );
    }
  }
}
