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
  { code: 'decision-notices', title: 'Decision notices and review routes', description: 'What students are told when a status change, a withdrawal for non-registration or an exceptional circumstances claim is decided, and how to ask for it to be reviewed.' },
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
  planning:       'Head of Planning',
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
    effect: 'Recorded for reference only at present. Award documents and the public checking page use the display name given when the institution was set up on this system, not this value; nothing else reads it yet.',
    consequence: 'Changing it changes nothing else at present. Documents already issued keep the name printed on them.',
    owner: OWNERS.registrar, setupDecision: true, checklistItem: null, reference: 'No decision record (institution identity)',
  },
  {
    key: 'defaultLocale', section: 'institution', label: 'Default language',
    type: { kind: 'text', maxLength: 10, pattern: '^[a-z]{2,3}(-[A-Z]{2})?$', patternHint: 'A language tag such as en-GB or cy-GB' },
    default: 'en-GB',
    defaultRationale: 'UK English, the language the product is written in.',
    purpose: 'The language people see when they have not chosen one.',
    effect: 'Not used at present. The language of messages to students and staff is set on the Globalisation page (Default locale).',
    consequence: 'Changing it here changes nothing at present. Change the language on the Globalisation page.',
    owner: OWNERS.registrar, setupDecision: true, checklistItem: null, reference: 'No decision record (globalisation settings)',
  },
  {
    key: 'defaultTimezone', section: 'institution', label: 'Time zone',
    type: { kind: 'time-zone' }, default: 'Europe/London',
    defaultRationale: 'All UK institutions keep UK time.',
    purpose: 'Which clock the institution’s days start and end by.',
    effect: 'Sets where a day begins and ends for the dates of enrolment and status changes, and for date checks (for example, a date of birth cannot be later than today). This setting does this, not the time zone on the Globalisation page. Deadline counting does not use it yet.',
    consequence: 'Changes already recorded keep the moment they took effect; a change moves where future days begin and end.',
    owner: OWNERS.registrar, setupDecision: true, checklistItem: null, reference: 'ADR-037 item 4; principle §19',
  },
  {
    key: 'defaultCurrencyCode', section: 'institution', label: 'Currency',
    type: { kind: 'text', maxLength: 3, pattern: '^[A-Z]{3}$', patternHint: 'A three-letter ISO 4217 code such as GBP' },
    default: 'GBP',
    defaultRationale: 'UK fees are charged in pounds sterling.',
    purpose: 'The currency fees and amounts are shown in.',
    effect: 'Not used at present. The currency shown with amounts is set on the Globalisation page (Default currency code).',
    consequence: 'Changing it here changes nothing at present. Amounts already recorded keep their own currency.',
    owner: OWNERS.finance, setupDecision: true, checklistItem: null, reference: 'No decision record (globalisation settings)',
  },
  {
    key: 'academicYearStartMonth', section: 'institution', label: 'Month the academic year starts',
    type: { kind: 'integer', min: 1, max: 12, unit: '(1 is January)' }, default: 9,
    defaultRationale: 'Most UK academic years start in September.',
    purpose: 'When the institution’s academic year begins.',
    effect: 'Recorded for reference only at present: nothing in the system reads it yet. Academic periods and intakes are set up with their own dates.',
    consequence: 'Changing it changes nothing else at present.',
    owner: OWNERS.registrar, setupDecision: true, checklistItem: null, reference: 'No decision record (institution identity)',
  },
  {
    key: 'ukprn', section: 'institution', label: 'UK Provider Reference Number (UKPRN)',
    type: { kind: 'text', maxLength: 8, pattern: '^1[0-9]{7}$', patternHint: 'Eight digits starting with 1' }, default: null,
    defaultRationale: 'Each provider has its own UKPRN from the UK Register of Learning Providers.',
    purpose: 'The number regulators, funders and HESA know the institution by.',
    effect: 'Forms each new student\'s HESA student identifier (SID): year of entry, UKPRN, a 6-digit reference and a check digit. Until it is set, no SID can be allocated and HESA returns warn for every student without one.',
    consequence: 'Changing it changes the SIDs allocated from then on; SIDs already allocated keep the UKPRN they were made with, as HESA requires.',
    owner: OWNERS.planning, setupDecision: true, checklistItem: null, reference: 'ADR-044 Decision 6 (BL-736)',
  },
  {
    key: 'hesaSubscriberId', section: 'institution', label: 'HESA provider identifier',
    type: { kind: 'text', maxLength: 10 }, default: null,
    defaultRationale: 'Each provider has its own HESA identifier.',
    purpose: 'The identifier the institution submits to HESA under.',
    effect: 'Recorded for reference only at present: the system does not yet put it on HESA returns.',
    consequence: 'Changing it changes nothing else at present. Returns already made are not affected.',
    owner: OWNERS.planning, setupDecision: true, checklistItem: null, reference: 'Regulatory returns (ADR-018)',
  },
  {
    key: 'ucasProviderCode', section: 'institution', label: 'UCAS institution code',
    type: { kind: 'text', maxLength: 5 }, default: null,
    defaultRationale: 'Each provider has its own UCAS code.',
    purpose: 'The code UCAS knows the institution by.',
    effect: 'Recorded for reference only at present: the system does not yet put it on the decision file sent to UCAS.',
    consequence: 'Changing it changes nothing else at present. Files already sent are not affected.',
    owner: OWNERS.admissions, setupDecision: true, checklistItem: null, reference: 'UCAS exchange (BP-01)',
  },

  // ── Calendar ──────────────────────────────────────────────────────────────
  {
    key: 'calendar.division', section: 'calendar', label: 'Bank holiday division',
    type: { kind: 'choice', options: [
      { code: 'england-and-wales', label: 'England and Wales' }, { code: 'scotland', label: 'Scotland' }, { code: 'northern-ireland', label: 'Northern Ireland' },
    ] },
    default: 'england-and-wales',
    defaultRationale: 'The product is offered first to institutions in England. Once the institution profile is built, the division will follow the institution’s nation.',
    purpose: 'Which nation’s bank holidays the institution observes.',
    effect: 'Decides which bank holidays are skipped when deadlines are counted in working days. Deadlines the institution sets itself also skip its own closure days.',
    consequence: 'Deadlines already stored keep their dates. Deadlines worked out when a page is shown, such as when a UKVI report is due or when a UCAS decision is overdue, use the new holidays straight away.',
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
    effect: 'If set to ‘Fetched from GOV.UK’, staff can import the list without uploading a file. The site’s outbound access must allow GOV.UK.',
    consequence: 'Only changes how the next import gets the list; holidays already imported stay.',
    owner: OWNERS.it, setupDecision: false, checklistItem: null, reference: 'BL-178',
  },

  // ── Registration ──────────────────────────────────────────────────────────
  {
    key: 'registrationTermsVersion', section: 'registration', label: 'Registration terms version',
    type: { kind: 'text', maxLength: 50 }, default: null,
    defaultRationale: 'Only the institution can say which terms and conditions are in force.',
    purpose: 'Which version of the terms and conditions students accept when they register.',
    effect: 'Students see this version name when they confirm their registration, and it is stored with their confirmation. A registration period cannot open until it is set. The system does not hold or show the terms themselves: publish them where students can read them before they confirm.',
    consequence: 'Students who confirm after the change accept the new version, including in a period that is already open; confirmations already made keep the version accepted. Students must be able to read changed terms before they accept them.',
    owner: OWNERS.registrar, setupDecision: true, checklistItem: 'A-54', reference: 'Phase 2 D-8 and D-10; CMA182',
  },
  {
    key: 'registration.identityVerification.scope', section: 'registration', label: 'Who must have their identity verified before first registering',
    type: { kind: 'choice', options: [
      { code: 'all-new-entrants', label: 'Every new entrant' },
      { code: 'sponsored-only', label: 'Sponsored students only (give the reason below)' },
      { code: 'none', label: 'Nobody (test and demonstration sites only)' },
    ] },
    default: 'all-new-entrants',
    defaultRationale: 'Sector practice is to see photo identity at registration for every student: student-finance and impersonation fraud make it a provider control, not only a visa one.',
    purpose: 'Which new students must have their identity verified before they complete initial registration.',
    effect: 'A student in scope cannot complete initial registration until they have a verified identity check that is not fraud-flagged, or a right-to-study check found eligible from their passport (method ‘Passport from the identity check’). Annual re-registration is not affected. An institution that checks identity in another system records the outcome through the identity-verification inbound flow (F-OIV-SIS-01).',
    consequence: 'Applies to registrations from the change. ‘Sponsored students only’ needs a recorded reason. ‘Nobody’ is refused except on a demonstration site, and is read as ‘Every new entrant’ anywhere else.',
    owner: OWNERS.registrar, setupDecision: true, checklistItem: 'A-37', reference: 'SME-27; BL-206',
  },
  {
    key: 'registration.identityVerification.sponsoredOnlyReason', section: 'registration', label: 'Why only sponsored students have their identity verified',
    type: { kind: 'text', maxLength: 500 }, default: null,
    defaultRationale: 'There is no default: limiting the check is the institution’s decision and it must say why.',
    purpose: 'The institution’s recorded reason for verifying the identity of sponsored students only.',
    effect: 'Required while identity verification is limited to sponsored students; the setting cannot be saved without it, and a stored limit with no reason is read as every new entrant. It is kept in the settings audit.',
    consequence: 'Changing it changes no registration.',
    owner: OWNERS.registrar, setupDecision: false, checklistItem: 'A-37', reference: 'SME-27; BL-206',
  },
  {
    key: 'registration.periods.closeAutomatically', section: 'registration', label: 'Close registration periods automatically when they end',
    type: YES_NO, default: false,
    defaultRationale: 'Closing a period lapses everyone who has not registered and opens a non-registration case for each, so by default the registry closes it by hand, after chasing late students; an overdue period is shown in the registry’s deadlines queue with the date UKVI must be told.',
    purpose: 'Whether the system closes a registration period itself once its closing date has passed.',
    effect: 'When yes, a period still open after its closing date is closed within minutes, exactly as if the registry had closed it: pending registrations lapse and non-registration cases open. When no, the period stays open and is shown as overdue in the registry’s deadlines queue and on the registration periods page, with the date by which UKVI must be told about sponsored students who did not enrol.',
    consequence: 'Applies from the next check after the change, including to periods whose closing date has already passed.',
    owner: OWNERS.registrar, setupDecision: false, checklistItem: null, reference: 'BP-02-010 delegate review N2',
  },
  {
    key: 'registration.financialHoldBlocks', section: 'registration', label: 'Does an unpaid tuition fee block registration?',
    type: { kind: 'choice', options: [
      { code: 'none', label: 'No: registration goes ahead' }, { code: 'tuition-hold', label: 'Yes: an unpaid tuition hold from an earlier year blocks re-registration' },
    ] },
    default: 'none',
    defaultRationale: 'Blocking a student’s studies for debt breaks consumer law unless the terms students accepted allow it and it is proportionate, so an institution must choose it deliberately. Debts other than tuition fees must never block.',
    purpose: 'Whether a financial hold for unpaid tuition stops a student registering.',
    effect: 'If set to yes, a continuing student cannot complete annual re-registration while finance has a tuition hold on an earlier year’s fees. Initial registration is never blocked, and holds for other kinds of debt never block.',
    consequence: 'Applies to re-registrations confirmed after the change; registrations already confirmed are not undone.',
    owner: 'Director of Finance, with the Academic Registrar', setupDecision: true, checklistItem: 'A-53', reference: 'Phase 2 D-8; Phase 3 D-18',
  },
  {
    key: 'slc.confirmOnReRegistration', section: 'registration', label: 'Confirm attendance to SLC when a continuing student re-registers',
    type: YES_NO, default: true,
    defaultRationale: 'SLC pays tuition fee and maintenance loans for each year only once the provider confirms the student is attending, so every SLC-funded continuing student needs one confirmation a year.',
    purpose: 'Whether a continuing student funded by the Student Loans Company is confirmed to SLC when they confirm their annual re-registration.',
    effect: 'When yes, confirming a continuing SLC-funded student’s annual registration queues one attendance confirmation for that year, which goes in the next SLC batch a person approves, and not before the year begins (1 August). Re-confirming, or a student not funded by SLC, queues nothing. When no, nothing is queued at re-registration and the institution confirms attendance another way, which it must record below.',
    consequence: 'Applies to re-registrations confirmed after the change; confirmations already queued stay queued. No is honoured only with the alternative recorded.',
    owner: OWNERS.finance, setupDecision: true, checklistItem: 'A-90', reference: 'BP-02-010 OQ-4; BL-576',
  },
  {
    key: 'slc.reRegistrationAlternative', section: 'registration', label: 'How attendance is confirmed to SLC instead',
    type: { kind: 'text', maxLength: 500 }, default: null,
    defaultRationale: 'There is no default: not confirming at re-registration is the institution’s decision and it must say how SLC is told instead.',
    purpose: 'The institution’s recorded way of confirming continuing students’ attendance to SLC, when it is not done at re-registration.',
    effect: 'Required while attendance is not confirmed at re-registration; the setting cannot be saved without it, and a stored no with no alternative is read as yes. It is kept in the settings audit.',
    consequence: 'Changing it changes no confirmation.',
    owner: OWNERS.finance, setupDecision: false, checklistItem: 'A-90', reference: 'BP-02-010 OQ-4; BL-576',
  },
  {
    key: 'financialRegistration.slcCountsAsArranged', section: 'registration', label: 'Student finance counts as payment arranged',
    type: YES_NO, default: true,
    defaultRationale: 'A tuition fee loan confirmed by the Student Loans Company is the usual way home undergraduates pay their fees.',
    purpose: 'Whether a Student Loans Company tuition loan counts as having arranged to pay.',
    effect: 'If set to yes, when the Student Loans Company confirms a tuition fee loan for the year, the year’s fees are recorded as arranged without a finance officer deciding; a finance administrator decides if the student has a restriction on processing. If set to no, finance staff record it.',
    consequence: 'Applies to loan confirmations received after the change; fees already recorded as arranged stay.',
    owner: OWNERS.finance, setupDecision: false, checklistItem: null, reference: 'Phase 3 D-18',
  },
  {
    key: 'nonRegistrationMinContactAttempts', section: 'registration', label: 'Contact attempts before non-registration',
    type: { kind: 'integer', min: 1, max: 10, unit: 'attempts' }, default: 2,
    defaultRationale: 'Two recorded attempts is common practice before a student who has not registered is put forward for withdrawal.',
    purpose: 'How many times staff must try to contact a student before treating them as not registered.',
    effect: 'Staff cannot record a non-registration decision until this many contact attempts are recorded, unless the student has said in writing that they are not continuing. The decision then opens a withdrawal case for someone else to decide.',
    consequence: 'Takes effect at once for every case not yet decided; cases already decided stay.',
    owner: OWNERS.registrar, setupDecision: false, checklistItem: null, reference: 'Phase 2 D-9; SME-32',
  },
  {
    key: 'nonRegistrationNoticeDays', section: 'registration', label: 'Time to respond before non-registration',
    type: DAYS(1, 90), default: 14,
    defaultRationale: 'Fourteen days gives a student time to respond. For a sponsored student the UKVI report is still due 10 working days after the registration period ends, whatever this setting says.',
    purpose: 'How many days a student is given to respond, counted from the first contact attempt, before staff may decide they have not registered.',
    effect: 'Staff cannot record a non-registration decision until this many days after the first contact attempt, unless the student has said in writing that they are not continuing.',
    consequence: 'Takes effect at once for every case not yet decided, counted from its first contact attempt; cases already decided stay.',
    owner: OWNERS.registrar, setupDecision: false, checklistItem: null, reference: 'Phase 2 D-9; SME-32',
  },

  // ── Decision notices and review routes ───────────────────────────────────
  {
    key: 'decisionNotices.statusReview.procedureName', section: 'decision-notices', label: 'Name of the procedure for challenging a status or registration decision',
    type: { kind: 'text', maxLength: 150 }, default: null,
    defaultRationale: 'Only the institution knows its procedure. Until it is set, notices name it in general words.',
    purpose: 'Which procedure a student uses to challenge a decision to interrupt, return, transfer, change mode, withdraw (including after non-registration) or suspend.',
    effect: 'Named in every notice of a status or registration decision. While it is not set, notices say: the appeals procedure or complaints procedure in your student handbook or on our website. Decisions are never held because it is not set.',
    consequence: 'Applies to notices sent afterwards; notices already sent keep what they said.',
    owner: OWNERS.registrar, setupDecision: true, checklistItem: 'A-104', reference: 'SME-72; BL-699',
  },
  {
    key: 'decisionNotices.statusReview.procedureUrl', section: 'decision-notices', label: 'Web address of the procedure for challenging a status or registration decision',
    type: { kind: 'text', maxLength: 500, pattern: '^https://', patternHint: 'A web address starting https://' }, default: null,
    defaultRationale: 'Only the institution knows where its procedure is published.',
    purpose: 'Where a student reads the procedure for challenging a decision to interrupt, return, transfer, change mode, withdraw (including after non-registration) or suspend.',
    effect: 'Linked from every notice of a status or registration decision. While it is not set, the notice gives no link.',
    consequence: 'Applies to notices sent afterwards.',
    owner: OWNERS.registrar, setupDecision: true, checklistItem: 'A-104', reference: 'SME-72; BL-699',
  },
  {
    key: 'decisionNotices.statusReview.timeLimit', section: 'decision-notices', label: 'Time limit for challenging a status or registration decision',
    type: DAYS(5, 90), default: null,
    defaultRationale: 'Only the institution knows its procedure’s time limit; a wrong date would mislead the student.',
    purpose: 'How long a student has to ask for a review of a decision to interrupt, return, transfer, change mode, withdraw (including after non-registration) or suspend.',
    effect: 'When set, every notice of a status or registration decision says the date to ask by: the day it is sent plus this many days. While it is not set, the notice gives no date and says to ask as soon as possible.',
    consequence: 'Applies to notices sent afterwards; dates already given stand.',
    owner: OWNERS.registrar, setupDecision: true, checklistItem: 'A-104', reference: 'SME-72; BL-699',
  },
  {
    key: 'decisionNotices.statusReview.timeLimitDayType', section: 'decision-notices', label: 'How the time limit for challenging a status or registration decision is counted',
    type: { kind: 'choice', options: [{ code: 'working-days', label: 'Working days' }, { code: 'calendar-days', label: 'Calendar days' }] }, default: 'working-days',
    defaultRationale: 'Most procedures count working days.',
    purpose: 'Whether the time limit counts working days or calendar days.',
    effect: 'Working days skip weekends, bank holidays and the institution’s closure days when the date to ask by is worked out.',
    consequence: 'Applies to notices sent afterwards.',
    owner: OWNERS.registrar, setupDecision: true, checklistItem: 'A-104', reference: 'SME-72; BL-699',
  },
  {
    key: 'decisionNotices.ecReview.procedureName', section: 'decision-notices', label: 'Name of the procedure for challenging an exceptional circumstances decision',
    type: { kind: 'text', maxLength: 150 }, default: null,
    defaultRationale: 'Only the institution knows its procedure. Until it is set, notices name it in general words.',
    purpose: 'Which procedure a student uses to challenge the outcome of an exceptional circumstances claim.',
    effect: 'Named in every notice of an exceptional circumstances decision. While it is not set, notices say: the procedure for asking for a review of an exceptional circumstances decision, in your student handbook or on our website. Decisions are never held because it is not set.',
    consequence: 'Applies to notices sent afterwards; notices already sent keep what they said.',
    owner: OWNERS.registrar, setupDecision: true, checklistItem: 'A-24', reference: 'SME-72; BL-699',
  },
  {
    key: 'decisionNotices.ecReview.procedureUrl', section: 'decision-notices', label: 'Web address of the procedure for challenging an exceptional circumstances decision',
    type: { kind: 'text', maxLength: 500, pattern: '^https://', patternHint: 'A web address starting https://' }, default: null,
    defaultRationale: 'Only the institution knows where its procedure is published.',
    purpose: 'Where a student reads the procedure for challenging the outcome of an exceptional circumstances claim.',
    effect: 'Linked from every notice of an exceptional circumstances decision. While it is not set, the notice gives no link.',
    consequence: 'Applies to notices sent afterwards.',
    owner: OWNERS.registrar, setupDecision: true, checklistItem: 'A-24', reference: 'SME-72; BL-699',
  },
  {
    key: 'decisionNotices.ecReview.timeLimit', section: 'decision-notices', label: 'Time limit for challenging an exceptional circumstances decision',
    type: DAYS(5, 90), default: null,
    defaultRationale: 'Only the institution knows its procedure’s time limit; a wrong date would mislead the student.',
    purpose: 'How long a student has to ask for a review of the outcome of an exceptional circumstances claim.',
    effect: 'When set, every notice of an exceptional circumstances decision says the date to ask by: the day it is sent plus this many days. While it is not set, the notice gives no date and says to ask as soon as possible.',
    consequence: 'Applies to notices sent afterwards; dates already given stand.',
    owner: OWNERS.registrar, setupDecision: true, checklistItem: 'A-24', reference: 'SME-72; BL-699',
  },
  {
    key: 'decisionNotices.ecReview.timeLimitDayType', section: 'decision-notices', label: 'How the time limit for challenging an exceptional circumstances decision is counted',
    type: { kind: 'choice', options: [{ code: 'working-days', label: 'Working days' }, { code: 'calendar-days', label: 'Calendar days' }] }, default: 'working-days',
    defaultRationale: 'Most procedures count working days.',
    purpose: 'Whether the time limit counts working days or calendar days.',
    effect: 'Working days skip weekends, bank holidays and the institution’s closure days when the date to ask by is worked out.',
    consequence: 'Applies to notices sent afterwards.',
    owner: OWNERS.registrar, setupDecision: true, checklistItem: 'A-24', reference: 'SME-72; BL-699',
  },
  {
    key: 'decisionNotices.supportContact', section: 'decision-notices', label: 'Where students get independent advice on a decision',
    type: { kind: 'text', maxLength: 300 }, default: null,
    defaultRationale: 'Only the institution knows its students’ union or advice service.',
    purpose: 'Where a student can get independent help with a decision, for example the students’ union advice service and how to reach it.',
    effect: 'Named in every decision notice, and in the email as who to contact if the student cannot sign in. While it is not set, notices say: your students’ union or student advice service can help you.',
    consequence: 'Applies to notices sent afterwards.',
    owner: OWNERS.registrar, setupDecision: true, checklistItem: 'A-105', reference: 'SME-72; BL-699',
  },
  // ── Status changes ────────────────────────────────────────────────────────
  {
    key: 'statusCase.retrospectiveLimitDays', section: 'status-changes', label: 'How far back a status change may be dated without a second check',
    type: DAYS(0, 3660), default: 30,
    defaultRationale: 'Thirty days covers normal late paperwork. Dating a change further back moves fee liability and student finance, and can create overpayments, so a second person checks it.',
    purpose: 'How far back a status change can take effect before it needs a reason and a second person to confirm it.',
    effect: 'A change dated further back than this needs a reason from the list, and is held until someone else in a confirming role confirms it. Both see the effect on student finance, fees and UKVI reporting first.',
    consequence: 'Applies to decisions made after the change. A change already held for confirmation is checked against the limit in force when it is confirmed; changes already made stay.',
    owner: OWNERS.registrar, setupDecision: false, checklistItem: 'A-81', reference: 'BL-216; SME-30',
  },
  {
    key: 'statusCase.retrospectiveConfirmerRoles', section: 'status-changes', label: 'Who confirms a late status change',
    type: { kind: 'choice-list', minItems: 1, options: RETROSPECTIVE_CONFIRMER_ROLES.map((code) => ({ code, label: ROLE_LABELS[code] })) },
    default: [...DEFAULT_RETROSPECTIVE_CONFIRMER_ROLES],
    defaultRationale: 'Registry administrators, because every institution has them. A small institution can add other roles; a large one can keep it to registry.',
    purpose: 'Which roles may confirm a status change dated beyond the limit.',
    effect: 'Only someone in one of these roles can confirm a change dated beyond the limit, and never the person who proposed it or opened the case.',
    consequence: 'Applies to confirmations from the change, including ones already waiting.',
    owner: OWNERS.registrar, setupDecision: false, checklistItem: 'A-81', reference: 'BL-216',
  },
  {
    key: 'statusCase.futureLimitDays', section: 'status-changes', label: 'How far ahead a status change may be dated',
    type: DAYS(0, 3660), default: 366,
    defaultRationale: 'A year ahead covers an interruption agreed for the next academic year.',
    purpose: 'How far in the future a withdrawal, interruption, transfer or other status change can be set to take effect.',
    effect: 'A change dated further ahead is refused when the case is decided. A change dated within the limit waits and takes effect on its date.',
    consequence: 'Applies to decisions made after the change; changes already approved for a future date are not affected.',
    owner: OWNERS.registrar, setupDecision: false, checklistItem: 'A-88', reference: 'ADR-037; BL-562',
  },

  {
    key: 'statusCase.studentRequestTypes', section: 'status-changes', label: 'Changes students may ask for themselves',
    type: { kind: 'choice-list', minItems: 0, options: [
      { code: 'interruption', label: 'Interruption of study' }, { code: 'return', label: 'Return from interruption' },
      { code: 'transfer', label: 'Transfer to another programme or mode of study' },
    ] },
    default: ['interruption', 'return', 'transfer'],
    defaultRationale: 'Students who can ask for a change themselves tell registry early, and the request is recorded. Withdrawal is not in the list because a student can always ask to withdraw.',
    purpose: 'Which changes to their studies a student may ask for in the portal, besides withdrawing.',
    effect: 'The portal offers a student only the changes chosen here, and a student’s request for any other is refused. A student can always ask to withdraw. Staff can still start any change for a student.',
    consequence: 'Takes effect at once for new requests. Requests already made carry on.',
    owner: OWNERS.registrar, setupDecision: false, checklistItem: null, reference: 'Phase 2 D-2; SME-67',
  },

  // ── Access ────────────────────────────────────────────────────────────────
  {
    key: 'access.graceDays.withdrawn', section: 'access', label: 'Account access after withdrawal',
    type: DAYS(0, 3660), default: 90,
    defaultRationale: 'A withdrawn student is the one most likely to appeal, and needs their documents and messages to do it.',
    purpose: 'How long a student who withdraws keeps limited access to their account.',
    effect: 'The account is limited, then ends this many days after registry approves the student’s leaver closure. While an appeal, complaint or ombudsman case is open the account stays limited and does not end.',
    consequence: 'Applies to leaver closures approved after the change, and to a leaver whose end date is worked out again because an appeal, complaint or ombudsman case opens or closes. End dates already sent to the account system are not moved, and accounts already ended are not reopened.',
    owner: OWNERS.registrar, setupDecision: false, checklistItem: 'A-61', reference: 'BL-186; SME-38',
  },
  {
    key: 'access.graceDays.graduated', section: 'access', label: 'Account access after graduation',
    type: DAYS(0, 3660), default: 90,
    defaultRationale: 'Ninety days to collect documents and to appeal.',
    purpose: 'How long a graduate keeps limited access to their account.',
    effect: 'The account is limited, then ends this many days after registry approves the graduate’s leaver closure. While an appeal, complaint or ombudsman case is open the account stays limited and does not end.',
    consequence: 'Applies to leaver closures approved after the change, and to a leaver whose end date is worked out again because an appeal, complaint or ombudsman case opens or closes. End dates already sent to the account system are not moved, and accounts already ended are not reopened.',
    owner: OWNERS.registrar, setupDecision: false, checklistItem: 'A-61', reference: 'BL-186; SME-38',
  },
  {
    key: 'access.afterCaseClosedDays', section: 'access', label: 'Account access after an appeal or complaint closes',
    type: DAYS(0, 3660), default: 30,
    defaultRationale: 'Thirty days to read the outcome and collect what the person needs. An ombudsman complaint can be made up to 12 months later; if one is recorded, the account is kept again while it is open.',
    purpose: 'How long a leaver keeps access after their appeal, complaint or ombudsman case closes.',
    effect: 'While an appeal, complaint or ombudsman case is open the account stays limited, not ended. Once the last one closes, the account ends this many days later, or at the end of the leaver period if that is later.',
    consequence: 'Applies when a leaver’s end date is next worked out, that is when one of their cases opens or closes. End dates already sent to the account system are not moved.',
    owner: OWNERS.registrar, setupDecision: false, checklistItem: 'A-61', reference: 'BL-464; SME-38',
  },
  {
    key: 'access.applicantAccountEndDays', section: 'access', label: 'Applicant account after the cycle',
    type: DAYS(0, 3660), default: 90,
    defaultRationale: 'Ninety days covers questions after a rejection or withdrawal, including during Clearing.',
    purpose: 'How long an applicant whose applications have ended keeps their account.',
    effect: 'The applicant role is removed this many days after the applicant’s last application is rejected or withdrawn. Declining an offer, or letting it lapse, does not end the application, so it does not start this period. At present the account changes only when the person’s record next changes; nothing ends it on the day.',
    consequence: 'Applies the next time each applicant’s account is worked out.',
    owner: OWNERS.admissions, setupDecision: false, checklistItem: null, reference: 'Phase 5 D-38 and D-39',
  },
  {
    key: 'access.preRegistration.moduleSelection', section: 'access', label: 'Can new students choose modules before they register?',
    type: { kind: 'choice', options: [
      { code: 'allowed', label: 'Yes, within the selection windows' }, { code: 'refused', label: 'No, only once they have registered' },
    ] },
    default: 'allowed',
    defaultRationale: 'Many institutions open module choice to new students over the summer, so timetables and module numbers are known when they arrive. Selection windows still decide when choice is open.',
    purpose: 'Whether a student who has accepted a place but not yet registered may choose modules in the portal.',
    effect: 'When set to No, a student whose enrolments are all waiting for registration is refused module choice until they register. Everything else a new student may use before registering is fixed: registration, their details, disability support and adjustments, notifications, and telling us they are not coming.',
    consequence: 'Takes effect on the next request. Choices already made are kept.',
    owner: OWNERS.registrar, setupDecision: false, checklistItem: null, reference: 'Phase 3 D-19; SME-74; BL-208',
  },

  // ── Module selection ──────────────────────────────────────────────────────
  {
    key: 'moduleSelection.windowEnforcement', section: 'module-selection', label: 'Are module choices limited to selection windows?',
    type: { kind: 'choice', options: [
      { code: 'when-configured', label: 'Only where a window is set up' }, { code: 'required', label: 'Always: no window, no choices' },
    ] },
    default: 'when-configured',
    defaultRationale: 'Lets an institution start before it has set up windows for every programme. A stricter default has been decided and is not built yet: once a period has any window, a student no window covers will not be able to choose.',
    purpose: 'Whether students may choose modules for a period when no selection window has been set up that covers them.',
    effect: 'Where a window covers a student, they can choose only while it is open, whatever this setting says. This setting decides what happens when no window covers them: if set to ‘Only where a window is set up’, they may choose at any time; if set to ‘Always’, they cannot choose and are told no window is set up.',
    consequence: 'Takes effect at once for choices not yet made; choices already made stay.',
    owner: OWNERS.registrar, setupDecision: false, checklistItem: 'A-67', reference: 'Phase 4 D-29; SME-41',
  },
  {
    key: 'moduleSelection.allocation.priority', section: 'module-selection', label: 'Who gets limited places first',
    type: { kind: 'choice-list', minItems: 0, options: [{ code: 'stage-descending', label: 'Students at a higher level of study first' }] },
    default: ['stage-descending'],
    defaultRationale: 'Students at a higher level have fewer chances left to take a module.',
    purpose: 'The order in which students are given places on full modules, before a random draw.',
    effect: 'When places are allocated, students are put in order by these rules, then in a random order that is fixed for each window and can be checked. With no rule chosen, the whole order is random.',
    consequence: 'Applies to allocation runs from the change; earlier runs keep their results.',
    owner: OWNERS.registrar, setupDecision: false, checklistItem: 'A-67', reference: 'Phase 4 D-30',
  },

  // ── Curriculum ────────────────────────────────────────────────────────────
  ...CURRICULUM_OBJECT_TYPES.map(([type, label]): SettingDefinition => ({
    key: `curriculum.masteredBy.${type}`, section: 'curriculum', label: `Master system for ${label.toLowerCase()}`,
    type: { kind: 'choice', options: [{ code: 'srs', label: 'This system' }, { code: 'curriculum-system', label: 'The curriculum management system' }] },
    default: 'srs',
    defaultRationale: 'Without a curriculum system connected, records are kept here.',
    purpose: `Which system is the authoritative source for ${label.toLowerCase()}.`,
    effect: 'If set to ‘The curriculum management system’, staff cannot edit these records here; changes arrive in publications from that system. If set to ‘This system’, staff edit them here. For now, publications for these records are also applied, so make sure the curriculum system does not send them.',
    consequence: 'Takes effect at once for edits; records already held stay as they are.',
    owner: OWNERS.curriculum, setupDecision: true, checklistItem: 'A-64', reference: 'Phase 3 D-22 rule 5; SME-39',
  })),

  // ── Assessment ────────────────────────────────────────────────────────────
  {
    key: 'rules.builtInDefaults', section: 'assessment', label: 'Use the product’s built-in academic rules',
    type: { kind: 'choice', options: [
      { code: 'refuse', label: 'No: every programme needs its own rules' }, { code: 'allow', label: 'Yes: demonstration only' },
    ] },
    default: 'refuse',
    defaultRationale: 'Results must come from the institution’s own regulations, never from a product guess. On a demonstration site, leaving it unset allows the built-in rules.',
    purpose: 'Whether a calculation may fall back to the product’s example pass marks and classification rules.',
    effect: 'If set to ‘No’, a calculation for a programme with a missing rule stops and says which rule is missing. ‘Yes’ is accepted only on a demonstration site.',
    consequence: 'Applies to calculations from the change; results already calculated stay.',
    owner: OWNERS.registrar, setupDecision: true, checklistItem: 'A-2', reference: 'SME-9; BL-391',
  },
  {
    key: 'rules.changeApproval', section: 'assessment', label: 'Who must approve a change to an academic rule',
    type: { kind: 'choice', options: [
      { code: 'second-person', label: 'A rules approver other than its author' }, { code: 'none', label: 'Nobody: demonstration, development and test only' },
    ] },
    default: 'second-person',
    defaultRationale: 'One person must not be able to change a pass mark or a classification boundary for every student.',
    purpose: 'Whether a new or changed academic rule waits for a second person before calculations use it.',
    effect: 'A rule entered or changed is a proposal until a rules approver who did not write it approves it; calculations, packs and citations use only approved rules. ‘Nobody’ is honoured only on a demonstration site and in development and test.',
    consequence: 'Applies to changes proposed after the setting changes; proposals already waiting still need a decision.',
    owner: OWNERS.registrar, setupDecision: true, checklistItem: 'A-75', reference: 'SME-16; BL-467',
  },
  {
    key: 'progression.reassessment.modulePlanType', section: 'assessment', label: 'Kind of reassessment for a failed module',
    type: { kind: 'choice', options: [{ code: 'referral', label: 'Referral' }, { code: 'resit-without-attendance', label: 'Resit without attendance' }] },
    default: 'referral',
    defaultRationale: 'Most undergraduate regulations in England call a second attempt at a failed module, taken without attending the module again, a referral.',
    purpose: 'What your regulations call the reassessment a student is given for a failed module.',
    effect: 'When an exam board’s resit decisions are ratified, each failed module gets a reassessment of this kind. Both kinds are taken without attending the module again; the choice changes only the name staff and students see. A deferred module always gets a deferral, treated as a first attempt, and a repeat year always gets a repeat of the stage. The mark cap and the number of attempts come from each programme’s academic rules, not from this setting.',
    consequence: 'Applies to reassessments created at ratifications after the change. Reassessments already created keep their kind; staff change one by cancelling it and creating another.',
    owner: OWNERS.registrar, setupDecision: true, checklistItem: 'A-33', reference: 'Phase 5 D-12; SME-60',
  },
  {
    key: 'examBoard.pack.blockOnRuleDrift', section: 'assessment', label: 'Stop a board deciding if the rules changed after its pack was made',
    type: YES_NO, default: false,
    defaultRationale: 'It has been decided that this will be on for every institution except demonstration sites, because a warning on a large pack is not read. Until that change is built the product default is no: turn it on unless the Academic Registrar has a recorded reason not to.',
    purpose: 'Whether a board must have its pack made again when academic rules changed after the pack was made.',
    effect: 'If set to yes, a board cannot record a decision on a pack whose results used rules no longer in force; the results must be recalculated and the pack made again. If set to no, the board is shown which rules changed and may still decide.',
    consequence: 'Applies to board decisions recorded after the change, including on packs already made.',
    owner: 'Academic Registrar, with the academic standards committee', setupDecision: false, checklistItem: null, reference: 'Phase 5 D-36; SME-19',
  },
  {
    key: 'examBoard.externalView.showNames', section: 'assessment', label: 'Show candidate names to external examiners',
    type: YES_NO, default: false,
    defaultRationale: 'An external examiner judges standards and fairness from marks, decisions and why they differ from the calculation; a name adds nothing to that and is personal data shared outside the institution, so candidates are shown by student number.',
    purpose: 'Whether external examiners see candidates’ names in the board pack, or only their student numbers.',
    effect: 'If set to yes, an external examiner’s view of the boards in their appointment shows each candidate’s legal name beside the student number. If set to no, it shows the student number only. Either way they see exceptional circumstances and misconduct only as indicators, and never an open case.',
    consequence: 'Applies to every view after the change, including packs already made.',
    owner: 'Academic standards committee, with the DPO', setupDecision: true, checklistItem: 'A-87', reference: 'SME-47; BL-556',
  },

  // ── Research degrees ──────────────────────────────────────────────────────
  {
    key: 'pgr.examinerReports.exchange', section: 'pgr', label: 'When examiners see each other’s reports',
    type: { kind: 'choice', options: [
      { code: 'after-all-submitted', label: 'After every examiner has submitted' },
      { code: 'after-own-submitted', label: 'After the examiner has submitted their own' },
      { code: 'staff-only', label: 'Never: research degrees staff only' },
    ] },
    default: 'after-all-submitted',
    defaultRationale: 'Examiners usually write their preliminary reports independently, and read each other’s only when all are in. This is common UK practice in research degree regulations.',
    purpose: 'When a thesis examiner may read the other examiners’ preliminary reports.',
    effect: 'Decides when an examiner can read the other examiners’ preliminary reports in the portal: once every examiner has submitted, once they have submitted their own, or never.',
    consequence: 'Takes effect at once, including for examinations in progress.',
    owner: OWNERS.research, setupDecision: false, checklistItem: null, reference: 'ADR-023 PGR lifecycle',
  },
  {
    key: 'pgr.examinerAccess.graceDays', section: 'pgr', label: 'Examiner access after the examination',
    type: DAYS(0, 3660), default: 30,
    defaultRationale: 'Thirty days covers corrections queries after the outcome.',
    purpose: 'How long an external examiner keeps access after the examination ends.',
    effect: 'The examiner role is removed this many days after the examination closes or is withdrawn. At present the account changes only when the examiner’s record next changes; nothing ends it on the day.',
    consequence: 'Applies the next time each examiner’s account is worked out.',
    owner: OWNERS.research, setupDecision: false, checklistItem: null, reference: 'Phase 5 D-38',
  },
  {
    key: 'pgr.progressReview.minIndependentReviewers', section: 'pgr', label: 'Independent reviewers on a progress review panel',
    type: { kind: 'integer', min: 1, max: 5, unit: 'reviewers' }, default: 1,
    defaultRationale: 'A progress review exists so that a supervisor’s view of the student’s progress is checked by someone who is not supervising them. One independent reviewer is the common minimum in UK research degree regulations and the QAA Doctoral Characteristics Statement.',
    purpose: 'How many independent reviewers a PGR progress review panel needs before an outcome can be recorded.',
    effect: 'An outcome is refused until the panel has at least this many independent reviewers who have not stood aside. The student’s current supervisors can never be added to the panel, whatever this is set to.',
    consequence: 'Takes effect at once, including for reviews already open.',
    owner: OWNERS.research, setupDecision: false, checklistItem: null, reference: 'BL-251, BP-04-003',
  },

  // ── Admissions ────────────────────────────────────────────────────────────
  {
    key: 'admissions.applicantPortal.enabled', section: 'admissions', label: 'Applicant portal',
    type: YES_NO, default: true,
    defaultRationale: 'Applicants can see their applications and reply to offers.',
    purpose: 'Whether applicants can use the portal.',
    effect: 'If set to no, applicants can still sign in, see their applications and upload evidence for conditions, but cannot accept or decline an offer or withdraw an application in the portal; they are told to contact admissions.',
    consequence: 'Takes effect at once for every applicant.',
    owner: OWNERS.admissions, setupDecision: false, checklistItem: 'A-71', reference: 'Phase 5 D-39',
  },
  {
    key: 'admissions.applicantPortal.readOnlyChannels', section: 'admissions', label: 'Applications replied to elsewhere',
    type: { kind: 'choice-list', minItems: 0, options: [
      { code: 'ucas', label: 'UCAS' }, { code: 'direct', label: 'Direct' }, { code: 'agent', label: 'Agent' },
      { code: 'international-direct', label: 'International direct' }, { code: 'international-agent', label: 'International agent' },
      { code: 'clearing', label: 'Clearing' },
    ] },
    default: ['ucas', 'clearing'],
    defaultRationale: 'UCAS and Clearing applicants reply in UCAS Hub; replying in two places would conflict.',
    purpose: 'For which application routes the applicant must reply somewhere else, not in the portal.',
    effect: 'Applicants on these routes can see their application and upload evidence for conditions in the portal, but must accept, decline or withdraw through the other channel.',
    consequence: 'Takes effect at once for every applicant on those routes.',
    owner: OWNERS.admissions, setupDecision: false, checklistItem: null, reference: 'D-39 applicant portal',
  },
  {
    key: 'clearing.opensAt', section: 'admissions', label: 'Clearing opens',
    type: { kind: 'date-time' }, default: null,
    defaultRationale: 'The Clearing window changes every year.',
    purpose: 'When the institution starts taking Clearing calls.',
    effect: 'Clearing calls cannot be recorded before this time, or at all while either the opening or the closing time is not set.',
    consequence: 'Takes effect at once.',
    owner: OWNERS.admissions, setupDecision: false, checklistItem: 'A-55', reference: 'Phase 2 D-13; BL-046',
  },
  {
    key: 'clearing.closesAt', section: 'admissions', label: 'Clearing closes',
    type: { kind: 'date-time' }, default: null,
    defaultRationale: 'The Clearing window changes every year.',
    purpose: 'When the institution stops taking Clearing calls.',
    effect: 'Clearing calls cannot be recorded from this time.',
    consequence: 'Takes effect at once; offers already made stay.',
    owner: OWNERS.admissions, setupDecision: false, checklistItem: 'A-55', reference: 'Phase 2 D-13; BL-046',
  },
  {
    key: 'clearing.programmeIds', section: 'admissions', label: 'Programmes in Clearing',
    type: { kind: 'id-list' }, default: [],
    defaultRationale: 'No programme is in Clearing until the institution chooses.',
    purpose: 'Which programmes take Clearing applicants.',
    effect: 'Clearing calls are accepted only for these programmes.',
    consequence: 'Takes effect at once; offers already made stay.',
    owner: OWNERS.admissions, setupDecision: false, checklistItem: 'A-55', reference: 'Phase 2 D-13; BL-046',
  },
  {
    key: 'clearing.verbalOfferHours', section: 'admissions', label: 'How long a verbal Clearing offer stays open',
    type: { kind: 'integer', min: 1, max: 336, unit: 'hours' }, default: 48,
    defaultRationale: 'Forty-eight hours gives an applicant time to add the choice in UCAS.',
    purpose: 'How long an applicant has to act on a verbal Clearing offer.',
    effect: 'Sets the expiry date of a verbal Clearing offer: the date this many hours after the call. A reply after the end of that date is refused.',
    consequence: 'Applies to offers made after the change.',
    owner: OWNERS.admissions, setupDecision: false, checklistItem: 'A-55', reference: 'Phase 2 D-13; BL-046',
  },
  {
    key: 'ucas.outbound.transport', section: 'admissions', label: 'How decisions reach UCAS',
    type: { kind: 'choice', options: [
      { code: 'manual-file', label: 'Staff upload a file to UCAS' }, { code: 'simulator', label: 'UCAS simulator (test and demonstration sites only)' },
    ] },
    default: 'manual-file',
    defaultRationale: 'No direct connection to UCAS is built yet, so staff upload the file.',
    purpose: 'How the institution’s admissions decisions are sent to UCAS.',
    effect: 'Either way, the system produces a file of decisions for staff to upload to UCAS. With the simulator, a stand-in for UCAS also replies, and its replies mark decisions as matched with UCAS. On a live site that would show decisions as confirmed by UCAS when UCAS has not received them, so it is refused there.',
    consequence: 'Applies to decisions queued after the change.',
    owner: OWNERS.admissions, setupDecision: true, checklistItem: 'A-56', reference: 'Phase 3 D-14 and D-15',
  },
  {
    key: 'ucas.reconciliation.workingDays', section: 'admissions', label: 'Time for UCAS to confirm a decision',
    type: { kind: 'integer', min: 1, max: 30, unit: 'working days' }, default: 2,
    defaultRationale: 'Two working days keeps the institution’s record and UCAS in step without false alarms.',
    purpose: 'How long a decision sent to UCAS may wait for a matching status from UCAS before staff are asked to look at it.',
    effect: 'A sent decision with no matching status from UCAS after this many working days is flagged as needing attention. Bank holidays and the institution’s closure days are not counted.',
    consequence: 'Takes effect at once for every decision still waiting for UCAS.',
    owner: OWNERS.admissions, setupDecision: false, checklistItem: null, reference: 'Phase 3 D-14',
  },

  // ── Immigration ───────────────────────────────────────────────────────────
  {
    key: 'ukvi.holdsSponsorLicence', section: 'immigration', label: 'Holds a Student sponsor licence',
    type: YES_NO, default: true,
    defaultRationale: 'Most UK institutions sponsor international students; saying no must be deliberate.',
    purpose: 'Whether the institution is a licensed Student sponsor.',
    effect: 'If set to no, the institution may choose to check nobody’s right to study. Nothing else changes.',
    consequence: 'Does not change records already held. It cannot be set to yes while right-to-study checks are set to ‘Nobody’: change that first.',
    owner: OWNERS.authorising, setupDecision: true, checklistItem: 'A-17', reference: 'Phase 3 D-17; BL-182',
  },
  {
    key: 'rightToStudy.scope', section: 'immigration', label: 'Who needs a right-to-study check',
    type: { kind: 'choice', options: [
      { code: 'all', label: 'Every entrant, including British and Irish citizens' },
      { code: 'sponsored', label: 'Sponsored students, and anyone not recorded as British or Irish' },
      { code: 'none', label: 'Nobody (only for an institution without a sponsor licence)' },
    ] },
    default: 'all',
    defaultRationale: 'A sponsor must take steps to make sure every student who is subject to immigration control has permission to study (UKVI sponsor guidance). Checking every entrant is the simplest way to make sure no one is missed.',
    purpose: 'Which students must have their right to study checked before they first register.',
    effect: 'A student in scope cannot complete initial registration until a check finds them eligible; a sponsored student also needs a UK entry date and an assigned CAS. At any registration, an expired permission blocks. With the second choice, a student is exempt only if their nationality is recorded as British or Irish; an unknown nationality is checked.',
    consequence: 'Applies to registrations from the change; checks already recorded stay. ‘Nobody’ is refused while the institution records that it holds a sponsor licence.',
    owner: OWNERS.authorising, setupDecision: true, checklistItem: 'A-17', reference: 'Phase 3 D-17; BL-182',
  },
  {
    key: 'rightToStudy.expiryWarningDays', section: 'immigration', label: 'Warning before permission to stay expires',
    type: DAYS(0, 365), default: 60,
    defaultRationale: 'Sixty days gives time to apply for an extension.',
    purpose: 'How far ahead a student is warned, and staff are shown, that the student’s permission to stay is ending.',
    effect: 'This many days before the expiry date, the student gets one portal message asking for their new permission, and appears on the right-to-study list for staff. When a sponsored student’s permission has expired, a UKVI alert is raised.',
    consequence: 'Applies from the next daily check. A student already warned is not warned again.',
    owner: OWNERS.authorising, setupDecision: false, checklistItem: null, reference: 'BL-182',
  },
  {
    key: 'cas.approverMustDiffer', section: 'immigration', label: 'A second person assigns each CAS',
    type: YES_NO, default: true,
    defaultRationale: 'One person both preparing and assigning a CAS is the weakest point in a UKVI compliance audit.',
    purpose: 'Whether the person who assigns a CAS must be different from the person who prepared it.',
    effect: 'With yes, the preparer cannot assign their own CAS.',
    consequence: 'Applies to CAS approved after the change. It may be switched off only for a sponsor with fewer than two CAS users, with the Authorising Officer’s recorded reason and reference, and every CAS assigned while it is off must be reviewed. Until the system records the reason and lists those CAS, it cannot be switched off here.',
    owner: OWNERS.authorising, setupDecision: false, checklistItem: 'A-78', reference: 'SME-26; ADR-043 §3; BL-454',
  },

  // ── Privacy ───────────────────────────────────────────────────────────────
  {
    key: 'privacy.aggregate.minimumCellSize', section: 'privacy', label: 'Smallest group shown in reports',
    type: { kind: 'integer', min: 1, max: 100, unit: 'people' }, default: 5,
    defaultRationale: 'Hiding any group of fewer than five people is common UK practice for statistics about individuals. HESA’s own method is different (it rounds counts to the nearest five), so apply HESA’s method to anything published from HESA data.',
    purpose: 'The smallest group of people the system’s outgoing summary figures may show, so individuals cannot be identified.',
    effect: 'In the summary figures the system sends out (the OfS B3 and participation figures, estates occupancy and curriculum counts), a count from 1 up to one below this number, or a rate based on fewer people than this, is hidden. A zero is shown. Staff screens and other reports are not changed.',
    consequence: 'Applies to reports produced after the change.',
    owner: OWNERS.dpo, setupDecision: false, checklistItem: 'A-92', reference: 'ADR-040 2.3; BL-601',
  },
  {
    key: 'privacy.restriction.notifyRecipientsOnLift', section: 'privacy', label: 'Tell recipients when a restriction is lifted',
    type: YES_NO, default: true,
    defaultRationale: 'UK GDPR Article 19 requires each recipient to be told when processing is restricted. The law does not require them to be told when it is lifted, but a system that stopped using the data needs to know it may start again.',
    purpose: 'Whether systems that received a student’s data are told when a processing restriction ends.',
    effect: 'If set to yes, each system that was told about the restriction is told when it is lifted. If set to no, they are not told, and may go on withholding the student’s data until someone tells them.',
    consequence: 'Applies to restrictions lifted after the change.',
    owner: OWNERS.dpo, setupDecision: false, checklistItem: null, reference: 'ADR-040; BL-285',
  },

  // ── Documents ─────────────────────────────────────────────────────────────
  {
    key: 'documents.publicVerification.enabled', section: 'documents', label: 'Public checking of documents',
    type: YES_NO, default: true,
    defaultRationale: 'Employers and other institutions need to confirm an award is genuine.',
    purpose: 'Whether anyone with a document’s code can check it is genuine.',
    effect: 'If set to no, the public checking page refuses every check, by code or by uploaded file, and says the institution does not offer it.',
    consequence: 'Takes effect at once: codes printed on documents already issued stop working on the public page.',
    owner: OWNERS.registrar, setupDecision: false, checklistItem: 'A-63', reference: 'Phase 3 D-21',
  },
  {
    key: 'documents.publicVerification.discloseFacts', section: 'documents', label: 'Show award details when a document is checked',
    type: YES_NO, default: true,
    defaultRationale: 'The person checking already holds the document, so showing what it says reveals nothing new and lets them see it matches.',
    purpose: 'Whether a successful check shows what the document says, or only whether it is genuine.',
    effect: 'If set to yes, a check of a genuine or replaced document shows the holder’s name, the qualification, the classification, the award date and the issue date. If set to no, it shows only whether the document is genuine, and who issued it. A revoked document never shows details.',
    consequence: 'Takes effect at once for every document.',
    owner: OWNERS.dpo, setupDecision: false, checklistItem: 'A-63', reference: 'Phase 3 D-21',
  },

  // ── Timetabling ───────────────────────────────────────────────────────────
  {
    key: 'timetabling.staleAfterHours', section: 'timetabling', label: 'When a timetable is out of date',
    type: { kind: 'integer', min: 1, max: 8760, unit: 'hours' }, default: 168,
    defaultRationale: 'A weekly update from the timetabling system is normal outside module selection; longer usually means the feed has stopped. A shorter limit of 24 hours while a selection window is open has been decided and is not built yet.',
    purpose: 'How long since the last update before a timetable is treated as out of date.',
    effect: 'The Timetables page marks a period’s timetable as out of date when it has not been updated for this long, as a warning that clash checks may be using old data. Clash checks themselves do not change.',
    consequence: 'Takes effect at once.',
    owner: OWNERS.timetabling, setupDecision: false, checklistItem: 'A-65', reference: 'Phase 4 D-24; SME-40',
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

/**
 * BL-634: the institution's value for a setting if it is stored and fits the
 * setting's type, otherwise undefined. Use when "not set" means something
 * different from the product default; otherwise use settingValue.
 */
export function storedValidSetting(configuration: Record<string, unknown>, key: string): unknown {
  const def = BY_KEY.get(key);
  if (!def) throw new Error(`'${key}' is not in the settings catalogue (packages/domain/src/settings-catalogue.ts)`);
  const stored = storedSettingValue(configuration, key);
  return stored !== undefined && stored !== null && settingValueProblem(def, stored) === null ? stored : undefined;
}

/**
 * BL-634: the value in force for a setting: the institution's value if it is
 * stored and fits the type, otherwise the catalogue's product default (null
 * when there is none). Every service reads settings through this, so a
 * default cannot differ between the code and the settings screen.
 */
export function settingValue(configuration: Record<string, unknown>, key: string): unknown {
  const stored = storedValidSetting(configuration, key);
  return stored !== undefined ? stored : BY_KEY.get(key)!.default;
}
