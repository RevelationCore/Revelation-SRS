# SME Delegate Decisions, 2026-12-05

> Status: Decided (2026-12-05); open to ratification
> Date: 2026-12-05
> Context: BL-641, from the configuration and process visibility review of 2026-12-05: which UK nations the product supports, when, and what an institution's jurisdiction selects. Gates BL-642, BL-643 and BL-647 to BL-649.
> Made by: the AI SME delegate (`~/.claude/agents/sme-decision-maker.md`), under the product owner's delegation. No named person has approved, signed off or confirmed anything in this record. Each decision names the role that may ratify or overturn it.
> Numbering: SME-54 to SME-58, continuing [SME-53](sme-delegate-decisions-2026-12-01.md).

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
