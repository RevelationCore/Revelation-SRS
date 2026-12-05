/**
 * The institution settings catalogue (BL-632).
 *
 * Every key a tenant may hold in `tenant.configuration` is listed here, with
 * its type, the product default and why, and plain-English text saying what
 * it is for, what it changes and what changing it means. Writes are validated
 * against this list (an unknown key or a wrong type is refused), and the text
 * is the source for every on-screen explanation (BL-633, BL-645).
 *
 * Keys are dot paths into the stored JSON: `access.graceDays.withdrawn` is
 * `configuration.access.graceDays.withdrawn`. A value the institution has not
 * set falls back to `default`; `default: null` means there is no product
 * default and the feature that needs it waits until the institution sets it.
 *
 * Adding a setting: add its entry here, read it in code, and give it a
 * checklist item when an institution has to decide it at adoption.
 */

import { DEFAULT_RETROSPECTIVE_CONFIRMER_ROLES, RETROSPECTIVE_CONFIRMER_ROLES } from './permissions.js';

export interface SettingOption {
  code:  string;
  label: string;
}

export type SettingType =
  | { kind: 'boolean' }
  | { kind: 'integer'; min: number; max: number; unit: string }
  | { kind: 'text'; maxLength: number; pattern?: string; patternHint?: string }
  | { kind: 'choice'; options: readonly SettingOption[] }
  | { kind: 'choice-list'; options: readonly SettingOption[]; minItems: number }
  | { kind: 'date-time' }
  | { kind: 'id-list' }
  | { kind: 'time-zone' };

export const SETTING_SECTIONS = [
  { code: 'institution',      title: 'Institution',                     description: 'Who the institution is, and the identifiers regulators and UCAS know it by.' },
  { code: 'calendar',         title: 'Calendar and working days',       description: 'Which bank holidays apply and how deadlines count working days.' },
  { code: 'registration',     title: 'Registration and non-registration', description: 'What students accept at registration, what blocks it, and how non-registration is handled.' },
  { code: 'status-changes',   title: 'Status changes',                  description: 'How far back or forward a withdrawal, interruption or other status change may be dated, and who confirms a late one.' },
  { code: 'access',           title: 'Account access for leavers',      description: 'How long people keep limited access to their account after they leave or a case closes.' },
  { code: 'module-selection', title: 'Module selection',                description: 'When students may choose modules and how places are allocated when they are limited.' },
  { code: 'curriculum',       title: 'Curriculum',                      description: 'Which system is the master for each kind of curriculum record.' },
  { code: 'assessment',       title: 'Assessment and exam boards',      description: 'The academic rules the boards use, and what the board pack checks.' },
  { code: 'pgr',              title: 'Research degrees',                description: 'How examiners see each other’s reports and how long their access lasts.' },
  { code: 'admissions',       title: 'Admissions, Clearing and UCAS',   description: 'The applicant portal, the Clearing window, and how decisions reach UCAS.' },
  { code: 'immigration',      title: 'Immigration and right to study',  description: 'Sponsor-licence status, right-to-study checks and CAS controls.' },
  { code: 'privacy',          title: 'Privacy',                         description: 'Protection for small groups in reports, and notices when a restriction is lifted.' },
  { code: 'documents',        title: 'Documents',                       description: 'Public checking of awards and transcripts the institution issues.' },
  { code: 'timetabling',      title: 'Timetabling',                     description: 'How old a timetable may be before it is treated as out of date.' },
] as const;

export type SettingSectionCode = (typeof SETTING_SECTIONS)[number]['code'];

export interface SettingDefinition {
  key:              string;
  section:          SettingSectionCode;
  /** A short name for the setting, in plain English. */
  label:            string;
  type:             SettingType;
  /** The product default, used while the institution has not set a value; null when there is none. */
  default:          unknown;
  /** Why the product chose that default (or why there is none). */
  defaultRationale: string;
  /** The institutional or regulatory question the setting answers. */
  purpose:          string;
  /** What the setting changes in the system. */
  effect:           string;
  /** What changing it means, including for records already held. */
  consequence:      string;
  /** The institutional role that owns the decision. */
  owner:            string;
  /** Decided once at institution setup (BL-645), rather than tuned in normal running. */
  setupDecision:    boolean;
  /** The adoption-checklist item (docs/product/institution-adoption-checklist.md), if any. */
  checklistItem:    string | null;
  /** The decision, ADR or backlog item the setting comes from. */
  reference:        string;
}

const DAYS = (min: number, max: number): SettingType => ({ kind: 'integer', min, max, unit: 'days' });
const YES_NO: SettingType = { kind: 'boolean' };

const OWNERS = {
  registrar:      'Academic Registrar',
  dpo:            'Data Protection Officer',
  admissions:     'Head of Admissions',
  authorising:    'Authorising Officer (UKVI sponsor licence)',
  examinations:   'Head of Examinations and Awards',
  research:       'Head of the Doctoral College',
  finance:        'Director of Finance',
  curriculum:     'Head of Academic Quality',
  it:             'Head of IT Services',
  timetabling:    'Head of Timetabling',
} as const;

const ROLE_LABELS: Record<(typeof RETROSPECTIVE_CONFIRMER_ROLES)[number], string> = {
  'registry-administrator': 'Registry administrator',
  'programme-approver':     'Programme approver',
  'regulatory-officer':     'Regulatory officer',
  'pgr-administrator':      'Research degrees administrator',
  'finance-administrator':  'Finance administrator',
};

/** Curriculum record types the curriculum system can master (D-22 rule 5). */
const CURRICULUM_OBJECT_TYPES = [
  ['programme', 'Programmes'], ['module', 'Modules'], ['route', 'Programme routes'], ['rule-set', 'Programme rule sets'],
  ['module-group', 'Module groups'], ['module-group-member', 'Module group members'], ['learning-outcome', 'Learning outcomes'],
  ['module-offering', 'Module offerings'],
] as const;

export const SETTINGS_CATALOGUE: readonly SettingDefinition[] = [
  // ── Institution ───────────────────────────────────────────────────────────
  {
    key: 'institutionName', section: 'institution', label: 'Institution name',
    type: { kind: 'text', maxLength: 200 }, default: null,
    defaultRationale: 'Every institution has its own name; there is no product default.',
    purpose: 'The name the institution is known by.',
    effect: 'Shown in the admin header and on generated letters and documents.',
    consequence: 'New documents use the new name; documents already issued keep the name they were issued under.',
    owner: OWNERS.registrar, setupDecision: true, checklistItem: null, reference: 'Tenant configuration (Phase 10)',
  },
  {
    key: 'defaultLocale', section: 'institution', label: 'Default language',
    type: { kind: 'text', maxLength: 10, pattern: '^[a-z]{2,3}(-[A-Z]{2})?$', patternHint: 'A language tag such as en-GB or cy-GB' },
    default: 'en-GB',
    defaultRationale: 'UK English, the language the product is written in.',
    purpose: 'The language people see when they have not chosen one.',
    effect: 'Sets the starting language for staff and students.',
    consequence: 'Changes what new sessions show; anyone who has chosen a language keeps it.',
    owner: OWNERS.registrar, setupDecision: true, checklistItem: null, reference: 'Globalisation (ADR-012)',
  },
  {
    key: 'defaultTimezone', section: 'institution', label: 'Time zone',
    type: { kind: 'time-zone' }, default: 'Europe/London',
    defaultRationale: 'All UK institutions keep UK time.',
    purpose: 'Which clock the institution’s days start and end by.',
    effect: 'Sets where a day begins for effective dates, deadlines and date checks (for example a date of birth cannot be later than today).',
    consequence: 'Dates already recorded keep their instant; a change moves where future day boundaries fall.',
    owner: OWNERS.registrar, setupDecision: true, checklistItem: null, reference: 'ADR-037 item 4; principle §19',
  },
  {
    key: 'defaultCurrencyCode', section: 'institution', label: 'Currency',
    type: { kind: 'text', maxLength: 3, pattern: '^[A-Z]{3}$', patternHint: 'A three-letter ISO 4217 code such as GBP' },
    default: 'GBP',
    defaultRationale: 'UK fees are charged in pounds sterling.',
    purpose: 'The currency fees and amounts are shown in.',
    effect: 'Sets the currency shown with amounts.',
    consequence: 'Amounts already recorded keep their own currency.',
    owner: OWNERS.finance, setupDecision: true, checklistItem: null, reference: 'Globalisation (ADR-012)',
  },
  {
    key: 'academicYearStartMonth', section: 'institution', label: 'Month the academic year starts',
    type: { kind: 'integer', min: 1, max: 12, unit: 'month (1 to 12)' }, default: 9,
    defaultRationale: 'Most UK academic years start in September.',
    purpose: 'When the institution’s academic year begins.',
    effect: 'Used to suggest academic years when staff set up periods and intakes.',
    consequence: 'Changes suggestions only; academic periods already set up keep their dates.',
    owner: OWNERS.registrar, setupDecision: true, checklistItem: null, reference: 'Tenant configuration (Phase 10)',
  },
  {
    key: 'ukprn', section: 'institution', label: 'UK Provider Reference Number (UKPRN)',
    type: { kind: 'text', maxLength: 8, pattern: '^1[0-9]{7}$', patternHint: 'Eight digits starting with 1' }, default: null,
    defaultRationale: 'Each provider has its own UKPRN from the UK Register of Learning Providers.',
    purpose: 'The number regulators, funders and HESA know the institution by.',
    effect: 'Identifies the institution in regulatory returns and exchanges.',
    consequence: 'Returns already submitted keep the number they were made with.',
    owner: OWNERS.registrar, setupDecision: true, checklistItem: null, reference: 'Regulatory returns (ADR-018)',
  },
  {
    key: 'hesaSubscriberId', section: 'institution', label: 'HESA provider identifier',
    type: { kind: 'text', maxLength: 10 }, default: null,
    defaultRationale: 'Each provider has its own HESA identifier.',
    purpose: 'The identifier the institution submits to HESA under.',
    effect: 'Identifies the institution in HESA returns.',
    consequence: 'Returns already submitted keep the identifier they were made with.',
    owner: OWNERS.registrar, setupDecision: true, checklistItem: null, reference: 'Regulatory returns (ADR-018)',
  },
  {
    key: 'ucasProviderCode', section: 'institution', label: 'UCAS institution code',
    type: { kind: 'text', maxLength: 5 }, default: null,
    defaultRationale: 'Each provider has its own UCAS code.',
    purpose: 'The code UCAS knows the institution by.',
    effect: 'Identifies the institution in UCAS exchanges.',
    consequence: 'Exchanges already sent keep the code they were sent with.',
    owner: OWNERS.admissions, setupDecision: true, checklistItem: null, reference: 'UCAS exchange (BP-01)',
  },

  // ── Calendar ──────────────────────────────────────────────────────────────
  {
    key: 'calendar.division', section: 'calendar', label: 'Bank holiday division',
    type: { kind: 'choice', options: [
      { code: 'england-and-wales', label: 'England and Wales' }, { code: 'scotland', label: 'Scotland' }, { code: 'northern-ireland', label: 'Northern Ireland' },
    ] },
    default: 'england-and-wales',
    defaultRationale: 'The product supports institutions in England first (SME-54).',
    purpose: 'Which nation’s bank holidays the institution observes.',
    effect: 'Decides which bank holidays are skipped when deadlines are counted in working days.',
    consequence: 'Deadlines set after the change count the new holidays; deadlines already set keep their dates.',
    owner: OWNERS.registrar, setupDecision: true, checklistItem: 'A-73', reference: 'BL-178; SME-54 to SME-58 (becomes part of the institution profile, BL-642)',
  },
  {
    key: 'calendar.bankHolidays.source', section: 'calendar', label: 'Where bank holidays come from',
    type: { kind: 'choice', options: [
      { code: 'upload', label: 'Uploaded by staff' }, { code: 'gov-uk', label: 'Fetched from GOV.UK' },
    ] },
    default: 'upload',
    defaultRationale: 'Fetching needs outbound access to GOV.UK, which not every hosting allows.',
    purpose: 'Whether staff upload the bank-holiday list or the system fetches it from GOV.UK.',
    effect: 'With GOV.UK chosen, the bank-holiday import can fetch the list itself.',
    consequence: 'Only changes how the next import gets the list; holidays already imported stay.',
    owner: OWNERS.it, setupDecision: false, checklistItem: null, reference: 'BL-178',
  },

  // ── Registration ──────────────────────────────────────────────────────────
  {
    key: 'registrationTermsVersion', section: 'registration', label: 'Registration terms version',
    type: { kind: 'text', maxLength: 50 }, default: null,
    defaultRationale: 'Only the institution can say which terms and conditions are in force.',
    purpose: 'Which version of the terms and conditions students accept when they register.',
    effect: 'Recorded against each student’s registration; a registration period cannot open until it is set.',
    consequence: 'Students registering after the change accept the new version; earlier acceptances keep the version accepted (CMA consumer law guidance).',
    owner: OWNERS.registrar, setupDecision: true, checklistItem: 'A-54', reference: 'BP-02; CMA182',
  },
  {
    key: 'registration.financialHoldBlocks', section: 'registration', label: 'Does an unpaid tuition fee block registration?',
    type: { kind: 'choice', options: [
      { code: 'none', label: 'No: registration goes ahead' }, { code: 'tuition-hold', label: 'Yes: a tuition hold blocks registration' },
    ] },
    default: 'none',
    defaultRationale: 'Blocking registration for debt has consumer-law and OfS condition C risks; an institution must choose it deliberately.',
    purpose: 'Whether a financial hold for unpaid tuition stops a student registering.',
    effect: 'With a block, registration is refused while a tuition hold is in place.',
    consequence: 'Applies to registrations from the change; completed registrations are not undone.',
    owner: OWNERS.finance, setupDecision: true, checklistItem: 'A-53', reference: 'BP-02; SME decisions on financial registration',
  },
  {
    key: 'financialRegistration.slcCountsAsArranged', section: 'registration', label: 'Student finance counts as payment arranged',
    type: YES_NO, default: true,
    defaultRationale: 'A confirmed Student Loans Company tuition loan is the usual way UK students pay.',
    purpose: 'Whether a Student Loans Company tuition loan counts as having arranged to pay.',
    effect: 'With yes, a student with SLC funding meets the financial part of registration.',
    consequence: 'Changes the next financial registration check; recorded outcomes stay.',
    owner: OWNERS.finance, setupDecision: false, checklistItem: null, reference: 'BP-02 financial registration',
  },
  {
    key: 'nonRegistrationMinContactAttempts', section: 'registration', label: 'Contact attempts before non-registration',
    type: { kind: 'integer', min: 0, max: 10, unit: 'attempts' }, default: 2,
    defaultRationale: 'Two recorded attempts is common sector practice before withdrawing a student who has not registered.',
    purpose: 'How many times staff must try to contact a student before treating them as not registered.',
    effect: 'A non-registration case cannot proceed until this many contact attempts are recorded.',
    consequence: 'Applies to cases from the change; cases already decided stay.',
    owner: OWNERS.registrar, setupDecision: false, checklistItem: null, reference: 'BP-02 non-registration',
  },
  {
    key: 'nonRegistrationNoticeDays', section: 'registration', label: 'Notice before non-registration',
    type: DAYS(0, 90), default: 14,
    defaultRationale: 'Fourteen days gives a student time to respond before their record is closed.',
    purpose: 'How long a student is given, after notice, before they are treated as not registered.',
    effect: 'Sets the notice period on a non-registration case.',
    consequence: 'Applies to notices from the change; notices already sent keep their date.',
    owner: OWNERS.registrar, setupDecision: false, checklistItem: null, reference: 'BP-02 non-registration',
  },

  // ── Status changes ────────────────────────────────────────────────────────
  {
    key: 'statusCase.retrospectiveLimitDays', section: 'status-changes', label: 'How far back a status change may be dated without a second check',
    type: DAYS(0, 3660), default: 30,
    defaultRationale: 'SME-30: 30 days covers late notice of withdrawal; anything older affects funding returns already made.',
    purpose: 'How far back a status change can take effect before it needs a reason and a second person to confirm it.',
    effect: 'A change dated further back needs a reason code and confirmation by someone else in a confirming role.',
    consequence: 'Applies to decisions from the change; changes already applied stay.',
    owner: OWNERS.registrar, setupDecision: false, checklistItem: 'A-81', reference: 'BL-216; SME-30',
  },
  {
    key: 'statusCase.retrospectiveConfirmerRoles', section: 'status-changes', label: 'Who confirms a late status change',
    type: { kind: 'choice-list', minItems: 1, options: RETROSPECTIVE_CONFIRMER_ROLES.map((code) => ({ code, label: ROLE_LABELS[code] })) },
    default: [...DEFAULT_RETROSPECTIVE_CONFIRMER_ROLES],
    defaultRationale: 'A small institution may have only registry staff; it is always a different person from the one who proposed it.',
    purpose: 'Which roles may confirm a status change dated beyond the limit.',
    effect: 'Only someone in one of these roles, and not the proposer, can confirm.',
    consequence: 'Applies to confirmations from the change, including ones already waiting.',
    owner: OWNERS.registrar, setupDecision: false, checklistItem: 'A-81', reference: 'BL-216',
  },
  {
    key: 'statusCase.futureLimitDays', section: 'status-changes', label: 'How far ahead a status change may be dated',
    type: DAYS(0, 3660), default: 366,
    defaultRationale: 'A year ahead covers an interruption agreed for the next academic year.',
    purpose: 'How far in the future a status change can be set to take effect.',
    effect: 'A change dated further ahead is refused.',
    consequence: 'Applies to decisions from the change; pending changes stay.',
    owner: OWNERS.registrar, setupDecision: false, checklistItem: 'A-88', reference: 'ADR-037; BL-562',
  },

  // ── Access ────────────────────────────────────────────────────────────────
  {
    key: 'access.graceDays.withdrawn', section: 'access', label: 'Account access after withdrawal',
    type: DAYS(0, 3660), default: 90,
    defaultRationale: 'SME-38: 90 days; a withdrawn student is the one most likely to appeal.',
    purpose: 'How long a student who withdraws keeps limited access to their account.',
    effect: 'The account ends this many days after withdrawal, unless an appeal or complaint keeps it.',
    consequence: 'Applies to accounts not yet ended; accounts already ended are not reopened.',
    owner: OWNERS.registrar, setupDecision: false, checklistItem: 'A-61', reference: 'BL-186; SME-38',
  },
  {
    key: 'access.graceDays.graduated', section: 'access', label: 'Account access after graduation',
    type: DAYS(0, 3660), default: 90,
    defaultRationale: 'SME-38: 90 days to collect documents and appeal.',
    purpose: 'How long a graduate keeps limited access to their account.',
    effect: 'The account ends this many days after the award, unless an appeal or complaint keeps it.',
    consequence: 'Applies to accounts not yet ended; accounts already ended are not reopened.',
    owner: OWNERS.registrar, setupDecision: false, checklistItem: 'A-61', reference: 'BL-186; SME-38',
  },
  {
    key: 'access.afterCaseClosedDays', section: 'access', label: 'Account access after an appeal or complaint closes',
    type: DAYS(0, 3660), default: 30,
    defaultRationale: 'SME-38: 30 days to read the outcome and take it to the ombudsman.',
    purpose: 'How long a leaver keeps access after their appeal, complaint or ombudsman case closes.',
    effect: 'Keeps the account limited, not ended, until this many days after the case closes.',
    consequence: 'Applies to accounts not yet ended.',
    owner: OWNERS.registrar, setupDecision: false, checklistItem: 'A-61', reference: 'BL-464; SME-38',
  },
  {
    key: 'access.applicantAccountEndDays', section: 'access', label: 'Applicant account after the cycle',
    type: DAYS(0, 3660), default: 90,
    defaultRationale: 'Ninety days covers late confirmation and Clearing questions.',
    purpose: 'How long an applicant who does not enrol keeps their account.',
    effect: 'The applicant account ends this many days after the final decision.',
    consequence: 'Applies to accounts not yet ended.',
    owner: OWNERS.admissions, setupDecision: false, checklistItem: null, reference: 'BL-186',
  },

  // ── Module selection ──────────────────────────────────────────────────────
  {
    key: 'moduleSelection.windowEnforcement', section: 'module-selection', label: 'Are module choices limited to selection windows?',
    type: { kind: 'choice', options: [
      { code: 'when-configured', label: 'Only where a window is set up' }, { code: 'required', label: 'Always: no window, no choices' },
    ] },
    default: 'when-configured',
    defaultRationale: 'Institutions adopting the product may not have set up windows for every programme yet.',
    purpose: 'Whether students may choose modules outside a selection window.',
    effect: 'With always, a student can only choose modules while a window is open for them.',
    consequence: 'Applies to choices from the change; choices already made stay.',
    owner: OWNERS.registrar, setupDecision: false, checklistItem: null, reference: 'Module selection rules (2026-08-02)',
  },
  {
    key: 'moduleSelection.allocation.priority', section: 'module-selection', label: 'Who gets limited places first',
    type: { kind: 'choice-list', minItems: 0, options: [{ code: 'stage-descending', label: 'Later-stage students first' }] },
    default: ['stage-descending'],
    defaultRationale: 'Later-stage students have fewer chances left to take a module.',
    purpose: 'The order in which students are given places on full modules, before a random draw.',
    effect: 'Allocation runs order students by these rules, then at random.',
    consequence: 'Applies to allocation runs from the change; earlier runs keep their results.',
    owner: OWNERS.registrar, setupDecision: false, checklistItem: 'A-67', reference: 'Ranked allocation (rsd-1)',
  },

  // ── Curriculum ────────────────────────────────────────────────────────────
  ...CURRICULUM_OBJECT_TYPES.map(([type, label]): SettingDefinition => ({
    key: `curriculum.masteredBy.${type}`, section: 'curriculum', label: `Master system for ${label.toLowerCase()}`,
    type: { kind: 'choice', options: [{ code: 'srs', label: 'This system' }, { code: 'curriculum-system', label: 'The curriculum management system' }] },
    default: 'srs',
    defaultRationale: 'Without a curriculum system connected, records are kept here.',
    purpose: `Which system is the authoritative source for ${label.toLowerCase()}.`,
    effect: 'With the curriculum system as master, changes arrive by publication and are not edited here.',
    consequence: 'Changes which system future edits come from; records already held stay.',
    owner: OWNERS.curriculum, setupDecision: true, checklistItem: null, reference: 'D-22 rule 5',
  })),

  // ── Assessment ────────────────────────────────────────────────────────────
  {
    key: 'rules.builtInDefaults', section: 'assessment', label: 'Use the product’s built-in academic rules',
    type: { kind: 'choice', options: [
      { code: 'refuse', label: 'No: every programme needs its own rules' }, { code: 'allow', label: 'Yes: demonstration only' },
    ] },
    default: 'refuse',
    defaultRationale: 'SME-9: results must come from the institution’s own regulations, never a product guess.',
    purpose: 'Whether a calculation may fall back to the product’s example pass marks and classification rules.',
    effect: 'With refuse, a calculation stops and says which rule is missing. Allow is accepted only on a demonstration tenant.',
    consequence: 'Applies to calculations from the change; results already calculated stay.',
    owner: OWNERS.examinations, setupDecision: true, checklistItem: 'A-2', reference: 'BL-391; SME-9',
  },
  {
    key: 'examBoard.pack.blockOnRuleDrift', section: 'assessment', label: 'Stop the board if rules changed after the pack',
    type: YES_NO, default: false,
    defaultRationale: 'The board is shown the change and can decide; stopping outright is a stricter local choice.',
    purpose: 'Whether a board must regenerate its pack when the academic rules changed after it was made.',
    effect: 'With yes, the board cannot decide on a pack made under rules that have since changed.',
    consequence: 'Applies to board decisions from the change.',
    owner: OWNERS.examinations, setupDecision: false, checklistItem: null, reference: 'Exam board evidence (BL-265)',
  },

  // ── Research degrees ──────────────────────────────────────────────────────
  {
    key: 'pgr.examinerReports.exchange', section: 'pgr', label: 'When examiners see each other’s reports',
    type: { kind: 'choice', options: [
      { code: 'after-all-submitted', label: 'After every examiner has submitted' },
      { code: 'after-own-submitted', label: 'After the examiner has submitted their own' },
      { code: 'staff-only', label: 'Never: staff only' },
    ] },
    default: 'after-all-submitted',
    defaultRationale: 'Independent preliminary reports are the common UK expectation (QAA Quality Code).',
    purpose: 'When a thesis examiner may read the other examiners’ preliminary reports.',
    effect: 'Controls whether examiners see other reports, and when.',
    consequence: 'Applies to examinations from the change, including ones in progress.',
    owner: OWNERS.research, setupDecision: false, checklistItem: null, reference: 'ADR-023 PGR lifecycle',
  },
  {
    key: 'pgr.examinerAccess.graceDays', section: 'pgr', label: 'Examiner access after the examination',
    type: DAYS(0, 3660), default: 30,
    defaultRationale: 'Thirty days covers corrections queries after the outcome.',
    purpose: 'How long an external examiner keeps access after the examination ends.',
    effect: 'The examiner’s account ends this many days after the examination closes.',
    consequence: 'Applies to accounts not yet ended.',
    owner: OWNERS.research, setupDecision: false, checklistItem: null, reference: 'BL-186',
  },

  // ── Admissions ────────────────────────────────────────────────────────────
  {
    key: 'admissions.applicantPortal.enabled', section: 'admissions', label: 'Applicant portal',
    type: YES_NO, default: true,
    defaultRationale: 'Applicants can see their applications and reply to offers.',
    purpose: 'Whether applicants can use the portal.',
    effect: 'With no, applicants cannot sign in to see or reply to their applications.',
    consequence: 'Takes effect at once for every applicant.',
    owner: OWNERS.admissions, setupDecision: false, checklistItem: null, reference: 'D-39 applicant portal',
  },
  {
    key: 'admissions.applicantPortal.readOnlyChannels', section: 'admissions', label: 'Applications replied to elsewhere',
    type: { kind: 'choice-list', minItems: 0, options: [
      { code: 'ucas', label: 'UCAS' }, { code: 'direct', label: 'Direct' }, { code: 'agent', label: 'Agent' },
      { code: 'international-direct', label: 'International direct' }, { code: 'international-agent', label: 'International agent' },
      { code: 'clearing', label: 'Clearing' },
    ] },
    default: ['ucas', 'clearing'],
    defaultRationale: 'UCAS applicants reply in UCAS Hub; replying in two places would conflict.',
    purpose: 'For which application routes the applicant must reply somewhere else, not in the portal.',
    effect: 'Applicants on these routes see their application but reply through the other channel.',
    consequence: 'Takes effect at once for every applicant on those routes.',
    owner: OWNERS.admissions, setupDecision: false, checklistItem: null, reference: 'D-39 applicant portal',
  },
  {
    key: 'clearing.opensAt', section: 'admissions', label: 'Clearing opens',
    type: { kind: 'date-time' }, default: null,
    defaultRationale: 'The Clearing window changes every year.',
    purpose: 'When the institution starts taking Clearing calls.',
    effect: 'Clearing calls are refused before this time.',
    consequence: 'Takes effect at once.',
    owner: OWNERS.admissions, setupDecision: false, checklistItem: 'A-55', reference: 'BP-01 Clearing; BL-046',
  },
  {
    key: 'clearing.closesAt', section: 'admissions', label: 'Clearing closes',
    type: { kind: 'date-time' }, default: null,
    defaultRationale: 'The Clearing window changes every year.',
    purpose: 'When the institution stops taking Clearing calls.',
    effect: 'Clearing calls are refused after this time.',
    consequence: 'Takes effect at once; offers already made stay.',
    owner: OWNERS.admissions, setupDecision: false, checklistItem: 'A-55', reference: 'BP-01 Clearing; BL-046',
  },
  {
    key: 'clearing.programmeIds', section: 'admissions', label: 'Programmes in Clearing',
    type: { kind: 'id-list' }, default: [],
    defaultRationale: 'No programme is in Clearing until the institution chooses.',
    purpose: 'Which programmes take Clearing applicants.',
    effect: 'Clearing calls are accepted only for these programmes.',
    consequence: 'Takes effect at once; offers already made stay.',
    owner: OWNERS.admissions, setupDecision: false, checklistItem: 'A-55', reference: 'BP-01 Clearing',
  },
  {
    key: 'clearing.verbalOfferHours', section: 'admissions', label: 'How long a verbal Clearing offer stays open',
    type: { kind: 'integer', min: 1, max: 336, unit: 'hours' }, default: 48,
    defaultRationale: 'Forty-eight hours gives an applicant time to add the choice in UCAS.',
    purpose: 'How long an applicant has to act on a verbal Clearing offer.',
    effect: 'A verbal offer lapses after this many hours.',
    consequence: 'Applies to offers made after the change.',
    owner: OWNERS.admissions, setupDecision: false, checklistItem: 'A-55', reference: 'BP-01 Clearing',
  },
  {
    key: 'ucas.outbound.transport', section: 'admissions', label: 'How decisions reach UCAS',
    type: { kind: 'choice', options: [
      { code: 'manual-file', label: 'Staff upload a file to UCAS' }, { code: 'simulator', label: 'UCAS simulator (testing only)' },
    ] },
    default: 'manual-file',
    defaultRationale: 'No direct UCAS connection is built yet; staff upload the file.',
    purpose: 'How the institution’s admissions decisions are sent to UCAS.',
    effect: 'Decides whether decisions are queued for a file staff upload, or sent to the test simulator.',
    consequence: 'Applies to decisions queued after the change.',
    owner: OWNERS.admissions, setupDecision: true, checklistItem: null, reference: 'UCAS decision outbox',
  },
  {
    key: 'ucas.reconciliation.workingDays', section: 'admissions', label: 'Time to reconcile with UCAS',
    type: { kind: 'integer', min: 1, max: 30, unit: 'working days' }, default: 2,
    defaultRationale: 'Two working days keeps the institution’s record and UCAS in step.',
    purpose: 'How long staff have to check a sent decision against UCAS.',
    effect: 'A decision not reconciled in this time is flagged as overdue.',
    consequence: 'Applies to decisions sent after the change.',
    owner: OWNERS.admissions, setupDecision: false, checklistItem: 'A-65', reference: 'BL-178',
  },

  // ── Immigration ───────────────────────────────────────────────────────────
  {
    key: 'ukvi.holdsSponsorLicence', section: 'immigration', label: 'Holds a Student sponsor licence',
    type: YES_NO, default: true,
    defaultRationale: 'Most UK institutions sponsor international students; saying no must be deliberate.',
    purpose: 'Whether the institution is a licensed Student sponsor.',
    effect: 'With no, right-to-study checks may be switched off entirely.',
    consequence: 'Does not change records already held.',
    owner: OWNERS.authorising, setupDecision: true, checklistItem: 'A-17', reference: 'F-5; BL-182 (moves to the institution profile, BL-642)',
  },
  {
    key: 'rightToStudy.scope', section: 'immigration', label: 'Who needs a right-to-study check',
    type: { kind: 'choice', options: [
      { code: 'all', label: 'Every entrant' }, { code: 'sponsored', label: 'Sponsored students only' },
      { code: 'none', label: 'Nobody (only without a sponsor licence)' },
    ] },
    default: 'all',
    defaultRationale: 'A sponsor must check every entrant’s right to study (UKVI sponsor guidance).',
    purpose: 'Which students must have their right to study checked before they register.',
    effect: 'Students in scope cannot complete registration without a check.',
    consequence: 'Applies to registrations from the change. Nobody is refused while the institution holds a sponsor licence.',
    owner: OWNERS.authorising, setupDecision: true, checklistItem: 'A-17', reference: 'F-5; BL-182',
  },
  {
    key: 'rightToStudy.expiryWarningDays', section: 'immigration', label: 'Warning before permission to stay expires',
    type: DAYS(0, 365), default: 60,
    defaultRationale: 'Sixty days gives time to apply for an extension.',
    purpose: 'How far ahead staff are warned that a student’s permission to stay is ending.',
    effect: 'Raises a warning this many days before the expiry date.',
    consequence: 'Applies to warnings from the change.',
    owner: OWNERS.authorising, setupDecision: false, checklistItem: null, reference: 'BL-182',
  },
  {
    key: 'cas.approverMustDiffer', section: 'immigration', label: 'A second person assigns each CAS',
    type: YES_NO, default: true,
    defaultRationale: 'SME-26: one person preparing and assigning a CAS is the weakest point in a UKVI audit.',
    purpose: 'Whether the person who assigns a CAS must be different from the person who prepared it.',
    effect: 'With yes, the preparer cannot assign their own CAS.',
    consequence: 'Applies to CAS assigned after the change. Switching it off needs the Authorising Officer’s recorded reason (BL-454).',
    owner: OWNERS.authorising, setupDecision: false, checklistItem: 'A-78', reference: 'SME-26; BL-454; ADR-043',
  },

  // ── Privacy ───────────────────────────────────────────────────────────────
  {
    key: 'privacy.aggregate.minimumCellSize', section: 'privacy', label: 'Smallest group shown in reports',
    type: { kind: 'integer', min: 1, max: 100, unit: 'people' }, default: 5,
    defaultRationale: 'Five is the common UK threshold for suppressing small numbers (HESA rounding and suppression practice).',
    purpose: 'The smallest number of people a report may show, so individuals cannot be identified.',
    effect: 'Counts and rates for smaller groups are hidden in reports and dashboards.',
    consequence: 'Applies to reports produced after the change.',
    owner: OWNERS.dpo, setupDecision: false, checklistItem: 'A-92', reference: 'ADR-040 2.3; BL-601',
  },
  {
    key: 'privacy.restriction.notifyRecipientsOnLift', section: 'privacy', label: 'Tell recipients when a restriction is lifted',
    type: YES_NO, default: true,
    defaultRationale: 'UK GDPR Article 19 requires recipients to be told unless that is impossible or disproportionate.',
    purpose: 'Whether systems that received a student’s data are told when a processing restriction ends.',
    effect: 'With yes, each recipient gets a notice when the restriction is lifted.',
    consequence: 'Applies to restrictions lifted after the change.',
    owner: OWNERS.dpo, setupDecision: false, checklistItem: null, reference: 'ADR-040; BL-285',
  },

  // ── Documents ─────────────────────────────────────────────────────────────
  {
    key: 'documents.publicVerification.enabled', section: 'documents', label: 'Public checking of documents',
    type: YES_NO, default: true,
    defaultRationale: 'Employers and other institutions need to confirm an award is genuine.',
    purpose: 'Whether anyone with a document’s code can check it is genuine.',
    effect: 'With no, the public verification page refuses every check.',
    consequence: 'Takes effect at once for every document.',
    owner: OWNERS.registrar, setupDecision: false, checklistItem: null, reference: 'Award documents (ADR-022)',
  },
  {
    key: 'documents.publicVerification.discloseFacts', section: 'documents', label: 'Show award details when a document is checked',
    type: YES_NO, default: true,
    defaultRationale: 'Showing the award and date lets the checker see it matches the paper they hold.',
    purpose: 'Whether a successful check shows the award details or only says the document is genuine.',
    effect: 'With no, the check confirms authenticity without showing the student’s award.',
    consequence: 'Takes effect at once for every document.',
    owner: OWNERS.dpo, setupDecision: false, checklistItem: null, reference: 'Award documents (ADR-022)',
  },

  // ── Timetabling ───────────────────────────────────────────────────────────
  {
    key: 'timetabling.staleAfterHours', section: 'timetabling', label: 'When a timetable is out of date',
    type: { kind: 'integer', min: 1, max: 8760, unit: 'hours' }, default: 168,
    defaultRationale: 'A week without an update from the timetabling system usually means a broken feed.',
    purpose: 'How long since the last update before a timetable is treated as out of date.',
    effect: 'Clash checks warn that the timetable may be out of date after this time.',
    consequence: 'Takes effect at once.',
    owner: OWNERS.timetabling, setupDecision: false, checklistItem: null, reference: 'Timetable clash checks',
  },
];

const BY_KEY = new Map(SETTINGS_CATALOGUE.map((s) => [s.key, s]));

/** The catalogue entry for a key, or undefined. */
export function settingDefinition(key: string): SettingDefinition | undefined {
  return BY_KEY.get(key);
}

export interface SettingProblem {
  field:   string;
  message: string;
}

const isPlainObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isTimeZone(v: string): boolean {
  try { new Intl.DateTimeFormat('en-GB', { timeZone: v }); return true; } catch { return false; }
}

/** Why a value does not fit a setting's type, or null when it does. */
export function settingValueProblem(def: SettingDefinition, value: unknown): string | null {
  const t = def.type;
  switch (t.kind) {
    case 'boolean':
      return typeof value === 'boolean' ? null : 'Must be true or false';
    case 'integer':
      return typeof value === 'number' && Number.isInteger(value) && value >= t.min && value <= t.max
        ? null : `Must be a whole number from ${t.min} to ${t.max} (${t.unit})`;
    case 'text':
      if (typeof value !== 'string' || value.trim() === '') return 'Must be text';
      if (value.length > t.maxLength) return `Must be at most ${t.maxLength} characters`;
      if (t.pattern && !new RegExp(t.pattern).test(value)) return `Must be ${t.patternHint ?? 'in the expected format'}`;
      return null;
    case 'choice':
      return typeof value === 'string' && t.options.some((o) => o.code === value)
        ? null : `Must be one of: ${t.options.map((o) => o.code).join(', ')}`;
    case 'choice-list':
      if (!Array.isArray(value) || value.length < t.minItems) return t.minItems > 0 ? `Must be a list of at least ${t.minItems}` : 'Must be a list';
      if (new Set(value).size !== value.length) return 'Must not repeat an item';
      return value.every((v) => typeof v === 'string' && t.options.some((o) => o.code === v))
        ? null : `Each item must be one of: ${t.options.map((o) => o.code).join(', ')}`;
    case 'date-time':
      return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(value) && !Number.isNaN(Date.parse(value))
        ? null : 'Must be a date and time (ISO 8601)';
    case 'id-list':
      return Array.isArray(value) && value.every((v) => typeof v === 'string' && UUID.test(v)) ? null : 'Must be a list of record ids';
    case 'time-zone':
      return typeof value === 'string' && isTimeZone(value) ? null : 'Must be a time zone such as Europe/London';
  }
}

/** True when `path` is a section or group that has catalogued settings beneath it. */
function isBranch(path: string): boolean {
  const prefix = `${path}.`;
  return SETTINGS_CATALOGUE.some((s) => s.key.startsWith(prefix));
}

/**
 * Checks a configuration patch against the catalogue: every key must be a
 * catalogued setting (or a group of them), and every value must fit its type.
 * `null` unsets a setting or a whole group. Returns every problem found.
 */
export function validateConfigurationPatch(patch: Record<string, unknown>): SettingProblem[] {
  const problems: SettingProblem[] = [];
  const walk = (obj: Record<string, unknown>, prefix: string) => {
    for (const [k, v] of Object.entries(obj)) {
      const path = prefix ? `${prefix}.${k}` : k;
      const def = BY_KEY.get(path);
      if (def) {
        if (v === null) continue;
        const problem = settingValueProblem(def, v);
        if (problem) problems.push({ field: path, message: problem });
      } else if (isBranch(path)) {
        if (v === null) continue;
        if (!isPlainObject(v)) { problems.push({ field: path, message: 'Must be a group of settings' }); continue; }
        walk(v, path);
      } else {
        problems.push({ field: path, message: 'Not a setting this system has' });
      }
    }
  };
  walk(patch, '');
  return problems;
}

/** The value stored at a dot path, or undefined. */
export function storedSettingValue(configuration: Record<string, unknown>, key: string): unknown {
  let node: unknown = configuration;
  for (const part of key.split('.')) {
    if (!isPlainObject(node)) return undefined;
    node = node[part];
  }
  return node;
}

/**
 * Deep-merges a validated patch into a configuration: settings in the patch
 * replace stored ones, `null` removes a setting or group, and groups left
 * empty are removed. Settings not in the patch are kept.
 */
export function mergeConfigurationPatch(configuration: Record<string, unknown>, patch: Record<string, unknown>): Record<string, unknown> {
  const merge = (base: Record<string, unknown>, change: Record<string, unknown>): Record<string, unknown> => {
    const out: Record<string, unknown> = { ...base };
    for (const [k, v] of Object.entries(change)) {
      if (v === null) { delete out[k]; continue; }
      if (isPlainObject(v)) {
        const merged = merge(isPlainObject(out[k]) ? out[k] : {}, v);
        if (Object.keys(merged).length === 0) delete out[k]; else out[k] = merged;
      } else {
        out[k] = v;
      }
    }
    return out;
  };
  return merge(configuration, patch);
}

/** Every catalogued key whose stored value differs between two configurations, with both values. */
export function changedSettings(before: Record<string, unknown>, after: Record<string, unknown>): Array<{ key: string; before: unknown; after: unknown }> {
  const out: Array<{ key: string; before: unknown; after: unknown }> = [];
  for (const s of SETTINGS_CATALOGUE) {
    const b = storedSettingValue(before, s.key);
    const a = storedSettingValue(after, s.key);
    if (JSON.stringify(b) !== JSON.stringify(a)) out.push({ key: s.key, before: b ?? null, after: a ?? null });
  }
  return out;
}

/** Stored keys (leaf paths) that the catalogue does not know, for example from before it existed. */
export function unrecognisedSettings(configuration: Record<string, unknown>): string[] {
  const out: string[] = [];
  const walk = (obj: Record<string, unknown>, prefix: string) => {
    for (const [k, v] of Object.entries(obj)) {
      const path = prefix ? `${prefix}.${k}` : k;
      if (BY_KEY.has(path)) continue;
      if (isPlainObject(v) && isBranch(path)) walk(v, path); else out.push(path);
    }
  };
  walk(configuration, '');
  return out;
}
