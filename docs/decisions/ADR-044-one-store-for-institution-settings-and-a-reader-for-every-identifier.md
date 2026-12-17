# ADR-044: One Store for Institution Settings, and a Reader for Every Institution Identifier

**Status**: Accepted (architecture decision; the identifier readers follow UK sector specifications cited below; the values themselves are institutional facts listed under "Institution must confirm")
**Date**: 2026-12-16
**Follows**: [ADR-037](ADR-037-effective-dated-changes-as-valid-time-split-versions.md) item 4 (an effective date starts at 00:00 in the institution's time zone); [ADR-043](ADR-043-process-variation-classes-and-pinned-process-versions.md) (setup decisions, packs and the layer each value comes from); SME-54 to SME-58 in [sme-delegate-decisions-2026-12-05.md](sme-delegate-decisions-2026-12-05.md) (packs, override classes, no England fallback); principles §13, §19 and §3
**Backlog**: BL-665 (from the BL-650 content review, P-1 and condition C4). Bears on BL-642, BL-643, BL-645, BL-293 and BL-045; follow-up rows are listed under Follow-up work.
**Amends**: nothing superseded. Adds one sentence to core-principles §13 (see Consequences).
**Decided by**: the solutions-architect agent under the product owner's delegation (an AI delegate decision, open to ratification).

## Context

What the repository shows (read 2026-12-16, working tree):

- **The settings catalogue is the system's settings store.** `packages/domain/src/settings-catalogue.ts` defines each setting; values live in `tenant.configuration` (jsonb); every read goes through `readTenantSettings` (`apps/api/src/platform/settings/tenant-settings.ts`); the Institution settings screen (`apps/admin/src/pages/InstitutionSettings.tsx`) renders it with explanations and per-setting audit (BL-632, BL-633, BL-634). The guard `apps/api/test/architecture/settings-reads.test.ts` fails on an unread catalogued setting unless it is in `NOT_YET_READ`, which lists seven keys and may only shrink.
- **A second, older store holds language, time zone and currency.** `tenant_locale_config` and `tenant_currency_config` (`packages/db/src/schema/globalisation.ts`) are the only tables in the schema with a unique `tenant_id`, i.e. one settings row per tenant. They are written by `PUT /admin/globalisation/locale-config` and `/currency-config` (`apps/api/src/routes/globalisation.ts`) from the Globalisation page (`apps/admin/src/pages/GlobalisationPage.tsx` lines 87, 88 and 150). Both services auto-create the row on first read and write an audit record as actor `system`, so a read writes.
- **Who reads what, measured by search of `apps/`, `packages/` and `modules/`:**

  | Value | Store | Readers |
  |---|---|---|
  | `defaultLocale` | catalogue | none |
  | `tenant_locale_config.default_locale`, `fallback_locale` | table | `communication-service.ts` lines 202–204 (template language chain) |
  | `tenant_locale_config.supported_locales`, `date_format_code`, `first_day_of_week` | table | none |
  | `defaultTimezone` | catalogue | `calendar/day-boundary.ts` `tenantTimeZone`, used by `students/service.ts`, `enrolment/service.ts`, `status-cases/status-case-service.ts`, `registration-periods/non-registration-service.ts` |
  | `tenant_locale_config.default_time_zone` | table | none |
  | `defaultCurrencyCode` | catalogue | none |
  | `tenant_currency_config.*` (default, accepted currencies, conversion evidence) | table | none. The BL-650 review said the system uses this table for currency; it does not. Monetary columns default to `'GBP'` in the schema (`fee_liability.currency_code`, `support_instalment.currency_code`) |
  | `institutionName` | catalogue | none. Award documents print `tenants.name` (`award-document-service.ts` line 121) and the public checking page shows the *current* `tenants.name` as issuer (line 342), so after a rename it disagrees with the name printed on documents already issued. `tenants.name` can only be changed with `tenant:manage`, which only `system-administrator` holds (`packages/domain/src/permissions.ts` line 170) |
  | `ukprn`, `hesaSubscriberId`, `ucasProviderCode` | catalogue | none. `hesa-service.ts` emits `HUSID` from a value it expects the HESA authority to assign (lines 408–417); the UCAS decision outbox (`ucas-decision-outbox.ts`) carries no provider code |
  | `academicYearStartMonth` | catalogue | none. The two places that need a year boundary use 1 August, the HESA and funding reporting year: `academicYearOf` (`apps/api/src/app.ts` line 1283) and `refreshPeriod` (`registration-periods/service.ts` line 153). Teaching dates come from academic periods |

- **Working-day deadlines ignore the time zone.** `addWorkingDaysFor` and `workingDaysBeforeFor` (`apps/api/src/platform/calendar/working-days.ts` lines 13, 40–48, 63–71) count on UTC calendar days. An event between 00:00 and 01:00 in British Summer Time is counted from the previous day.
- **Sector facts.** Since 2022/23 (Data Futures) the HESA student identifier (SID) is 17 digits: 2 for the year of entry, the provider's 8-digit UKPRN, 6 allocated by the provider, and a check digit. The old 4-digit HESA institution identifier was used only in the 13-digit HUSID ([HESA ITT 2024/25 HUSID](https://hesa.ac.uk/collection/C24053/e/HUSID); [HESA Student 2021/22 UKPRN](https://www.hesa.ac.uk/collection/c21051/a/UKPRN)). The UKPRN is the 8-digit identifier the UKRLP allocates. The UCAS institution code identifies the provider in UCAS exchanges.
- **Stage.** The product is Alpha and pre-production. Breaking changes to these tables and routes are acceptable; the only tenants are development and demonstration tenants.

## Decision

### 1. The settings catalogue is the one store for institution settings

Every institution-wide setting lives in the catalogue and `tenant.configuration`, is read through `readTenantSettings`, and is shown on the Institution settings screen. No table, route or screen keeps a second copy. A setting with no reader is either removed or says "not used at present" and names, in `NOT_YET_READ`, the backlog row that builds its reader.

### 2. Language

- **Keep `defaultLocale` in the catalogue; it becomes the language of messages.** `CommunicationService.dispatch` resolves the template language as: the person's or caller's preferred locale, then `defaultLocale`, then `en-GB` (the product's base language). It stops calling `LocaleService.getTenantLocaleConfig`.
- **Validated against the value set.** Change the catalogue type of `defaultLocale` to a new kind `{ kind: 'value-set-code', valueSet: 'communication-locale-code' }`. The settings write (`PUT /tenant/configuration` and `/sections/:section`) refuses with 422 a code that is not an active member of that value set; the screen offers its members by label, as Clearing programmes are offered by name. This is the list a person's communication language already uses (`person_identity.communication_locale_code`), so there is one list of languages (P-16).
- **`fallbackLocale` is dropped.** With `en-GB` as the final fallback it only matters for a third language, and nothing needs one.
- **`supportedLocales`, `dateFormatCode` and `firstDayOfWeek` are dropped, not catalogued.** They have no reader. They return as catalogued settings, each with its reader, in the formatting row under Follow-up work (principle §19 asks for them; an unread column does not provide them).

### 3. Time zone

- **`defaultTimezone` (catalogue) is the institution's time zone.** `tenant_locale_config.default_time_zone` and the "Default timezone" field on the Globalisation page are removed.
- **Working-day counting uses it.** `addWorkingDaysFor` and `workingDaysBeforeFor` take the calendar date of `from`/`to` with `dateInZone(…, tenantTimeZone)` and step over calendar dates, returning the instant at the same local time of day. Separate follow-up row (a defect).
- **Under BL-643 its override class is `pack-fixed`.** Every UK pack sets `Europe/London`; an institution cannot set another zone once packs exist, because statutory day counts follow UK legal time. Until BL-643, it stays an institutional setting with the product default `Europe/London`.

### 4. Currency

- **Remove `defaultCurrencyCode` from the catalogue and drop `tenant_currency_config`.** Nothing reads either. Each monetary record already stores its own currency code (principle §19).
- **The functional currency is GBP, named once.** Add `FUNCTIONAL_CURRENCY = 'GBP'` to `packages/domain` and use it wherever code creates a monetary amount without an explicit currency. Remove the `'GBP'` schema defaults on `fee_liability.currency_code` and `support_instalment.currency_code`, so every writer sets the currency. A UK provider's tuition-fee liabilities, Student Loans Company and statutory figures are in sterling, which is the exception principle §19 allows ("unless a specific UK statutory output requires GBP").
- **Under BL-643 the functional currency is `pack-fixed`** (GBP in every UK pack). An institution-level currency setting returns only when there is a reader for it, for example accepted payment currencies.
- **The Globalisation page keeps the reference data:** the currency registry and exchange rates (read and record), and the list of language packs. Its locale and currency configuration forms are removed and it links to Institution settings for the language and time zone.

### 5. Institution name

- **`institutionName` becomes the name printed on award documents and shown on the public checking page.** `AwardDocumentService` reads it instead of `tenants.name`.
- **It is recorded on each issue.** Add `document_issue.issuer_name text NOT NULL` (backfilled from `tenants.name` for existing rows). The renderer prints it and the checking page shows the issue's `issuer_name`, not the current name, so a renamed institution's earlier documents still check against the name printed on them. The PDF hash is signed, so the printed name is covered by the signature.
- **Fail closed.** Issuing an award document with `institutionName` unset is refused with 422 ("Set the institution name in Institution settings before issuing documents"). There is no fallback to `tenants.name`.
- **`tenants.name` stays the platform operator's label** for the tenant list and operator tools. It is never printed to students or verifiers.
- **Existing tenants:** the migration sets `institutionName` from `tenants.name` where it is unset, so today's printed name does not change; the demonstration data sets it explicitly.

### 6. Institution identifiers

| Setting | Decision | Reader |
|---|---|---|
| `ukprn` | **Keep; wire with the HESA identifier allocation.** | The system allocates each student's SID from the year of entry, the UKPRN, a per-tenant 6-digit sequence and the check digit, at the point a student first needs one (new follow-up row, before BL-293's return). Allocation is refused when `ukprn` is unset. The HESA return then carries the UKPRN wherever the Data Futures specification requires it (BL-293). Until built: "not used at present". |
| `hesaSubscriberId` | **Remove.** | Its only use was the 4-digit institution identifier in the pre-2022 HUSID; Data Futures identifies the provider and its students by UKPRN. If BL-293 finds a collection that still needs it, it is re-added then, with that reader. |
| `ucasProviderCode` | **Keep; wire with the live UCAS link (BL-045).** | The live transport puts it on outbound decisions, and inbound application data for a different institution code is refused into the exceptions queue. Until built: "not used at present". The simulator does not need it. |
| `academicYearStartMonth` | **Remove; no reader is planned.** | Teaching dates come from academic periods. The 1 August boundary used by `academicYearOf` and `refreshPeriod` is the reporting year, not an institutional choice: name it once as `REPORTING_YEAR_START_MONTH_DAY = '08-01'` in `packages/domain` and use it in both places (follow-up row). |

### 7. How this fits BL-642, BL-643 and ADR-043

- **BL-642 (institution profile) does not create a second store for identity.** `institutionName`, `ukprn` and `ucasProviderCode` are setup decisions (`setupDecision: true`). When BL-642 and BL-645 build the profile and setup screen, they show and edit these same catalogue keys and apply the profile's two-person change path to them. The jurisdiction items BL-642 adds (nation, regulator and so on) may live wherever BL-643's storage ADR decides, but the three identity keys keep their keys and store.
- **BL-643 (packs) assigns override classes:** `defaultTimezone` and the functional currency `pack-fixed`; `defaultLocale` `institutional` (a Wales pack may later make it `pack-floor` for Welsh-language duties); `institutionName`, `ukprn` and `ucasProviderCode` `institutional`.
- **ADR-043 is unaffected.** None of these settings is a process setting, so none is pinned on running instances; each is read live. Documents record the name they printed (Decision 5), which is the only place a later change could misstate history.

### 8. Moving the data (one migration, the next free number, with `_journal.json` updated)

1. Copy `tenant_locale_config.default_locale` into `tenant.configuration.defaultLocale` where the row exists and differs from `en-GB`. The table wins, because it is what the system was using.
2. Do not copy `tenant_locale_config.default_time_zone`. The catalogue value wins, because it is what the system was using.
3. Set `tenant.configuration.institutionName` from `tenants.name` where it is unset.
4. Remove the keys `defaultCurrencyCode`, `academicYearStartMonth` and `hesaSubscriberId` from every `tenant.configuration`.
5. Add and backfill `document_issue.issuer_name`.
6. Drop `tenant_locale_config` and `tenant_currency_config` with their policies; drop the `'GBP'` defaults.

## Options considered

| Option | Outcome |
|---|---|
| Do nothing: keep both stores, with "not used at present" text | Rejected. The text is correct, but two screens still offer the same decision, and the guard's `NOT_YET_READ` list would never shrink |
| The Globalisation tables are the source; delete the catalogue keys and point `tenantTimeZone` at the table | Rejected. It keeps a second settings store outside the catalogue's validation, explanations, per-setting audit, read guard and the setup screen (BL-645), and its rows are created by reads |
| Keep both stores and synchronise them | Rejected. Two writers, one more moving part, and a disagreement still has to be resolved |
| **The catalogue is the one store; unread settings removed; identifiers kept only with a named reader** | **Chosen** |
| Wire `institutionName` with a fallback to `tenants.name` | Rejected. A missing name would print the operator's label on a degree certificate; failing closed makes the institution decide |
| Keep `hesaSubscriberId` until BL-293 | Rejected. No current specification needs it; re-adding a catalogue entry is cheap if one does |
| Keep `academicYearStartMonth` as a default for academic periods | Rejected. Nothing needs a default start month, and the year boundary the code does need is a reporting rule, not an institutional choice |

## Consequences

- **One settings store.** After the build the only one-row-per-tenant table is gone and the Institution settings screen is the only place to set language, time zone and identity.
- **The Globalisation page shrinks** to reference data: language packs, currencies and exchange rates. `GET/PUT /admin/globalisation/locale-config` and `/currency-config` are removed (404), with their OpenAPI entries and `apps/admin/src/api/globalisation.ts` functions.
- **The catalogue loses three settings** (`defaultCurrencyCode`, `academicYearStartMonth`, `hesaSubscriberId`) and `NOT_YET_READ` shrinks from seven keys to two (`ukprn`, `ucasProviderCode`).
- **Catalogue text** for `institutionName` and `defaultLocale` is re-derived from the new readers (BL-650 C4); the text for `ukprn` and `ucasProviderCode` keeps "not used at present" until their readers are built. The review's references "No decision record (institution identity)" and "(globalisation settings)" become "ADR-044".
- **Tests that change:** `globalisation.int.test.ts` (config routes gone), `stage8-clean-architecture-acceptance.int.test.ts` (asserts `tenant_locale_config` exists), `settings-catalogue.test.ts`, `tenant-admin.int.test.ts`, the award-document tests (the name must be set), `packages/demo-data/src/reset.ts` (lists both tables), `packages/db/src/seed-dev.ts` (sets the removed keys).
- **Principle §13 gains:** "An institution setting has one store, the settings catalogue, and code that reads it; no table or screen keeps a second copy, and a setting nothing reads is removed or says it is not used ([ADR-044](ADR-044-one-store-for-institution-settings-and-a-reader-for-every-identifier.md))."
- **ADR-037 item 4** names `tenant.configuration.timezone`; the key is `defaultTimezone`. BL-670 already corrects the text; this ADR does not change ADR-037's decision.
- **Patterns followed:** P-06 (one configuration schema, here for institution settings rather than environment variables), P-16 (coded values from value sets), P-05 (fail closed on a missing value), P-21 (follow-ups as backlog rows).

## Guard

1. **`apps/api/test/architecture/settings-reads.test.ts`:** `NOT_YET_READ` becomes a map from key to the backlog row that builds its reader (`ukprn` → the SID-allocation row, `ucasProviderCode` → BL-045). The test reads `docs/product/backlog.csv` and fails when a named row is missing or is `Done` or `Won't do` while its key is still unread. The map may only shrink (unchanged rule).
2. **New `apps/api/test/one-settings-store.int.test.ts`**, against the migrated database: no table has a unique constraint or unique index on `tenant_id` alone (a per-tenant settings row). The allow-list is empty; adding one needs a reason in the test and an ADR.
3. **`apps/api/test/settings-catalogue.test.ts`:** the removed keys (`defaultCurrencyCode`, `academicYearStartMonth`, `hesaSubscriberId`) are refused as unknown, as `timezone` is today.
4. **`apps/api/test/globalisation.int.test.ts`:** the two config routes return 404; a message dispatched with no preferred locale uses `defaultLocale`; a `defaultLocale` that is not an active `communication-locale-code` member is refused with 422.
5. **Award-document tests:** issuing with `institutionName` unset returns 422; the issue stores `issuer_name`; after `institutionName` changes, the checking page still shows the name recorded on the issue.
6. **Working-days test:** an event at 00:30 on a BST date counts from that date, not the day before.

## Follow-up work

Backlog rows in `docs/product/backlog.csv`:

- BL-665 (this decision): one settings store: catalogue language and time zone, Globalisation config tables and routes removed, removed settings, functional currency constant, migration, guards 1 to 4.
- New: `institutionName` on award documents and the checking page, recorded on each issue, fail closed (guard 5).
- New: allocate the HESA SID from the UKPRN (the `ukprn` reader).
- New: working-day deadlines counted on the institution's calendar days (guard 6).
- New: name the 1 August reporting-year start once.
- New: show dates and times in the institution's time zone and language through one shared formatter; add supported languages and formatting settings with their readers.
- BL-045 gains the `ucasProviderCode` reader (text to append).
- BL-642 and BL-643 gain the notes in Decision 7 (text to append).

## Institution must confirm

1. The exact name to print on award documents (Academic Registrar), before the first document is issued.
2. Its UKPRN (Head of Planning), before the first SID is allocated.
3. For an institution moving from another system: the SIDs already allocated and, for each year of entry, the highest 6-digit reference used, so the sequence continues (Head of Planning).
4. Its UCAS institution code (Head of Admissions), before the live UCAS link.
5. The default language for messages, if not English (UK) (Academic Registrar).

## Sources

- [HESA: Initial Teacher Training 2024/25, HESA unique student identifier (SID structure)](https://hesa.ac.uk/collection/C24053/e/HUSID)
- [HESA: Student 2021/22, UK Provider Reference Number](https://www.hesa.ac.uk/collection/c21051/a/UKPRN)
- [HESA: provider metadata](https://www.hesa.ac.uk/insts)
