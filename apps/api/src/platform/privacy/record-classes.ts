/**
 * Record classes for retention (BL-478, BL-551; BP-08 delegate review N-1).
 *
 * Each class of record held about a person has its own period, from the
 * institution's `retention_schedule` rows whose `entity_type` is the class
 * code and whose `trigger_event_code` is the class's trigger. A person's
 * identity is anonymised only when every class held about them is due; a
 * class with its own disposal (a rights-request case) is disposed of on its
 * own when it falls due.
 *
 * With no schedule a class takes its product default; with no default it is
 * never due (adoption checklist A-38: keep everything rather than guess).
 * Periods come from the data-subject register and the SME decisions; the
 * institution's schedule overrides them.
 */

export type RetentionTrigger = 'end-of-study' | 'award-conferred' | 'request-closed';

/** A schedule's period: whole months, or kept permanently. */
export type RetentionPeriod = number | 'permanent';

export interface RecordClass {
  /** retention_schedule.entity_type (value set retention-record-class). */
  code:          string;
  label:         string;
  trigger:       RetentionTrigger;
  /** Months when the institution sets no schedule; null keeps the class until it does. */
  defaultMonths: number | null;
  /** What the register holds under this class, for the records manager. */
  covers:        string;
}

export const RECORD_CLASSES: readonly RecordClass[] = [
  {
    code: 'student-record', label: 'Student record', trigger: 'end-of-study', defaultMonths: null,
    covers: 'Identity, contact, enrolment, module, assessment and progression records (register sections 1 to 4: study plus 6 years)',
  },
  {
    code: 'finance-record', label: 'Finance record', trigger: 'end-of-study', defaultMonths: null,
    covers: 'Fee liability, SLC, bursary, hardship and studentship records (register section 6: 7 years, financial records)',
  },
  {
    code: 'research-record', label: 'Research degree record', trigger: 'end-of-study', defaultMonths: null,
    covers: 'Research milestones, supervision and examination (register section 5: study plus 7 years)',
  },
  {
    code: 'award-record', label: 'Award record', trigger: 'award-conferred', defaultMonths: null,
    covers: 'Awards, classifications and transcripts; often kept permanently, so with no schedule award holders go to the DPO',
  },
  {
    code: 'rights-request', label: 'Rights-request case', trigger: 'request-closed', defaultMonths: 72,
    covers: 'The individual-rights request, its scope, search manifest and decision (SME-35, A-40: 6 years after closure)',
  },
];

export const recordClass = (code: string): RecordClass => {
  const c = RECORD_CLASSES.find((x) => x.code === code);
  if (!c) throw new Error(`Unknown record class ${code}`);
  return c;
};

/**
 * The longest of a class's schedules, so overlapping schedules keep the
 * record longer, never shorter. A period that is not a whole number of
 * months is read as permanent: an unreadable schedule never disposes.
 */
export function longestPeriod(periods: readonly string[]): RetentionPeriod | null {
  if (periods.length === 0) return null;
  let longest = 0;
  for (const raw of periods) {
    const v = raw.trim();
    if (!/^\d+$/.test(v)) return 'permanent';
    longest = Math.max(longest, Number(v));
  }
  return longest;
}

export interface ClassPeriod {
  recordClass: string;
  trigger:     RetentionTrigger;
  period:      RetentionPeriod | null;
  source:      'schedule' | 'product-default' | 'none';
}

/** Each class's period from the institution's schedules, else the product default. */
export function resolvePeriods(schedules: ReadonlyArray<{ entityType: string; trigger: string; period: string }>): ClassPeriod[] {
  return RECORD_CLASSES.map((c) => {
    const own = longestPeriod(schedules.filter((s) => s.entityType === c.code && s.trigger === c.trigger).map((s) => s.period));
    if (own !== null) return { recordClass: c.code, trigger: c.trigger, period: own, source: 'schedule' };
    if (c.defaultMonths !== null) return { recordClass: c.code, trigger: c.trigger, period: c.defaultMonths, source: 'product-default' };
    return { recordClass: c.code, trigger: c.trigger, period: null, source: 'none' };
  });
}

/** The ISO date `months` calendar months before `isoDate`, clamped to the month's end. */
export function monthsBefore(isoDate: string, months: number): string {
  const [y, m, d] = isoDate.split('-').map(Number) as [number, number, number];
  const total = y * 12 + (m - 1) - months;
  const year = Math.floor(total / 12);
  const month = total - year * 12;
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return new Date(Date.UTC(year, month, Math.min(d, lastDay))).toISOString().slice(0, 10);
}

export type ClassVerdict =
  | { due: true }
  | { due: false; reason: `no-schedule:${string}` | `kept-permanently:${string}` | `not-due:${string}` };

/** Whether one class is due, given its trigger date (ISO) and today. */
export function classVerdict(p: ClassPeriod, triggerDate: string, today: string): ClassVerdict {
  if (p.period === null) return { due: false, reason: `no-schedule:${p.recordClass}` };
  if (p.period === 'permanent') return { due: false, reason: `kept-permanently:${p.recordClass}` };
  return triggerDate.slice(0, 10) < monthsBefore(today, p.period) ? { due: true } : { due: false, reason: `not-due:${p.recordClass}` };
}
