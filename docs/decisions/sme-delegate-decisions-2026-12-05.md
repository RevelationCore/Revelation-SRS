# SME Delegate Decisions, 2026-12-05

> Status: Decided (2026-12-05); open to ratification
> Date: 2026-12-05
> Context: BL-641, from the configuration and process visibility review of 2026-12-05: which UK nations the product supports, when, and what an institution's jurisdiction selects. Gates BL-642, BL-643 and BL-647 to BL-649.
> Context (second batch, SME-59 to SME-68): BL-635, from the same review: for each institutional policy value fixed in code, whether it becomes a catalogued setting, stays in its existing per-institution mechanism, or stays fixed as a recorded product decision. Gates the build of BL-635.
> Made by: the AI SME delegate (`~/.claude/agents/sme-decision-maker.md`), under the product owner's delegation. No named person has approved, signed off or confirmed anything in this record. Each decision names the role that may ratify or overturn it.
> Numbering: SME-54 to SME-58 (first batch) and SME-59 to SME-68 ([second batch](#second-batch-values-fixed-in-code-bl-635)), continuing [SME-53](sme-delegate-decisions-2026-12-01.md).

Roles taken: UK HE regulatory adviser for the four nations (OfS, Medr, SFC, DfE-NI); academic registrar; student finance manager; complaints and appeals lead; data protection and information governance officer.

This record builds on [SME-45](sme-delegate-decisions-2026-11-28.md#sme-45-beta-scope) (Beta scope: English OfS-registered providers only) and the [four-nation delegate review](../business-processes/delegate-reviews/review-four-nation-variants.md) (conditions C1 to C5). It does not change either; it says what comes after England and how jurisdiction is expressed. How the layers are stored and resolved is an architectural choice for the solutions architect (BL-643); this record decides the policy the mechanism must enforce.

Work may proceed on every decision before ratification. New checklist items are A-93 to A-97; A-73 is amended.

## Sources consulted

| Source | Version read | Used for |
|---|---|---|
| Code | Branch `phase-1-security-isolation`, working tree, 2026-12-05: `apps/api/src/platform/calendar/working-days.ts` (`CALENDAR_DIVISIONS`, `divisionFor` defaults to `england-and-wales`; statutory deadlines use the tenant's division only); `packages/db/src/schema/regulatory.ts` (`regulator_code` HESA, OFS, SFC, MEDR, DFE-NI); `packages/db/src/schema/calendar.ts` (`division_code`); `apps/api/src/platform/regulatory/foi-service.ts` (20 working days, `processId: 'FOIA-s10'`); `apps/admin/src/components/Layout.tsx` (OfS menu for every tenant); no campus, site or teaching-location model in `packages/db/src/schema` | All |
| Freedom of Information Act 2000 s.10(6), legislation.gov.uk | Latest available (revised), amendments to 30 September 2026, read 2026-12-05: a working day excludes a bank holiday "in any part of the United Kingdom" | SME-55, SME-58 |
| Freedom of Information (Scotland) Act 2002 s.73, legislation.gov.uk | Latest available (revised), up to date to 3 December 2026, read 2026-12-05: a working day excludes a bank holiday "in Scotland" | SME-55, SME-58 |
| Medr, [Register of Higher Education Providers](https://www.medr.cymru/en/register-of-higher-education-providers/) and [Medr/2026/13 regulatory framework](https://www.medr.cymru/en/News/medr-2026-13-regulatory-framework-for-tertiary-providers/) | Search summaries read 2026-12-05: register in force 1 August 2026; categories HE (Core) and HE (Alternative); remaining ongoing conditions from August 2027 | SME-54, SME-55 |
| Medr/2026/20, in-year HESA collection | As cited in the four-nation review (19 May 2026): in-year collection from 2028/29, trial 2027/28 | SME-54 |
| SPSO, [Scottish Higher Education Model Complaints Handling Procedure](https://www.spso.org.uk/the-model-complaints-handling-procedures) | Current version January 2020 (search summary read 2026-12-05); compliance required under the SPSO Act 2002 as amended by the Public Services Reform (Scotland) Act 2010; it supersedes Quality Code complaints guidance for Scottish providers. Stage timescales (5 and 20 working days) from knowledge, not re-read | SME-55 |
| NIPSO, [complaints standards](https://nipso.org.uk/node/696) | Read in summary 2026-12-05: model procedures issued under Part 3 of the Public Services Ombudsman Act (Northern Ireland) 2016 for local government (from 1 January 2024) and health and social care (1 July 2025). No higher education model procedure found. Queen's University Belfast's procedure refers students to NIPSO within 6 months of the final decision | SME-55 |
| OIA, [scheme and 2026 review](https://www.oiahe.org.uk/about-us/our-scheme/oia-scheme-consultation/) | Read in summary 2026-12-05: OIA covers higher education in England and Wales; a consultation (May 2026) proposes cutting the referral limit from 12 to 6 months. Not confirmed as in force | SME-55, SME-58 |
| Welsh Language Standards (No. 6) Regulations 2017 (SI 2017/90), legislation.gov.uk; university compliance pages (Aberystwyth, Swansea, Cardiff) | Read in summary 2026-12-05: standards apply by compliance notice under the Welsh Language (Wales) Measure 2011, each with an imposition day; Welsh universities hold such notices | SME-55, A-94 |
| QAA, [Frameworks for Higher Education Qualifications of UK Degree-Awarding Bodies](https://www.qaa.ac.uk/quality-code/qualifications-frameworks), second edition | February 2024 (search summary read 2026-12-05): FHEQ levels 4 to 8 (England, Wales, Northern Ireland; integral to the CQFW in Wales); FQHEIS tied to SCQF levels 7 to 12 in Scotland | SME-55 |
| Tertiary Education and Training (Funding and Governance) (Scotland) Act 2026 (asp 5), legislation.gov.uk | Read in summary 2026-12-05: Royal Assent 11 March 2026; most provisions commence by regulations; SFC takes on apprenticeships and national training programmes. Effect on SAAS not confirmed | SME-54 (Scotland goes last) |
| HESA Data Futures | Search summaries read 2026-12-05 (OfS and Medr pages): the HESA student record feeds OfS and Medr funding and regulation; Scotland and Northern Ireland coverage not confirmed by this search, taken from the four-nation review | SME-55 |
| Counter-Terrorism and Security Act 2015 s.26 and Sch. 6; Equality Act 2010 s.217 (extent); DDA 1995 and SENDO 2005; Northern Ireland Act 1998 s.75; Higher Education (Freedom of Speech) Act 2023; Gaelic Language (Scotland) Act 2005; Higher Education Act 2004 Part 2; SPSO Act 2002 s.10; UK GDPR and DPA 2018 | From knowledge, not re-read | SME-55 |

## Summary

| ID | Question | Decision | Kind |
|---|---|---|---|
| SME-54 | Which nations are supported, when, and what "supported" means | England only (SME-45 stands). Then Wales, Northern Ireland, Scotland, each only when its pack is `supported`: every item reviewed, built, conformance-tested and ratified at a first adopter | Product decision |
| SME-55 | What jurisdiction selects | A fixed list of 16 dimensions (below). Student finance agency, fee status and deprivation index follow the student's domicile, not the provider's nation. UK GDPR, UKVI, UCAS and consumer law are UK-wide and are not in a pack | Product decision |
| SME-56 | Institutions spanning nations | One jurisdiction per tenant: the nation of the provider's primary regulator. Teaching locations elsewhere are recorded but select nothing. Provision under a second regulator is refused for production until supported | Product decision; organisation fact (locations, A-93) |
| SME-57 | Selecting a nation whose pack is not built | Refused at onboarding for a production tenant, with no override. Non-production tenants may use a `preview` pack. No code falls back to England | Product decision |
| SME-58 | Layering of defaults, and what may never be overridden | Product default (nation-neutral only), then pack, then institution, then programme. Four override classes; statutory values are `pack-fixed`. A jurisdiction-selected value has no product default | Product decision |

## SME-54: Which nations the product supports, and when

Decided by the AI SME delegate (role: UK HE regulatory adviser for the four nations) on 2026-12-05, under the product owner's delegation. Ratifiable by: product owner.

- **Question.** BL-641: which of England, Wales, Scotland and Northern Ireland are in scope and when, and what "supported" means.
- **Kind.** Product decision.
- **Decision.**
  - **Now:** England only, as SME-45: English providers registered with the OfS (Approved or Approved (fee cap)), without franchised or subcontracted provision. Today's behaviour becomes the England pack.
  - **Order after England:** Wales, then Northern Ireland, then Scotland. The product owner may swap Northern Ireland and Scotland when a committed adopter appears in one of them; Wales stays next.
  - **Targets, not commitments:** Wales `supported` for academic year 2027/28 registration (Medr's remaining conditions apply from August 2027; its in-year HESA trial is 2027/28). Northern Ireland and Scotland not before 2028/29.
  - **Entry conditions for any second nation:** the institution profile (BL-642), the pack mechanism with the England equivalence test (BL-643) and the removal of England fallbacks (BL-651) are done. Wales additionally needs the Welsh-language service (BL-504). Scotland additionally needs framework-neutral levels (BL-304), level and year weighting (BL-305), the SAAS exchange (BL-308) and Scottish decision values (BL-505).
  - **"Supported"** is a pack status with three values: `not-available`, `preview` and `supported`. A pack is `supported` only when all of these hold:
    1. every dimension in SME-55 has a value or an explicit "not applicable" with its legal reference;
    2. each item has been reviewed by the AI nominated reviewer for that nation's regulation (or a named human reviewer);
    3. the pack's statutory outputs exist, at least as tracked delivery-ledger hand-offs;
    4. a conformance test per pack proves its rules (for England: that it reproduces today's behaviour exactly);
    5. the pack has been ratified by the regulatory or planning lead of a first adopting provider in that nation (A-97), with the reference recorded.
- **Rationale and evidence.**
  - Wales is closest to England: the same FHEQ levels (within the CQFW), the same ombudsman (OIA), the same bank holidays, SLC-run student finance (SFW) and the HESA student record feeding Medr. Its large new work is the Welsh-language service, which is statutory for Welsh universities (No. 6 Regulations) and reusable under principle 19. Medr's register came into force on 1 August 2026, so Welsh providers are reviewing their compliance now.
  - Northern Ireland has a small difference from England (NIPSO, DDA/SENDO wording, NI fees, DfE-NI returns, NI bank holidays already seeded) but a small market (two universities and two university colleges).
  - Scotland is the largest market of the three but needs the deepest model change: SCQF levels 7 to 12, four-year honours, ordinary-or-honours decisions, SAAS, the SPSO model procedure, FOISA and SFC returns. The 2026 Scottish Act is still being commenced.
  - Ratification at a first adopter is required because packs are built from AI-reviewed summaries of specifications (the four-nation review marks the SFC, Medr and DfE-NI rows Low confidence until the specifications arrive under BL-070 and BL-293).
- **Options rejected.**
  - *All four nations at once:* produces wrong statutory data and breaches Welsh-language duties (SME-45, C2 and C3).
  - *Scotland second, as the biggest market:* the most model change before any value is delivered, with the most legislative change still in progress.
  - *Fixed calendar dates:* there is no committed adopter outside England; targets are stated, sequence and entry conditions bind.
  - *"Supported" once built, without ratification at an adopter:* statutory outputs reviewed only by an AI delegate would go into live returns.
- **Configuration point.** The pack status per nation is a platform setting held by the product owner, not by a tenant.
- **Consequences.** BL-648 raised to P2. BL-642, BL-643, BL-647, BL-648 and BL-649 refined. New BL-651.

## SME-55: What jurisdiction selects

Decided by the AI SME delegate (role: UK HE regulatory adviser for the four nations, with the student finance manager, complaints and appeals lead and information governance officer) on 2026-12-05, under the product owner's delegation. Ratifiable by: each nation's regulation reviewer, for that nation's column.

- **Question.** BL-641: what a jurisdiction selects, and which of those differ by nation.
- **Kind.** Product decision. The list and the England column are decided. The Wales, Scotland and Northern Ireland columns are starting content for BL-647 to BL-649, each item to be confirmed in the pack review.
- **Decision.** A pack sets these 16 dimensions and nothing else. "Fixed" and "Floor" refer to the override classes in SME-58.

| # | Dimension | England | Wales | Scotland | Northern Ireland | Class |
|---|---|---|---|---|---|---|
| 1 | Regulator, and registration category | OfS: Approved, Approved (fee cap) | Medr: HE (Core), HE (Alternative); register from 1 August 2026 | SFC as funding body with conditions of grant; no registration regime | DfE-NI | Fixed |
| 2 | Funding body | OfS | Medr | SFC | DfE-NI | Fixed |
| 3 | Nation-only conditions | OfS E6 (harassment and sexual misconduct), E10 (subcontracting), Freedom of Speech Act 2023 | Medr conditions in full from August 2027 | SFC outcome agreement terms (confirm in review) | None found (confirm in review) | Fixed |
| 4 | Fee regime: fee limits and the home, rest-of-UK, islands and overseas rules | OfS fee limits | Medr fee limits for HE (Core) | No fee for eligible Scottish-domiciled students (SAAS pays); rest-of-UK fees | NI fee limit for NI-domiciled students; rest-of-UK fees | Fixed (limits); the institution sets fees within them |
| 5 | Student finance exchanges the provider must support | SLC (SFE, SFW, SFNI) and SAAS | Same | SAAS and SLC (rest-of-UK students) | Same as England | Fixed. Which agency funds a student follows the student's domicile |
| 6 | Ombudsman, and its referral time limit | OIA, 12 months (consultation proposes 6) | OIA | SPSO, 12 months | NIPSO, 6 months (confirm) | Fixed |
| 7 | Complaints procedure model | Institution's procedure, following the OIA Good Practice Framework | Same | SPSO HE model procedure (January 2020): frontline 5 working days, investigation 20 working days | Institution's procedure; no NIPSO HE model found | Scotland: Floor. Elsewhere: institution |
| 8 | Qualifications and credit framework | FHEQ levels 4 to 8 | FHEQ within CQFW, levels 4 to 8 | FQHEIS within SCQF, levels 7 to 12 | FHEQ levels 4 to 8 | Fixed |
| 9 | Statutory language duties | None | Welsh Language Standards, by compliance notice (A-94) | Gaelic language plan, only where notified (A-94) | None | Floor |
| 10 | Equality and disability law named in notices and letters | Equality Act 2010 | Equality Act 2010 | Equality Act 2010 | DDA 1995 Part 4 as amended by SENDO 2005; s.75 Northern Ireland Act 1998 | Fixed |
| 11 | Prevent duty | Applies | Applies | Applies | Does not apply | Fixed |
| 12 | FOI regime, regulator and working-day rule | FOIA 2000, ICO; excludes bank holidays in any part of the UK | Same | FOISA 2002, Scottish Information Commissioner; excludes Scottish bank holidays | FOIA 2000, ICO | Fixed. Whether the provider is a public authority is A-95 |
| 13 | Public records regime | None | None | Public Records (Scotland) Act 2011, where listed (A-42) | Public Records Act (NI) 1923, where applicable (A-42) | Institution fact (A-42) |
| 14 | Bank-holiday division (`calendar.division`) | `england-and-wales` | `england-and-wales` | `scotland` | `northern-ireland` | Fixed; the institution adds its own closure days |
| 15 | Statutory returns and their recipients | HESA student record to OfS; OfS in-year and B3 data | HESA student record to Medr; Medr in-year from 2028/29 | HESA student record; SFC Early Statistics and other SFC returns | HESA student record to DfE-NI | Fixed (the set); each return's specification is versioned |
| 16 | Quality body named in documents | OfS (B conditions) | Confirm in review | QAA Scotland | Confirm in review | Fixed |

  - **Follows the student, not the provider (not in a pack):** which student finance agency funds the student, fee status, the deprivation index (IMD, WIMD, SIMD, NIMDM; BL-312) and the DSA body. These are data on the student. The pack only supplies the rules that derive them (for example, that a Scottish provider classes an English-domiciled student as rest-of-UK).
  - **UK-wide (not in a pack):** UK GDPR, DPA 2018 and the Data (Use and Access) Act 2025, including the one-month rights deadline; UKVI sponsorship and attendance duties; UCAS; consumer law (CMA); HMRC. These are product-fixed or institutional settings, the same for every nation.
- **Rationale and evidence.**
  - Each row in the table is a place where a wrong nation gives a wrong statutory output or a wrong letter to a student. Rows with no such effect (pass marks, workflows, retention periods) are institutional and stay out of packs.
  - The student-domicile point stops a known error: a Welsh-domiciled student at an English university is funded by SFW. Making the agency a provider attribute (as the BL-641 wording implied) would be wrong for every cross-border student.
  - FOIA and FOISA define a working day differently (s.10(6) and s.73). The code counts statutory FOI deadlines over the tenant's division only, so an English provider's FOIA deadline ignores Scottish and Northern Irish bank holidays that the Act excludes. The deadline comes out early, which is the safe direction, but it is not the statutory date (BL-652).
- **Options rejected.**
  - *Nation as one flag that code checks inline:* scatters `if scotland` through services, against principle 14.
  - *Student finance agency per provider:* wrong for cross-border students.
  - *Putting UK-wide law in packs:* four copies of one rule that could drift apart.
- **Consequences.** BL-642, BL-643, BL-647 to BL-649 refined. New BL-652.

## SME-56: Institutions that span nations

Decided by the AI SME delegate (role: UK HE regulatory adviser for the four nations, with the academic registrar) on 2026-12-05, under the product owner's delegation. Ratifiable by: product owner.

- **Question.** BL-641: is jurisdiction per institution, per campus or site, or per programme? Examples: an English provider with a Welsh campus, or provision delivered in Scotland.
- **Kind.** Product decision. Which locations and partners an institution has is an organisation fact (A-93).
- **Decision.**
  - **Per institution.** A tenant has exactly one jurisdiction: the nation of the regulator with which the provider is registered or funded as a provider. Registration, ombudsman membership, FOI status and a Welsh-language compliance notice attach to the legal entity, not to a campus.
  - **Teaching locations** in another nation are recorded on the institution profile (and later on offerings, for HESA venue data). They select nothing: no pack switches by location.
  - **Partners.** Provision delivered by a partner in another nation follows the lead provider's jurisdiction (for England, OfS condition E10), and stays outside the Beta scope until BL-309.
  - **Not per programme.** No programme may change a `pack-fixed` value. A programme may vary only settings marked `programme` (SME-58), such as academic rules or Welsh-medium teaching.
  - **Fail-safe.** At onboarding the institution declares every teaching location and partner outside its nation, and whether any of its provision is registered with or funded by a second UK regulator (A-93).
    - None declared: provisioning proceeds.
    - Locations declared under the home regulator only: they are recorded, and provisioning proceeds.
    - Any provision under a second regulator (for example a Medr-registered entity or SFC-fundable provision): a production tenant is refused. Separate legal entities in different nations are separate tenants, each with its own pack.
- **Rationale and evidence.** Medr regulates providers whose activities are principally in Wales; an English-registered provider with a Welsh campus remains OfS-regulated, and its Welsh students' finance already follows their domicile (SME-55). Per-campus jurisdiction would give one student two ombudsmen and two FOI regimes. There is no campus or site model in `packages/db/src/schema` today, so per-site packs would also be a large model change for a rare case.
- **Options rejected.**
  - *Per campus or site:* contradicts how registration and ombudsman membership work, and has no data model.
  - *Per programme:* lets a local choice override statute.
  - *Silently treat a dual-regulated provider as single-nation:* the second regulator's returns would be missing.
- **Safe default and checklist.** A-93. Until the institution declares, nothing is assumed and a production tenant is not provisioned.
- **Consequences.** BL-642 includes the declaration. BL-555 (the interim guard) needs the same declaration; see "Open points".

## SME-57: When an institution selects a nation whose pack is not built

Decided by the AI SME delegate (role: UK HE regulatory adviser for the four nations) on 2026-12-05, under the product owner's delegation. Ratifiable by: product owner.

- **Question.** BL-641: what happens when an institution selects a nation whose pack is not yet built.
- **Kind.** Product decision. It is not configurable by a tenant.
- **Decision.**
  - **Production tenants are refused at onboarding** unless the nation's pack is `supported`. The refusal names the pack's status and its missing items. There is no product-owner override for nation. This narrows SME-45, whose override stays only for provider-type exclusions within England.
  - **Non-production tenants** (demo, development, test, user acceptance) may select a `preview` pack. Every screen shows a "Preview: not for statutory use" banner, and statutory submissions are refused.
  - **No code falls back to England.**
    - A jurisdiction-selected value that the pack does not supply is an error (a resolution failure shown as "not set by the pack"), not a default.
    - `divisionFor` in `working-days.ts` keeps its `england-and-wales` default only until BL-642 derives the division from the pack.
  - **Existing production tenants** are migrated to the England pack from their SME-45 declaration.
  - **Changing nation after go-live** is not possible on the setup screen. It needs a platform-operator procedure: a new tenant, or a controlled migration with its own decision record.
- **Rationale and evidence.** Applying England rules to a Scottish provider would name the OIA instead of the SPSO, count FOISA deadlines on the wrong holidays, use FHEQ levels for SCQF programmes and produce OfS-shaped returns. These are statutory errors, discovered only by a student complaint or a regulator. The defaults in today's code (`divisionFor`, OfS pages for every tenant, the `FOIA-s10` process id) are exactly the silent fallbacks this forbids.
- **Options rejected.**
  - *Apply England with a warning:* statutory harm is not reduced by a warning.
  - *Allow with a product-owner decision:* a decision cannot supply missing statutory outputs.
  - *Allow and block only the affected features:* jurisdiction touches 16 dimensions across most processes, so the tenant would be unusable while appearing live.
- **Consequences.** BL-642 and BL-643 refined; new BL-651.

## SME-58: Layering of defaults, and what may never be overridden

Decided by the AI SME delegate (role: academic registrar, with the UK HE regulatory adviser) on 2026-12-05, under the product owner's delegation. Ratifiable by: product owner. The resolution mechanism is for the solutions architect (BL-643).

- **Question.** BL-641: the layering of product default, nation pack, institution value and programme value, and which settings may never be overridden below the pack.
- **Kind.** Product decision.
- **Decision.**
  - **Layers, in order:**
    1. **Product default:** nation-neutral values only.
    2. **Nation pack:** versioned and effective-dated.
    3. **Institution value.**
    4. **Programme value:** only where the setting allows it.
  - **The source of every value.** Every resolved value records its layer, and the pack version where one applies. Screens show this (BL-633, BL-645).
  - **No product default for jurisdiction-selected settings.** The SME-55 dimensions have no product-default layer. England's values live in the England pack. A missing pack value fails closed (SME-57).
  - **Override classes.** Each catalogue entry (BL-632) and flag (BL-644) carries one of these:
    - `pack-fixed`: set by the pack only. No institution or programme value. It changes only through a new pack version. This class covers every SME-55 row marked Fixed, and also statutory deadline lengths and their working-day rules (FOI 20 working days; UKVI reporting periods).
    - `pack-floor`: the pack sets a minimum. The institution or a programme may be stricter, never weaker. Examples: Welsh-language duties, where a provider may add languages and services but not drop a standard in its notice; SPSO model procedure timescales, which may be faster but not slower.
    - `institutional`: the institution may set a value within the catalogue's range; programmes may not.
    - `programme`: the institution's value applies unless a programme sets its own within the range. Examples: academic rules (A-2), and the language of teaching and assessment (Welsh-medium).
  - **Product-fixed settings** remain outside the layers and cannot be overridden by anyone: UK-wide statute (for example the one-month rights deadline) and safety controls already decided (for example SME-9 built-in rule defaults refused outside demo tenants).
  - **Pack version changes** are effective-dated and bitemporal (principle 3). Each pack item states its transition rule:
    - by default, a running case keeps the version it started on (BL-640);
    - where the statute applies from a date regardless (for example a changed ombudsman referral limit applies to completion letters issued after it), the new version applies from that date to new events.
- **Rationale and evidence.** Principle 13 asks for configuration without code. Principle 14 says flags "must not ... hide statutory obligations"; the `pack-fixed` class is how that is enforced. Without "no product default for jurisdiction-selected settings", England values would be silently inherited by every new nation, which is today's failure (SME-57). The `pack-floor` class exists because language and complaints duties are minimums that institutions often exceed.
- **Options rejected.**
  - *Institution may override anything with a reason:* a reason does not make a wrong ombudsman lawful.
  - *Two classes only (fixed and free):* cannot express a statutory minimum that may be exceeded.
  - *A campus layer:* rejected in SME-56.
- **Consequences.** BL-632 (the catalogue carries the override class), BL-643 and BL-644 use these classes. BL-643 refined.

## Adoption checklist

Added to the [institution adoption checklist](../product/institution-adoption-checklist.md) as A-93 to A-97. A-73 is amended: from BL-642 the bank-holiday division is derived from the nation (A-85), not set separately.

| ID | Institution supplies | Safe default until then |
|---|---|---|
| A-93 | Teaching locations and partners outside its nation; any provision under a second UK regulator | Nothing assumed; a production tenant is not provisioned until declared; second-regulator provision refused |
| A-94 | Welsh Language Standards compliance notice (standards and imposition days); any Gaelic language plan | Wales: every service-delivery standard in the No. 6 Regulations treated as applying. Scotland: no Gaelic commitments assumed |
| A-95 | Whether it is a public authority under FOIA or FOISA | Treated as one: FOI requests logged and the statutory deadline swept |
| A-96 | Its ombudsman membership and its published student complaints procedure, named in completion-of-procedures letters | The pack's ombudsman and time limit; the procedure is "the complaints procedure on your institution's website" |
| A-97 | For the first production tenant in a nation other than England: the regulatory or planning lead who ratifies that nation's pack | The pack stays `preview`; production refused for that nation |

## Not decided here

- **The mechanism.** How packs are stored, versioned and resolved, and whether a pack can carry process variants, is for the solutions architect, as an ADR under BL-643 and BL-640.
- **Each nation's content.** The Wales, Scotland and Northern Ireland columns of SME-55 are starting content. The specification-dependent items (returns, fee rules, NIPSO procedure, quality body) are confirmed in each pack review (BL-647 to BL-649), not here.
- **Provider types outside SME-45** (FE colleges with HE, apprenticeships, franchised provision) are unchanged by this record.

## Engineering consequences

Added to or refined in the [backlog](../product/backlog.csv):

| Row | Change |
|---|---|
| BL-641 | Done |
| BL-642 | Refined: nation from the pack list, `supported` check, A-93 declaration, division derived, nation change refused after go-live; delivers BL-303's jurisdiction settings |
| BL-643 | Refined: the four layers, override classes, no product default for jurisdiction-selected values, pack status, version transition rules, the architect's ADR |
| BL-647, BL-648, BL-649 | Refined from the SME-55 table; entry conditions from SME-54; BL-648 raised to P2 |
| BL-651 (new) | Remove England fallbacks: every jurisdiction-selected value resolves from the pack or fails closed, with a guard |
| BL-652 (new) | FOI deadlines use each Act's own working-day rule |

## Open points for the product owner

- **BL-555** (the interim provisioning guard, not yet built) should take the A-93 declaration and drop the product-owner override for nation (SME-57). Its row was not edited here.
- **BL-303** overlaps BL-642. BL-642 now delivers it, so BL-303 can be closed as a duplicate when BL-642 is planned.

---

# Second batch: values fixed in code (BL-635)

Roles taken: academic registrar (assessment, progression and module selection); head of disability services (adjustment delivery); information security lead (document uploads); data protection officer (retention and restriction deadlines); head of UKVI compliance, with the head of the doctoral college (work limits).

BL-635 asked, for each institutional policy value fixed in code, which of three things it becomes:
- **A, a catalogued setting:** a tenant-wide entry in the settings catalogue (BL-632), with this value as the product default;
- **B, its existing per-institution mechanism:** academic rules per programme, retention schedules, adjustment and delivery target configuration, or work limits, with the product default recorded and any required change stated;
- **C, a fixed product decision:** not configurable, with the reason.

Work may proceed on every decision before ratification. New checklist items are A-98 to A-100; A-2, A-33 and A-65 are amended.

## Sources consulted (second batch)

| Source | Version read | Used for |
|---|---|---|
| Code | Branch `phase-1-security-isolation` at `c77eccb`, clean working tree, read 2026-12-05. `apps/api/src/platform/progression/reassessment-at-ratification.ts` (lines 8 and 10); `governance/board-service.ts` (`#resitMarkCaps`, lines 883 to 900, and line 630); `assessment/mark-service.ts` (lines 620 to 640: the resit cap through `builtInDefault`, 40); `rules-engine/engine.ts` (`builtInDefault`, `#refusesBuiltInDefaults`, `getOptionalRule`, and `getTimetableClashPolicy` at line 463, which nothing calls); `timetabling/clash-detector.ts` (line 10); `module-selection/service.ts` (lines 1229 to 1235, 1518 to 1521, 1571 to 1576); `module-selection/repeat-requirements.ts` (lines 26 to 38); `progression/conferment-service.ts` (`PLANS_FOR_DECISION`); the `reassessment-plan-type-code` value set in `packages/db/migrations/0000_baseline.sql`; `adjustments/target-config.ts` (lines 24 to 30); `adjustments/adjustment-service.ts` line 642 and `delivery/delivery-service.ts` lines 280, 411 and 568 (the literal 72); `packages/documents/src/document-store.ts` (lines 57 to 66); `apps/api/src/app.ts` line 792 and `modules/wellbeing/src/app.ts` line 81 (multipart limit 20 MB); `routes/public-verification.ts` line 37 (15 MB); `infra/k8s/base/clamav.yaml` (`StreamMaxLength 20M`, `MaxFileSize 20M`, `AlertExceedsMax yes`, `AlertOLE2Macros yes`); `privacy/record-classes.ts`; `privacy/regulatory-holds.ts` (lines 35 to 39, 269 and 298); `support/employment-service.ts` (lines 35 to 38, 214 to 218); `status-cases/status-case-service.ts` (`STUDENT_REQUESTABLE`, line 71); `admissions/clearing-service.ts` line 163; `regulatory/ukvi-service.ts` lines 752 to 759; `packages/domain/src/settings-catalogue.ts`; `apps/api/test/settings-catalogue.test.ts` (lines 66 to 71) | All |
| Decision records | Phase 5 D-12, D-25, D-28, D-33, D-43 ([pre-review](../business-processes/pre-reviews/pre-review-institution-confirmations.md), F-3, F-4, F-10); [SME-1, SME-9, SME-10](sme-delegate-decisions-2026-11-23.md); [SME-21, SME-35](sme-delegate-decisions-2026-11-28.md); [ADR-030](ADR-030-malware-scanning-of-uploaded-documents.md); [ADR-040](ADR-040-processing-restrictions-enforced-where-data-leaves-or-an-outcome-takes-effect.md) decision 2; [ADR-043](ADR-043-process-variation-classes-and-pinned-process-versions.md) §2 and §3 (F1, F5); SME-58 (this record) | All |
| [BL-650 content review](../business-processes/delegate-reviews/review-bl-650-settings-text.md) | 2026-12-05 | Style of the catalogue text; UKVI Document 2 version 10/2026 para 7.5 (10 working days to report), as read there |
| Student-route work conditions: university and UKCISA guidance ([Manchester](https://www.studentsupport.manchester.ac.uk/immigration-and-visas/visas-and-applications/student-visa/working/working-during-your-studies/), [Edinburgh](https://registryservices.ed.ac.uk/immigration/working-in-the-uk/working-on-a-student-visa), [UKCISA](https://ukcisa.org.uk/information--advice/working/student-work)) | Search summaries read 2026-12-05. Term time: 20 hours a week at degree level or above, 10 hours below degree level; a week runs from Monday. The Immigration Rules text (Appendix Student) was not re-read | SME-66 |
| Studentship paid-work guidance: [UKRI training grant terms](https://www.ukri.org/publications/terms-and-conditions-for-training-funding/ukri-training-grants-standard-terms-and-conditions-of-training-grant) (October 2025 version named), and university pages applying them ([Sheffield](https://sheffield.ac.uk/rpi/pgr/scholarships/award-holders/information-ukri-scholarship-holders), [UCL](https://www.ucl.ac.uk/study/doctoral-school/funding/key-information-ukri-funded-students-ucl), [Warwick](https://warwick.ac.uk/services/dc/schols_fund/policy/annual/)) | Search summaries read 2026-12-05. About 6 hours a week is common for UKRI-funded students; Warwick recommends an annual average of no more than 12; others are stricter. UKRI's own text on hours was not retrieved | SME-66 |
| CMA182 (consumer protection law advice for HE providers, 31 May 2023); UK government open standards for sharing documents (ODF) | From knowledge, not re-read | SME-63, SME-67 |

## Summary (second batch)

| ID | Value | Decision | Kind |
|---|---|---|---|
| SME-59 | Resit mark cap 40 when no rule is set | **B.** Stays a programme academic rule. No silent 40: in production a missing cap gives no plan, and the student is listed for the board. In demo and test the built-in value is the programme's pass mark, never 40. A repeated stage has its own cap rule. A cap below the pass mark is refused | Product decision |
| SME-60 | Reassessment kind for a failed module (`referral`) | **A.** New setting `progression.reassessment.modulePlanType`, default Referral | Product decision |
| SME-61 | Clash policy and repeat-module rule defaults | **B.** Stay programme rules. These two selection rules keep their product default in every tenant, but the default is recorded and shown as the product default, never silent | Product decision |
| SME-62 | Overdue alert after 72 hours | **B.** Stays per target and per delivery flow; 72 hours is the product default in one place, shown on screen | Product decision; organisation fact (A-98) |
| SME-63 | Upload size 15 MB and file types | **C.** Fixed product values, tied to the malware scanner's limits and macro checks | Product decision |
| SME-64 | Rights-request retention 72 months | **B.** Stays in the retention schedule (SME-35); the screen shows each class's period and where it comes from | Product decision |
| SME-65 | DPO deadlines for held regulatory lines | **C.** Fixed; never later than the exchange's own statutory date; no fallback for an unlisted flow | Product decision |
| SME-66 | Work limits 20 and 6 hours a week | **B.** Stay in work limits. The Student-route limit may be lowered, never raised above 20 | Product decision; organisation fact (A-99) |
| SME-67 | Changes students may request (`STUDENT_REQUESTABLE`) | **A.** New setting `statusCase.studentRequestTypes`; withdrawal is always requestable | Product decision |
| SME-68 | Already catalogued, and other values found | Minimum cell size and leaver periods confirmed. Clearing next-day review fixed (C). Statutory clocks fixed (C). Others need no change | Product decision |

## SME-59: The resit mark cap when a programme has none

Decided by the AI SME delegate (role: academic registrar) on 2026-12-05, under the product owner's delegation. Ratifiable by: the academic standards committee.

- **Question.** BL-635 (`DEFAULT_RESIT_MARK_CAP = 40`); BL-180; pre-review F-3 and D-43.
- **Kind.** Product decision. The cap values are the institution's (A-2, A-33).
- **Decision (B: the `resit-mark-cap` academic rule, per programme, effective-dated).**
  1. **No silent fallback.** `#resitMarkCaps` in `board-service.ts` resolves the cap through `rules.builtInDefault`, as `mark-service.ts` already does. `DEFAULT_RESIT_MARK_CAP` is deleted.
  2. **Production, no rule.** Ratification still goes ahead: marks and decisions are locked. But no reassessment plan is created for that student's failed modules. Each is listed in the ratification result and on the board screen as "Resit mark cap not set for <programme>". This is the same exception list SME-21 set for the attempt limit (BL-181). Registry creates the plans once the rule is set.
  3. **Demo, development and test.** The built-in cap is the programme's resolved pass mark (`getPassMark`), not 40. That makes 40 for undergraduate and 50 for postgraduate taught, as in the starter set (SME-10). `mark-service.ts` line 633 changes the same way.
  4. **Never below the pass mark.** Approving a `resit-mark-cap` rule version below the programme's pass mark in force on its valid-from date is refused (422), with the reason. Such a cap makes the reassessment impossible to pass.
  5. **Repeated stage.** A new rule type `repeat-stage-mark-cap` (assessment domain) has the value `{ cap: number | null }`, where `null` means uncapped by decision. `repeat-stage` plans take their cap from it, not from the resit cap. With no rule:
     - in production, no repeat-stage plan is created and the student is listed, as in point 2;
     - in demo and test, the built-in value is `null` (uncapped), the SME-21 starter value.
- **Rationale and evidence.**
  - Today a missing rule caps every reassessment at 40 in production too (`board-service.ts` lines 896 and 897, and line 630 `?? DEFAULT_RESIT_MARK_CAP`). That is the silent product guess SME-9 forbids. It also makes a level 7 resit impossible to pass when the pass mark is 50 (F-3).
  - Listing rather than refusing ratification keeps every other student's results on time.
  - D-12 leaves the repeat-stage cap to the regulations, and SME-21's starter value is uncapped. One shared value cannot express both.
- **Options rejected.**
  - *A tenant setting for the cap:* caps differ by level and programme. The rules engine already holds them, effective-dated.
  - *Keep 40 as a production fallback with a warning:* contrary to SME-9, and wrong for level 7.
  - *Refuse the whole ratification:* holds every student's results for one configuration gap.
  - *Create the plan uncapped and flag it:* gives an outcome the regulations may not allow.
- **Configuration point.** The `resit-mark-cap` and new `repeat-stage-mark-cap` rules, per programme or tenant-wide. Both are in the starter rule set (BL-392): the resit cap at the pass mark, and the repeat-stage cap `null`.
- **What the institution confirms.** A-2 and A-33, amended: the repeat-stage cap is named, and a resit cap may not be below the pass mark.
- **Consequences.** BL-180 refined: it carries points 1 to 5. BL-181 shares the board exception list. BL-392 adds the repeat-stage cap to the starter set.

## SME-60: The kind of reassessment a failed module gets

Decided by the AI SME delegate (role: academic registrar) on 2026-12-05, under the product owner's delegation. Ratifiable by: the Academic Registrar.

- **Question.** BL-635 (`DEFAULT_MODULE_PLAN_TYPE = 'referral'`; its own comment says an institution may prefer resit without attendance); D-12.
- **Kind.** Product decision.
- **Decision (A).** Add the catalogued setting `progression.reassessment.modulePlanType`, a choice of `referral` or `resit-without-attendance`. The default is `referral`; the class is `institutional` (SME-58). `planReassessmentsAtRatification` reads it in place of the constant.
  - The other plan kinds are not offered. Repeat with attendance has fee and timetable consequences, so it must be a decision about the individual student. Deferral and repeat-stage are set by the board's decision.
- **Rationale and evidence.**
  - Both kinds are taken without attending the module again. The code treats them identically: they differ only in name (`conferment-service.ts` `PLANS_FOR_DECISION`; nothing else reads the code). The cap and the attempt limit come from academic rules (SME-59, SME-21).
  - So this is the institution's terminology, decided once for the whole institution. That makes it a tenant setting, not a programme rule.
  - D-12 recommends "referral" for undergraduate regulations in England.
- **Options rejected.**
  - *A programme rule:* it would fall under SME-9's refusal in production for what is only a name. It also adds a rule type for no difference in behaviour.
  - *Fixed `referral`:* some institutions' regulations call the same thing a resit.
- **Catalogue entry.** Section `assessment`. Text as in the implementation brief (BL-635):
  - label: "Kind of reassessment for a failed module";
  - setup decision: yes;
  - checklist item: A-33;
  - reference: "Phase 5 D-12; SME-60".
- **What the institution confirms.** A-33, amended to name the setting.
- **Consequences.** A new catalogue entry, read at ratification, with the catalogue test updated (BL-635).

## SME-61: Timetable clash policy and repeat-module rule when a programme sets none

Decided by the AI SME delegate (role: academic registrar, with the head of timetabling's view from D-25) on 2026-12-05, under the product owner's delegation. Ratifiable by: the Academic Registrar.

- **Question.** BL-635 (`DEFAULT_CLASH_POLICY`, `DEFAULT_REPEAT_RULE`). Both are used through `getOptionalRule(...) ?? default`, in production too, and the trace does not record that the default was used.
- **Kind.** Product decision.
- **Decision (B: the `timetable-clash-policy` and `repeat-module-requirement` programme rules).**
  - **The product defaults stay, in every tenant:**
    - clash policy: advisory, tolerance 0 minutes, online-asynchronous and drop-in activities not counted;
    - repeat rule: no cap on repeat credits, only failed optional modules may be replaced, repeat credits count towards the credit load, and a repeat year covers the failed modules.
  - **Not silent.** They are an exception to SME-9's refusal, limited to these two rule types.
    - The engine gains `productDefault(ctx, ruleType, ruleKey, value, trace)`. It records the source `product-default` in the trace and is never refused. A list in `engine.ts` permits only these two rule types, and a guard test fails if any other rule type calls it.
    - The selection proposal's validation messages and the programme rules screen say "Product default: not set in your regulations".
  - **Dead code goes.** `RulesEngine.getTimetableClashPolicy` (unused; a second default) is removed.
  - **Activity types are checked.** `excludeActivityTypes` is validated against the activity-type value set when a rule is written.
  - **Starter rule set.** The starter set (BL-392) gains both rules with these values. Applying it records them as the institution's own versioned rules.
- **Rationale and evidence.**
  - SME-9 exists because a guessed pass mark or boundary silently decides a result. These two decide no result.
    - An advisory clash only warns.
    - The repeat rule only adds to a proposal the modules the board already required (`service.ts` line 1572: "the board's decision is the authority"), and staff approve the proposal.
  - Refusing in production would stop repeating students from choosing modules at all.
  - D-25 recommends exactly these clash values. The repeat defaults are the narrowest reading of a board's repeat decision: passed credit carries, and compulsory modules are repeated.
- **Options rejected.**
  - *Refuse in production as SME-9:* blocks module selection for repeating students over a non-outcome rule.
  - *Tenant settings:* both vary by programme (D-25: blocking for programmes with fixed timetables), and the rules engine already gives programme-over-tenant resolution.
  - *Keep the silent default:* staff cannot tell an institution's rule from the product's.
- **What the institution confirms.** A-65 (clash), amended. A-100 (repeat rule), new.
- **Consequences.** A new backlog line (selection rules' product defaults made visible). BL-392 refined.

## SME-62: When an unfulfilled adjustment or delivery instruction is overdue

Decided by the AI SME delegate (role: head of disability services) on 2026-12-05, under the product owner's delegation. Ratifiable by: the head of disability services, for adjustments; each flow's owner, for delivery flows.

- **Question.** BL-635 (`DEFAULT_ALERT_AFTER_HOURS = 72`).
- **Kind.** Product decision. Who fulfils each target and how fast is an organisation fact (A-98).
- **Decision (B: per adjustment target in `adjustment_target_config`, per delivery flow in delivery configuration).**
  - **The default stays 72 hours,** with the existing range of 1 to 8760.
  - **One constant.** The literal `72` in `adjustment-service.ts` line 642 and `delivery-service.ts` lines 280, 411 and 568 is replaced by one shared constant, so the two cannot drift apart.
  - **Shown on screen.** Where a target or flow has no institution value (`isDefault`), the Adjustment tasks and Delivery tasks screens say "Product default: 72 hours", with this rationale. The default fulfilment modes (VLE connected, attendance manual, exams by file) are shown the same way.
- **Rationale and evidence.**
  - Three calendar days lets a weekday instruction be done within about one to two working days, even across a weekend.
  - An adjustment that misses an assessment harms the student (Equality Act 2010 s.20 duty), so the alert must come well before most assessment dates.
  - Per-target configuration already exists and is audited (`routes/adjustments.ts` line 484). A tenant-wide setting would duplicate it.
- **Options rejected.**
  - *A catalogued tenant setting:* duplicates the per-target value.
  - *A working-day count:* better in principle, but a mechanism change with no evidence it is needed yet.
  - *A fixed value:* exam teams and VLE teams work to different service levels.
- **What the institution confirms.** A-98 (new).
- **Consequences.** A new backlog line (one constant; the default shown on both screens).

## SME-63: Document upload size and file types

Decided by the AI SME delegate (role: information security lead) on 2026-12-05, under the product owner's delegation. Ratifiable by: the information security lead.

- **Question.** BL-635 (`DEFAULT_MAX_BYTES` 15 MB, `DEFAULT_ALLOWED_MIME_TYPES`: PDF, PNG, JPEG, DOC, DOCX).
- **Kind.** Product decision.
- **Decision (C: fixed product values, the same for core and wellbeing stores; not a tenant setting).**
  - **The limits change only in a product release.** The release must change the scanner configuration and the request limits together.
  - **A guard test asserts the ordering of the limits:**
    - `DEFAULT_MAX_BYTES` is no more than the multipart `fileSize` limit in `apps/api/src/app.ts` and `modules/wellbeing/src/app.ts`;
    - that limit is no more than ClamAV's `StreamMaxLength` and `MaxFileSize` in `infra/k8s/base/clamav.yaml`;
    - the public-verification PDF limit (`routes/public-verification.ts` line 37) imports `DEFAULT_MAX_BYTES` rather than repeating it.
  - **Students are told before they upload.** Every upload field in the portal and admin states the size limit and the accepted types before the file is chosen, tied to the field with `aria-describedby`. Today none does.
- **Rationale and evidence.**
  - The type list is the set the scanner can judge. ClamAV flags macros only in OLE2 (`AlertOLE2Macros yes`), and the DOCX case is checked by BL-394. Allowing another type (for example ODT, which can carry macros the scanner does not flag, or archives) would bypass SME-1 and ADR-030.
  - The size limit sits below the scanner's 20 MB stream limit, so every accepted file is scanned whole (`AlertExceedsMax yes` would otherwise refuse it).
  - Both values are security controls (ADR-043 §3). An institution's need for another format is met by A-5's alternative route.
- **Options rejected.**
  - *A tenant setting:* lets one tenant switch off a platform security control.
  - *A setting that may only narrow the list:* no institution has asked for it, and it adds a test surface.
  - *Accept ODT under open-standards policy:* not until the scanner can detect ODF macros. Students can save as PDF.
- **What the institution confirms.** Nothing new. A-4 (risk acceptance) and A-5 (alternative route) stand.
- **Consequences.** A new backlog line (the guard test and upload-field instructions), alongside BL-348 and BL-394.

## SME-64: How long a rights-request case is kept when no schedule is set

Decided by the AI SME delegate (role: data protection officer) on 2026-12-05, under the product owner's delegation. Ratifiable by: the DPO.

- **Question.** BL-635 (the 72-month fallback for the `rights-request` record class).
- **Kind.** Product decision. The institution's own period is A-40.
- **Decision (B: the institution's retention schedule for the class).**
  - **SME-35 stands:** a closed case is kept 72 months, and a schedule overrides it.
  - **The other classes keep no product default:** student, finance, research and award records are kept until a schedule exists (A-38).
  - **Shown on screen.** The Retention tab (Rights requests page) shows each record class with its period in force and its source: "Your schedule", "Product default (6 years after closure)" or "Not set: kept until a schedule is created". Today the source is in the sweep's API response only (`routes/admin-retention.ts` line 31).
- **Rationale and evidence.**
  - 6 years covers the limitation period for a claim (SME-35).
  - The rights-request class is the only one where a product period is safe. The case evidences the institution's own compliance and holds little personal data beyond it.
  - The retention schedule already gives each class its own audited period. A tenant setting would be a second place for the same fact.
- **Options rejected.**
  - *A catalogued setting:* duplicates the schedule.
  - *No default:* rights-request cases would be kept for ever, against storage limitation.
- **What the institution confirms.** A-40 (unchanged).
- **Consequences.** A new backlog line (each class's period and source shown on the Retention tab).

## SME-65: The DPO's deadline to release a held regulatory line

Decided by the AI SME delegate (role: data protection officer, with the head of UKVI compliance) on 2026-12-05, under the product owner's delegation. Ratifiable by: the DPO.

- **Question.** BL-635 scan (`HELD_LINE_DUE_WORKING_DAYS`: UKVI 10, SLC 5, UCAS 5, HESA 10, collections 10 working days; ADR-040 2.1).
- **Kind.** Product decision.
- **Decision (C: fixed, not configurable).**
  - **The values stay.**
  - **Never later than the statutory date.** Where the held exchange records its own statutory due date (for example a UKVI report's due-by date), the DPO deadline is the earlier of that date and the table value. ADR-040 2.1 says the deadline is "the exchange's own statutory due date". Counting from the moment of holding can fall after the real UKVI date.
  - **No fallback for an unlisted flow.** The fallbacks `?? 10` and `?? 5` (lines 269 and 298) are removed. A test asserts that every releasable regulator and return flow has an entry, so a new flow cannot silently get one.
  - **Returns.** These take the collection's submission deadline once BL-614 is built.
- **Rationale and evidence.**
  - UKVI's 10 working days is statutory (Document 2, para 7.5). ADR-043 §3 F5 forbids lengthening a statutory clock.
  - SLC and UCAS set no statutory date, so 5 working days is "the next batch". Shortening it helps nobody: the deadline only puts the item in the DPO's queue, and the DPO may act sooner.
  - These are restriction safeguards, not institutional policy.
- **Options rejected.**
  - *A setting that may only shorten:* no benefit, and it adds a test surface.
  - *A setting that may lengthen:* breaks F5.
- **What the institution confirms.** Nothing new.
- **Consequences.** A new backlog line (earlier-of rule and no fallback). BL-614 is unchanged.

## SME-66: Working-hour limits for Student-route students and funded research students

Decided by the AI SME delegate (role: head of UKVI compliance, with the head of the doctoral college) on 2026-12-05, under the product owner's delegation. Ratifiable by: the head of UKVI compliance (Student route); the head of the doctoral college (studentship).

- **Question.** BL-635 scan (`WORK_LIMIT_DEFAULTS`: 20 and 6 hours a week; per-tenant override in `work_limit_rules`, range 0 to 168).
- **Kind.** Product decision. The institution's own policy is A-99.
- **Decision (B: `work_limit_rules`).**
  - **Student-route term-time limit.** Default 20 hours a week. The allowed range becomes 0 to 20.
    - An institution may set a lower limit as employer policy for its own posts. It may not set a higher one: the limit is the visa condition.
    - The warning applies 10 hours to a student whose CAS records a course below degree level, whatever the setting.
  - **Studentship limit.** Default 6 hours a week, range 0 to 168. The screen keeps "starting value: confirm against your policy" and adds the rationale.
  - **No catalogue entries.** Both stay in `work_limit_rules`, which already has its screen and audit.
- **Rationale and evidence.**
  - Student-route students may work up to 20 hours a week in term time at degree level and 10 below it (university and UKCISA guidance, read 2026-12-05). A higher institution value would tell staff that a breach of a visa condition is acceptable, which puts the sponsor licence at risk.
  - Studentship limits differ by funder and institution: about 6 hours for UKRI-funded students, an annual average of 12 at Warwick, and stricter elsewhere. So 6 is a starting value only, and the check only warns.
- **Options rejected.**
  - *A fixed 20 with no lower value:* institutions may legitimately be stricter for their own posts.
  - *A catalogued setting:* duplicates `work_limit_rules`.
  - *Keep 0 to 168 for the visa limit:* allows a value that contradicts the visa condition.
- **What the institution confirms.** A-99 (new).
- **Consequences.** A new backlog line (the ceiling of 20 and the below-degree limit of 10).

## SME-67: Which status changes a student may request

Decided by the AI SME delegate (role: academic registrar, with a consumer-law view of CMA182) on 2026-12-05, under the product owner's delegation. Ratifiable by: the Academic Registrar.

- **Question.** BL-635 scan; pre-review F-10; BL-187 (`STUDENT_REQUESTABLE`: interruption, return, withdrawal, transfer).
- **Kind.** Product decision.
- **Decision (A).** Add the catalogued setting `statusCase.studentRequestTypes`, a choice-list of `interruption`, `return` and `transfer` (minimum 0 items). The default is all three; the class is `institutional`.
  - **Withdrawal is always requestable.** It is not in the list and cannot be switched off.
  - **Enforcement.** The status-case service refuses a student request for a type not in the list. The portal offers only the listed types. Staff may still start any type.
- **Rationale and evidence.**
  - Some institutions route interruption or transfer through a tutor first (D-2), so the list varies.
  - A student can always end their contract. Refusing a self-service withdrawal only delays the recorded date, which drives fee liability, SLC and UKVI reporting (CMA182 on fair terms and the student's right to leave; from knowledge).
- **Options rejected.**
  - *A list including withdrawal:* lets an institution remove the student's route to leave.
  - *Fixed list:* F-10 found a real institutional difference.
- **Catalogue entry.** Section `status-changes`. Text in the implementation brief:
  - checklist item: none;
  - reference: "Phase 2 D-2; SME-67".
- **What the institution confirms.** Nothing new; part of the status-case setup (A-49).
- **Consequences.** BL-187 is decided and refined.

## SME-68: Values already catalogued, and other values found in code

Decided by the AI SME delegate (role: academic registrar and data protection officer) on 2026-12-05, under the product owner's delegation. Ratifiable by: the product owner.

- **Question.** BL-635's remaining examples, and a scan of `apps/api/src`, `modules/*/src` and `packages/domain/src` for other institutional values fixed in code. Infrastructure values (event stream age, back-off, time-outs, page sizes) are excluded.
- **Kind.** Product decision.
- **Decision.**
  - **Confirmed as catalogued, no change:**
    - `privacy.aggregate.minimumCellSize` (5; A-92);
    - `access.graceDays.withdrawn` and `access.graceDays.graduated` (90; A-61);
    - `access.afterCaseClosedDays` (30; A-61).
    - All are read through the catalogue (`aggregates.ts` line 16, `access.ts` lines 224 and 233). `settings-catalogue.test.ts` lines 66 to 71 holds the code constants equal to the catalogue defaults.
  - **Clearing next-day review, due 1 working day after a fast-path offer** (`clearing-service.ts` line 163). **C, fixed.** It is the safeguard that replaces the separation of duties on the Clearing fast path (Phase 2 D-13). Under ADR-043 §3 a separation-of-duties safeguard is never configurable.
  - **Statutory clocks.** **C, fixed;** already decided:
    - FOI 20 working days (`foi-service.ts` line 84; `pack-fixed`, SME-58);
    - the rights-request extension of 2 months (`rights-request-service.ts` line 386; UK GDPR Art. 12(3));
    - the UKVI non-enrolment report of 10 working days (`non-registration-service.ts` line 327).
  - **Already conformant, no change:**
    - the UKVI attendance threshold of 10 goes through `getRuleOrDefault`, so it is refused in production (`ukvi-service.ts` lines 752 to 759);
    - with no late-penalty rule there is no penalty (`mark-service.ts` lines 562 to 566). That applies no sanction, rather than guessing one.
  - **Not policy:** the graduation ceremony guest limit (`guestLimit ?? 2`, `graduation-service.ts` line 69) is a default for a field staff fill in when creating each ceremony.
- **Rationale and evidence.** As cited. No other tenant-wide policy value fixed in code was found.
- **Consequences.** None beyond SME-67.

## Adoption checklist (second batch)

Added to the [institution adoption checklist](../product/institution-adoption-checklist.md) as A-98 to A-100. A-2, A-33 and A-65 are amended.

| ID | Institution supplies | Safe default until then |
|---|---|---|
| A-98 | For each adjustment target and delivery flow: who fulfils it, the mode, and after how many hours an unfulfilled instruction is overdue; the team mailbox | VLE connected, attendance manual, exams by file; overdue after 72 hours; queue only, no mailbox |
| A-99 | Its own working-hour limits: any Student-route limit stricter than the visa condition, and its studentship paid-work limit from funders' terms and its own policy | 20 hours a week (10 below degree level), never higher; studentship 6 hours a week; warnings only |
| A-100 | For each programme's regulations: what a repeat year covers, whether failed optional modules may be replaced, any cap on repeat credits, and whether repeat credits count towards the load | The product default, shown as such: failed modules only; optional replaceable; no cap; counted |
| A-2, A-33 (amended) | The repeat-stage cap, and the setting for the reassessment kind; a resit cap may not be below the pass mark | Production: no plan, student listed for the board |
| A-65 (amended) | The clash tolerance and the activity types not counted | Advisory, 0 minutes, online-asynchronous and drop-in not counted, shown as the product default |

## Engineering consequences (second batch)

Backlog-ready lines are in the hand-back to the caller; the backlog was not edited. In summary:
- BL-180 is refined (SME-59).
- BL-187 is decided (SME-67).
- BL-392 is refined (SME-59, SME-61).
- BL-635 is decided. It builds the two catalogue entries (SME-60, SME-67), and is done when they and the lines below are built or raised.
- Six new lines: selection-rule product defaults made visible; one overdue constant shown on screen; upload limits guard and field instructions; retention source shown; held-line deadline earlier-of rule; and the work-limit ceiling.
