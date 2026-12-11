# SME Delegate Decisions, 2026-12-11

> Status: Decided (2026-12-11); open to ratification
> Date: 2026-12-11
> Context: BL-281, from the BP-06 pre-review (G7) and delegate review (G7, N06-2, condition C6: "Its qualification must be valid for the programme and the outcome"): which qualification may be conferred on a research completion. Separation of duties and the conferment authority are already decided ([SME-23](sme-delegate-decisions-2026-11-28.md#sme-23-who-confers-awards)) and are not revisited.
> Made by: the AI SME delegate (`~/.claude/agents/sme-decision-maker.md`), under the product owner's delegation. No named person has approved, signed off or confirmed anything in this record. Each decision names the role that may ratify or overturn it.
> Numbering: SME-69, continuing [SME-68](sme-delegate-decisions-2026-12-05.md).

Roles taken: UK HE academic registrar; head of a doctoral college (research degree regulations and quality).

Work may proceed before ratification. New checklist item: A-101.

## Sources consulted

| Source | Version read | Used for |
|---|---|---|
| Code | Branch `phase-1-security-isolation`, working tree, 2026-12-11: `apps/api/src/platform/pgr/completion-service.ts` (`COMPLETABLE_OUTCOMES` line 24; `openCompletionCase` checks the outcome and corrections; `conferAward` passes `input.qualificationCode` through unchecked); `apps/api/src/platform/progression/award-service.ts` (`conferResearchAward` from line 299 writes `qualificationCode` as given, `classificationCode: 'pass'`); `packages/db/src/schema/catalogue.ts` (`programme.qualificationTypeCode`, `programme.fheqLevel`, no award mapping); `packages/db/src/schema/value-sets.ts` (`value_set_member.source_metadata` jsonb, already used for member attributes by `case-deadline-service.ts` and `right-to-study-service.ts`); `apps/api/src/platform/value-sets/service.ts` (tenant extension members are written with no `source_metadata`); `packages/db/migrations/0000_baseline.sql` (`hesa-qualification-type` "key subset": `100` covers every research doctorate; no research master's code); `packages/demo-data/src/scenarios/pgr-lifecycle.ts` (PGR programme at `fheqLevel: 8`, award `'PhD'`) | All |
| QAA, [Characteristics Statement: Doctoral Degree](https://www.qaa.ac.uk/docs/qaa/quality-code/doctoral-degree-characteristics-statement-2020.pdf) | September 2020 edition (search summary read 2026-12-11): doctorates, including professional and practice-based doctorates, at FHEQ level 8 / SCQF 12; research master's (MPhil, MRes) out of scope except within a doctoral programme | Members and levels |
| OfS, [Sector-recognised standards](https://www.officeforstudents.org.uk/media/6813/sector-recognised-standards.pdf) | Current version (search summary read 2026-12-11): research master's degrees (MRes, MPhil) at level 7, not typically credit rated | Members and levels |
| QAA, Frameworks for Higher Education Qualifications of UK Degree-Awarding Bodies, second edition | February 2024 (as read for SME-55): FHEQ levels 4 to 8; FQHEIS tied to SCQF 7 to 12 | `scqfLevel` attribute |
| University regulations naming an MPhil as an outcome of a PhD examination (for example [Nottingham Trent](https://www.ntu.ac.uk/about-us/teaching/academic-development-and-quality/quality-management/quality-handbook/section-4-postgraduate-taught-and-research-awards-requirements)) | Search summary read 2026-12-11 | Lower award |

## Summary

| ID | Question | Decision | Kind |
|---|---|---|---|
| SME-69 | Which qualification may be conferred on a research completion | The qualification is the programme's configured research award, from a new platform value set `award-qualification-code` whose members carry FHEQ level and route. It must be active, of route `research`, and at the programme's FHEQ level; the outcome must still be a completable pass. Anything missing refuses. A lower award (for example MPhil on a PhD) is refused until a new outcome is built (backlog) | Product decision; organisation fact (A-101) |

## SME-69: Which qualification may be conferred on a research completion

Decided by the AI SME delegate (role: UK HE academic registrar, with the head of a doctoral college) on 2026-12-11, under the product owner's delegation. Ratifiable by: PGR Director (the delegate review's named checker for C6), or the Academic Registrar.

- **Question.** BL-281; pre-review G7 ("derive or validate the qualification from the programme and the outcome"); delegate review C6 and N06-2. Today `CompletionService.conferAward` accepts any text as `qualificationCode`, so a PhD candidate could be given an EdD, or an MPhil candidate a PhD.
- **Kind.** Product decision. Which research awards an institution makes, and which programme leads to which award, is an organisation fact (A-101).
- **Decision.**
  1. **Value set.** Add platform value set `award-qualification-code` (source `srs-internal`, `isExtensible: true`, `allowsTenantHide: true`), with field mappings `award.qualification_code` and `programme.research_award_qualification_code`. Each member's `source_metadata` carries `fheqLevel` (7 or 8), `scqfLevel` (11 or 12) and `route` (`research`; `taught` reserved for the taught follow-up). Seeded members (code, label, FHEQ, SCQF):
     - `phd` PhD, 8, 12; `dphil` DPhil, 8, 12; `md-res` MD (Res), 8, 12; `edd` EdD, 8, 12; `dba` DBA, 8, 12; `dclinpsy` DClinPsy, 8, 12; `engd` EngD, 8, 12; `dprof` DProf, 8, 12;
     - `mphil` MPhil, 7, 11; `mres` MRes, 7, 11; `msc-res` MSc by Research, 7, 11; `ma-res` MA by Research, 7, 11.
     - Higher doctorates (DSc, DLitt, LLD) are not seeded: they are not conferred on a candidature completion.
  2. **Programme mapping.** The programme (bitemporal, so each cohort keeps its regulations) gains a nullable `researchAwardQualificationCode`. Saving a value is refused unless it is a selectable member of route `research` and the programme's `fheqLevel` equals the member's `fheqLevel`. How it is stored (column or programme rule) is for engineering; the policy is one named research award per programme version.
  3. **Conferral.** The conferred qualification is taken from the programme version in effect for the enrolment at conferral. `qualificationCode` in the request becomes optional; if supplied, it must equal the programme's. `conferResearchAward` refuses (422, `ValidationError`, with a reason code) when:
     - the enrolment has no programme (`research-award-no-programme`);
     - the programme has no `researchAwardQualificationCode` (`research-award-not-configured`);
     - the code is not a currently selectable member for the tenant (inactive, retired or hidden), or its `route` is not `research` (`research-award-invalid-qualification`);
     - the member has no `fheqLevel`, the programme has no `fheqLevel`, or the two differ (`research-award-level-mismatch`);
     - a supplied `qualificationCode` differs from the programme's (`research-award-qualification-mismatch`);
     - the examination case's latest ratified outcome is not `pass`, `pass-minor-corrections` or `pass-major-corrections` (`research-award-outcome-not-completable`). This repeats the check `openCompletionCase` makes, because a later outcome can be recorded after the case opens.
  4. **Tenant extension.** An institution may add its own research qualifications (for example a named professional doctorate) to the set. A tenant member is usable for conferral only if it carries `fheqLevel` and `route`; until the value-set service lets tenants set those attributes, tenant members have none and are refused by rule 3.
  5. **Lower award.** Not added now. A lower award (MPhil or a research master's on a doctoral candidature) is refused by the level rule until a new examination outcome is built (backlog line below). The SRS cannot record that award until then; the case waits at its ratified outcome.
- **Rationale and evidence.**
  - A programme is approved to lead to a named award; its programme specification names it. So the programme, not the person conferring, is the source of the qualification. This closes G7 without relying on the conferrer's care, and complements SME-23's separation of duties.
  - The level check is a second, cheap guard against a wrongly configured programme (an MPhil award on a level-8 programme). Levels follow the QAA doctoral statement and the OfS standards.
  - `hesa-qualification-type` cannot do the job: code `100` covers every doctorate and there is no research master's code.
  - `source_metadata` attributes are an established pattern in this codebase, so no schema change is needed for the value set itself.
  - Every missing fact refuses, because a wrong qualification on an append-only award and a signed certificate is costly to undo; a refused conferral costs a configuration step.
  - The lower-award outcome needs more than a code: the examiners' recommendation must name the lower qualification, the programme must list the lower awards it permits, and corrections may apply. That is examination design, larger than BL-281 (size S).
- **Options rejected.**
  - *Value set plus level match only, no programme mapping:* still lets an EdD be conferred on a PhD programme (both level 8).
  - *Free text with a warning:* does not meet C6.
  - *Derive from `qualificationTypeCode`:* the HESA code does not distinguish PhD from EdD or MPhil from MRes.
  - *Fall back to `phd` when the programme is not configured:* guesses an institution fact.
  - *Add the lower-award outcome now:* too large for BL-281; it should be designed with examiners' recommendations.
- **Configuration point.** The programme's research award (programme maintenance, audited, bitemporal); the institution's additions to and hiding of `award-qualification-code` members. Neither may bypass the level or route rules.
- **Safe default and adoption checklist.** No programme has a research award configured, so no research award can be conferred until A-101 is supplied. Demo data configures its own PGR programme (`phd`).
- **Consequences (backlog-ready lines, returned to the caller; the backlog was not edited).**
  - BL-281 (refined): seed `award-qualification-code`; add `programme.researchAwardQualificationCode` with its save-time check; apply the six refusals in `conferResearchAward`; make `qualificationCode` optional in the conferral request; update `pgr-completion.int.test.ts` and the `pgr-lifecycle` demo scenario to `phd`. Defect, PGR, P1, S.
  - New: research award on the programme screen in admin (picker from the value set, filtered to `route = research` and the programme's level). Feature, Catalogue / admin UI, P2, S.
  - New: tenant value-set extensions may carry the attributes a set declares (here `fheqLevel`, `scqfLevel`, `route`), validated against a per-set attribute schema. Feature, Value sets, P2, S.
  - New: examination outcome "award of a lower degree", naming the lower qualification, checked against a programme list of permitted lower research awards at a lower FHEQ level, with corrections allowed. Feature, PGR, P2, M.
  - New: taught awards use `award-qualification-code` with `route = taught` (replaces free-text `BSc`, `MEng`), with the programme's named award checked at conferment. Feature, Progression, P3, M.
- **Ratification.** Work may proceed before ratification.

## Adoption checklist

Added to the [institution adoption checklist](../product/institution-adoption-checklist.md) as A-101.

| ID | Institution supplies | Safe default until then |
|---|---|---|
| A-101 | For each research programme (and each version in force for current candidates), the research award it leads to under its regulations; any research qualifications it awards that are not seeded, with their FHEQ level; the seeded ones it does not award, to hide | No programme has a research award, so no research award can be conferred |
