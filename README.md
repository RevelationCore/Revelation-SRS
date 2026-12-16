# Revelation SRS

An open source Student Records System for UK Higher Education.

> **Status**: Alpha — the implemented application is being reconciled with the reviewed UK HE business-process and target data models. See [Current Capabilities](docs/product/current-capabilities.md).

[![AGPL v3](https://img.shields.io/badge/licence-AGPL--v3-blue.svg)](LICENSE)
[![Contributor Covenant](https://img.shields.io/badge/Contributor%20Covenant-2.1-4baaaa.svg)](CODE_OF_CONDUCT.md)

---

## What is Revelation SRS?

Revelation SRS is a fully open source Student Information System designed specifically for the UK HE sector. It provides institutions with a standards-aligned, adaptable alternative to proprietary SRS platforms, built from the ground up on the [Revelation Student Records Enterprise Reference Model](docs/reference/revelation-student-records-reference-model.md) — a published reference architecture covering 33 systems and actors and 69 integration flows across the UK HE enterprise.

### Key characteristics

- **UK HE-native** — domain model, terminology, regulatory obligations (HESA, UCAS, SLC, UKVI, OfS), and workflow design follow UK HE conventions throughout.
- **Pluggable architecture** — external systems and SRS modules integrate through a versioned, event-driven integration layer. Institutions substitute their own VLE, Finance, HR, or other systems without modifying core code.
- **Bitemporal foundations** — implemented core records use valid-time and transaction-time history; the reviewed target model identifies additional entities that require the same treatment.
- **Workflow platform** — durable workflow definitions, tasks and gateways are implemented; several reviewed domain processes still require decomposition or migration from service-driven behaviour.
- **Feature-flagged process variation** — tenant administrators can enable modules, process variants, workflow steps, communications, and staged rollouts without forking the core platform.
- **Environment promotion** — the same release artefacts can move through test, UAT, pre-production, and production with isolated data, secrets, integrations, and feature flag state.
- **Multi-tenant** — a single deployment serves multiple institutions with complete database-layer data isolation.
- **AGPL v3** — modifications made available over a network must be published under the same licence, keeping the ecosystem open.

---

## Documentation

| Document | Description |
|---|---|
| [Documentation Home](docs/README.md) | Collaborator-oriented guide to the current documentation set |
| [Core Principles](docs/core-principles.md) | 23 non-negotiable principles governing design, development, and operation |
| [Current Capabilities](docs/product/current-capabilities.md) | Authoritative implemented, partial and proposed capability status |
| [Academic Journey Gap-Closure Plan](docs/product/academic-journey-gap-closure-plan.md) | The five delivered phases that brought all 49 academic-journey processes into the app |
| [Academic Journeys](docs/product/academic-journeys/README.md) | Forty proposed end-to-end stories (AJ-01 to AJ-40) told through shared fictional students and staff, with weekly timelines and acceptance cases |
| [Academic Journey Narrative Catalogue](docs/product/academic-journey-narrative-catalogue.md) | The catalogue behind the journeys, with reference-model coverage and the interaction-discovery register |
| [Domain Glossary](docs/domain-glossary.md) | Authoritative definitions of all UK HE domain terms used in the system |
| **Requirements** | |
| [Functional Requirements](docs/requirements/functional-requirements.md) | 140+ testable requirements traced to reference model flows |
| [P0 Business Process Requirements](docs/requirements/business-process-p0-functional-requirements.md) | Detailed controls derived from the UK HE process library |
| [Non-Functional Requirements](docs/requirements/non-functional-requirements.md) | Performance, security, accessibility, privacy, and compliance requirements |
| [Actor Catalogue](docs/requirements/actor-catalogue.md) | Human and system actors; RBAC role hierarchy |
| [Workflow Catalogue](docs/requirements/workflow-catalogue.md) | 12 fully specified business process workflows with state machines |
| [UK HE Business Process Library](docs/business-processes/README.md) | Evidence-based, UK-wide processes across actors and systems, including national variations |
| [Data Subject Register](docs/requirements/data-subject-register.md) | Personal data categories, lawful basis, sensitivity, and retention |
| **Architecture** | |
| [System Architecture](docs/architecture/system-architecture.md) | Component diagram, modular monolith design, repository structure |
| [Data Model](docs/architecture/data-model.md) | Entity model, bitemporal schema pattern, multi-tenancy via RLS |
| [Business Process Data-Model Delta](docs/architecture/business-process-data-model-delta.md) | BPR-D01–D19 assessment against logical and implemented schemas |
| [Business Process Target Data Model](docs/architecture/business-process-target-data-model.md) | Proposed aggregates and ER relationships |
| [Business Process Data Migration Plan](docs/architecture/business-process-data-migration-plan.md) | Historical migration plan, now the procedure for re-squashing the core migrations |
| [Integration Layer](docs/architecture/integration-layer.md) | Event bus topology, REST API gateway, file exchange framework, plugin registry |
| [Domain Events](docs/architecture/domain-events.md) | Event taxonomy: the 68 published events, internal events and the backlog |
| [Integration Contract Catalogue](docs/architecture/integration-contract-catalogue.md) | Named contracts for all 69 reference model flows with failure handling and replay |
| [Event Coverage Matrix](docs/architecture/event-coverage-matrix.md) | Every entity/operation mapped to its domain event or no-event rationale |
| [Workflow Traceability Matrix](docs/architecture/workflow-traceability-matrix.md) | W001–W012 mapped to entities, events, contracts, and audit obligations |
| [API Resource Catalogue](docs/architecture/api-resource-catalogue.md) | All entities mapped to REST resource class, endpoints, and permissions |
| [Data Subject Coverage Matrix](docs/architecture/data-subject-coverage-matrix.md) | Data model reconciled against data subject register |
| [API Standards](docs/architecture/api-standards.md) | URL conventions, RFC 7807 errors, cursor pagination, OpenAPI toolchain |
| [Security Architecture](docs/architecture/security-architecture.md) | Keycloak multi-realm, RBAC, RLS, auth flows, secrets management |
| [Configuration Rules Framework](docs/architecture/configuration-rules-framework.md) | Institutional business rules stored as bitemporal, versioned configuration |
| [Workflow Engine Integration](docs/architecture/workflow-engine-integration.md) | Temporal integration: workflow patterns, human tasks, audit bridge |
| [Deployment Architecture](docs/architecture/deployment-architecture.md) | Docker Compose (local + single institution), Kubernetes (multi-institution) |
| **Reference Model** | |
| [Reference Model Article](docs/reference/revelation-student-records-reference-model.md) | The Revelation Student Records Enterprise Reference Model (v3.0) |
| [Reference Model JSON](docs/reference/revelation-student-records-enterprise-reference-model-3.0.json) | Full model JSON (33 systems, 69 flows) |
| **Decisions** | |
| [Technology Stack](docs/decisions/technology-stack.md) | Complete stack summary with licence and ADR references |
| [ADR Index](#architecture-decision-records) | All architecture decision records |
| [Gap-closure decisions](docs/decisions/phase-5-gap-closure-decisions.md) | Decision records for each delivery phase ([1](docs/decisions/phase-1-gap-closure-decisions.md), [2](docs/decisions/phase-2-gap-closure-decisions.md), [3](docs/decisions/phase-3-gap-closure-decisions.md), [4](docs/decisions/phase-4-gap-closure-decisions.md), [5](docs/decisions/phase-5-gap-closure-decisions.md)) |
| [SME delegate decisions](docs/decisions/sme-delegate-decisions-2026-11-23.md) | Policy defaults decided by the AI SME delegate on 2026-11-23 (ADR-030, ADR-031, ADR-033, built-in rule defaults), open to ratification |
| [Institution adoption checklist](docs/product/institution-adoption-checklist.md) | What an adopting institution must supply before go-live, and the safe default until then |

---

## Technology Stack

All components are open source and free to use under this project's licence.

| Concern | Technology |
|---|---|
| Language / runtime | TypeScript + Node.js 22 LTS |
| API framework | Fastify |
| Database | PostgreSQL 16 + Drizzle ORM |
| Message broker | NATS JetStream |
| Workflow engine | Temporal |
| Identity provider | Keycloak (Quarkus) |
| Frontend | React 18 + Vite + Radix UI + Tailwind CSS |
| Observability | OpenTelemetry + Prometheus + Grafana + Loki |
| Testing | Vitest + Testcontainers + Playwright + axe-core |
| CI/CD | GitHub Actions |

Full rationale: [docs/decisions/technology-stack.md](docs/decisions/technology-stack.md)

---

## Project Status

Revelation SRS has substantial implemented foundations, services, integrations and user interfaces, but it is not represented as production-complete. All 49 academic-journey processes, from application to graduation, can be carried out in the app; six of them reach their external party (UCAS, SMS, Finance, IAM, timetabling) by manual file or an in-repo simulator until live links are agreed. Subject-matter-expert and independent reviews of the processes have been submitted and await reviewer nomination, so no process page is yet approved.

| Current classification | Position |
|---|---|
| Implemented baseline | Tenant/temporal foundations, workflow platform, core identity/profile, and all twelve academic-journey capabilities: admissions, CAS, registration and status, curriculum, module selection, attendance and engagement, adjustments and exceptional circumstances, assessment, exam boards, post-ratification correction, progression and awards, and the PGR lifecycle |
| Partial | Regulatory exchanges, integration operations (including tracked hand-offs to 15 adjacent systems), individual rights/retention/audit, wellbeing case management, communications and email (carried by a fake mail server, no real transport), globalisation, reporting, the portal and administration UI as a whole, and demo/migration tooling |
| Verification | Documentation checks, typecheck, lint, unit, component, integration and mocked UI suites pass in CI; clean-clone bootstrap verified 2026-08-03 |

The [Current Capability Matrix](docs/product/current-capabilities.md) is the authority for project status. Superseded plans and review evidence are available through the preservation references described in [Documentation History](docs/history.md).

---

## Getting Started

For a guided, fictional-data product appraisal, start with [TRY.md](TRY.md). It provides a one-command evaluator path and three goal-based journeys without requiring familiarity with the architecture.

> **First-time setup takes around 15 minutes**, mostly waiting for Docker to pull images. Subsequent starts take under a minute.

### Prerequisites

| Tool | Version | Notes |
|---|---|---|
| Docker | 24+ | [Docker Desktop](https://docs.docker.com/get-docker/) or [OrbStack](https://orbstack.dev) (macOS) |
| Node.js | 22 LTS | [nodejs.org](https://nodejs.org) |
| pnpm | 9+ | `npm install -g pnpm` |
| Git | 2.40+ | System package manager |

### Step 1 — Clone and install (~3 min)

```bash
git clone https://github.com/RevelationCore/Revelation-SRS.git
cd Revelation-SRS
pnpm install
```

### Step 2 — Configure environment (~1 min)

```bash
cp .env.example .env
```

The `.env.example` file contains working defaults for local development. No changes are required to get a running system. Edit the file if you need to change ports or connect to an external service.

### Step 3 — Start platform services (~10 min first run, ~30 sec after)

```bash
docker compose -f infra/compose/docker-compose.yml up -d
```

This starts PostgreSQL, NATS JetStream, Temporal, Keycloak, and the observability stack (Grafana, Prometheus, Loki). Docker pulls images on first run — Keycloak in particular is large. Subsequent starts use cached images and are much faster.

Wait for all services to report healthy before continuing:

```bash
docker compose -f infra/compose/docker-compose.yml ps
```

### Step 4 — Apply database migrations (~30 sec)

```bash
pnpm migrate
```

This applies all pending [Drizzle ORM](https://orm.drizzle.team) schema migrations to PostgreSQL, creating the full SRS table structure. Migrations are idempotent — safe to run again at any time and required after each `git pull` that includes schema changes.

### Step 5 — Load data (~30 sec to ~10 min depending on scenario)

Choose one of two approaches depending on your goal:

**Option A — Demo scenario (recommended for exploration and development)**

Pre-seeded datasets that represent realistic points in the academic year:

| Scenario | Slug | Students | Load time | Walkthroughs |
|---|---|---|---|---|
| CI Golden | `ci-golden` | 4 | ~5 sec | Tests only |
| Curriculum Baseline | `curriculum-baseline` | 0 (programmes, modules and rules only) | ~5 sec | — |
| S1 — Applicant Pipeline | `applicant-pipeline` | 600 applicants | ~20 sec | [s1-applicant-pipeline.md](docs/demo-scenarios/s1-applicant-pipeline.md) |
| S2 — Enrolment and Induction | `enrolment-induction` | 1,000 | ~30 sec | [s2-enrolment-induction.md](docs/demo-scenarios/s2-enrolment-induction.md) |
| S3 — Module Selection Peak | `module-selection` | 1,000 | ~30 sec | [s3-module-selection.md](docs/demo-scenarios/s3-module-selection.md) |
| S4 — Assessment Marks | `assessment-marks` | 1,000 | ~45 sec | [s4-assessment-marks.md](docs/demo-scenarios/s4-assessment-marks.md) |
| S5 — Exam Board and Ratification | `exam-board` | 1,000 | ~45 sec | [s5-exam-board.md](docs/demo-scenarios/s5-exam-board.md) |
| S6 — Full-Institution Year | `institution-year` | 50,000 | ~10 min | [s6-institution-year.md](docs/demo-scenarios/s6-institution-year.md) |
| PGR Lifecycle | `pgr-lifecycle` | 6 research students | ~5 sec | [PGR personas](docs/demo-scenarios/README.md#self-service-portal-personas) |

`pnpm demo:list` lists every scenario slug. Each S1–S6 walkthrough document describes the user personas, demo accounts, and step-by-step stories for that scenario. See [docs/demo-scenarios/README.md](docs/demo-scenarios/README.md) for instructions on how to run through them.

```bash
# Load a scenario (replace the slug with your choice above)
pnpm demo:reset assessment-marks

# Check what is currently loaded
pnpm demo:status

# Validate the loaded data is consistent
pnpm demo:validate assessment-marks
```

On a fresh database, `demo:reset` automatically creates a default demo tenant (code `DEMO`) if none exists yet — no manual tenant setup step is required.

**Option B — Historical data migration (for institutions moving from an existing SRS)**

The `migration-tools` package imports student records from SITS or Banner exports into Revelation SRS:

```bash
# Validate an export file before importing
pnpm --filter @revelation-srs/migration-tools migrate:import validate \
  --source sits \
  --file /path/to/export.xml \
  --tenant-id <your-tenant-uuid>

# Import (add --dry-run first to preview changes)
pnpm --filter @revelation-srs/migration-tools migrate:import import \
  --source sits \
  --file /path/to/export.xml \
  --tenant-id <your-tenant-uuid> \
  --dry-run

# Run without --dry-run to apply
pnpm --filter @revelation-srs/migration-tools migrate:import import \
  --source sits \
  --file /path/to/export.xml \
  --tenant-id <your-tenant-uuid>
```

Supported source systems: `sits`, `banner`. See [docs/migration-runbook.md](docs/migration-runbook.md) for field mapping details, pre-import validation checks, and rollback procedure.

### Step 6 — Start the application (~30 sec)

```bash
pnpm dev
```

This starts the API, admin console, student portal, wellbeing module, attendance module and VLE adapter in watch mode. File changes restart the affected service automatically.

### Service endpoints

| Service | URL | Credentials |
|---|---|---|
| Admin console | http://localhost:5173 | Keycloak demo accounts (password `Demo-2026!`) |
| Self-service portal (students, applicants, research staff) | http://localhost:5174 | Keycloak demo accounts (password `Demo-2026!`) |
| SRS API | http://localhost:3000 | — |
| API health | http://localhost:3000/health | — |
| Swagger UI | http://localhost:3000/api/v1/docs | — |
| Keycloak admin | http://localhost:8081 | admin / admin |
| Temporal UI | http://localhost:8233 | — |
| Grafana | http://localhost:3001 | admin / admin |
| Prometheus | http://localhost:9090 | — |
| NATS monitoring | http://localhost:8222 | — |

### Running tests

```bash
# Unit tests — no Docker required (~2 min)
pnpm test

# Integration tests — Docker required, Testcontainers manages its own DB (~10 min)
# On OrbStack, Testcontainers needs: export DOCKER_HOST=unix://$HOME/.orbstack/run/docker.sock
pnpm test:int

# Type check
pnpm typecheck

# Lint
pnpm lint
```

Full developer setup guide, including troubleshooting and monorepo commands: [docs/developer-setup.md](docs/developer-setup.md)

---

## Architecture Decision Records

| ADR | Decision |
|---|---|
| [ADR-001](docs/decisions/ADR-001-programming-language-and-runtime.md) | TypeScript + Node.js 22 LTS |
| [ADR-002](docs/decisions/ADR-002-api-framework.md) | Fastify |
| [ADR-003](docs/decisions/ADR-003-database-and-orm.md) | PostgreSQL 16 + Drizzle ORM |
| [ADR-004](docs/decisions/ADR-004-message-broker.md) | NATS JetStream |
| [ADR-005](docs/decisions/ADR-005-workflow-engine.md) | Temporal |
| [ADR-006](docs/decisions/ADR-006-identity-provider.md) | Keycloak (Quarkus) |
| [ADR-007](docs/decisions/ADR-007-frontend.md) | React 18 + Vite + Radix UI + Tailwind CSS |
| [ADR-008](docs/decisions/ADR-008-observability.md) | OpenTelemetry + Prometheus + Grafana + Loki |
| [ADR-009](docs/decisions/ADR-009-testing.md) | Vitest + Testcontainers + Playwright + axe-core + k6 |
| [ADR-010](docs/decisions/ADR-010-secrets-management.md) | `.env` (dev) + OpenBao (production) |
| [ADR-011](docs/decisions/ADR-011-ci-cd.md) | GitHub Actions |
| [ADR-012](docs/decisions/ADR-012-architectural-style.md) | Modular monolith (core); separate services (modules + adapters) |
| [ADR-013](docs/decisions/ADR-013-bitemporal-storage.md) | Four-column bitemporal timestamps |
| [ADR-014](docs/decisions/ADR-014-multitenancy-isolation.md) | PostgreSQL Row-Level Security |
| [ADR-015](docs/decisions/ADR-015-workflow-feature-flags-and-environment-promotion.md) | Workflow, feature flags, and environment promotion |
| [ADR-016](docs/decisions/ADR-016-authoritative-business-state-and-workflow-separation.md) | Authoritative business state separated from workflow state |
| [ADR-017](docs/decisions/ADR-017-minimum-necessary-outcomes-and-restricted-evidence.md) | Minimum-necessary outcomes and restricted evidence |
| [ADR-018](docs/decisions/ADR-018-versioned-regulatory-submission-lineage.md) | Versioned regulatory submissions with field lineage |
| [ADR-019](docs/decisions/ADR-019-per-target-exchange-ledger-and-reconciliation.md) | Per-target exchange ledger and reconciliation |
| [ADR-020](docs/decisions/ADR-020-staged-assessment-authority-and-ratification-lock.md) | Staged assessment authority and ratification lock |
| [ADR-021](docs/decisions/ADR-021-governed-identity-rights-retention-and-audit.md) | Governed identity, rights, retention and audit |
| [ADR-022](docs/decisions/ADR-022-cas-and-sponsor-compliance-evidence-boundary.md) | CAS and sponsor-compliance evidence boundary |
| [ADR-023](docs/decisions/ADR-023-pgr-supervision-and-examination-authority.md) | PGR supervision and examination governed as business cases |
| [ADR-024](docs/decisions/ADR-024-live-temporal-execution.md) | Live Temporal execution behind a rollout flag |
| [ADR-025](docs/decisions/ADR-025-self-service-audiences-and-identity-binding.md) | Self-service audiences and identity binding |
| [ADR-026](docs/decisions/ADR-026-browser-sessions-through-a-backend-for-frontend.md) | Browser sessions through a backend-for-frontend; no tokens in the browser |
| [ADR-027](docs/decisions/ADR-027-shared-runtime-state-in-postgresql.md) | Shared runtime state (invalidation, notification fan-out, rate limits, job locks) in PostgreSQL |
| [ADR-028](docs/decisions/ADR-028-exceptional-circumstances-decision-authority.md) | Exceptional-circumstances decision authority and separation of duties |
| [ADR-029](docs/decisions/ADR-029-tenant-bound-service-identity-for-wellbeing-hand-offs.md) | Tenant-bound service identity for the wellbeing-to-core hand-offs |
| [ADR-030](docs/decisions/ADR-030-malware-scanning-of-uploaded-documents.md) | Malware scanning of uploaded documents; fail closed; never serve an unscanned document (Accepted) |
| [ADR-031](docs/decisions/ADR-031-governed-identity-merge-and-propagation.md) | Governed, reversible identity merge and its propagation |
| [ADR-032](docs/decisions/ADR-032-tenant-bound-service-identity-for-the-vle-connector.md) | Tenant-bound service identity for the VLE connector |
| [ADR-033](docs/decisions/ADR-033-authority-for-recording-a-core-adjustment.md) | Authority for recording a core reasonable adjustment: service hand-off, or a second person approves a manual proposal |
| [ADR-034](docs/decisions/ADR-034-authority-for-withdrawing-a-core-adjustment.md) | Authority for withdrawing a core reasonable adjustment: through its case, by a second person, or when the enrolment ends |
| [ADR-035](docs/decisions/ADR-035-service-metrics-and-alerts-that-can-fire.md) | Service metrics from OpenTelemetry, scraped by Prometheus; alert rules that can fire, evaluated by Prometheus and the Loki ruler, routed by Alertmanager |
| [ADR-036](docs/decisions/ADR-036-default-deny-egress-and-a-named-host-egress-proxy.md) | Default-deny egress; external hosts only through a named-host egress proxy, per calling service |
| [ADR-037](docs/decisions/ADR-037-effective-dated-changes-as-valid-time-split-versions.md) | Future-dated and retrospective changes stored as valid-time-split versions, read as at a valid time; effects applied on the effective day |
| [ADR-038](docs/decisions/ADR-038-one-transactional-outbox-for-domain-events.md) | One transactional outbox for domain events, relayed by the worker with per-partition order; per-target ledgers keep their own |
| [ADR-039](docs/decisions/ADR-039-governed-cases-stay-off-temporal-and-every-deadline-is-swept.md) | Governed cases and wellbeing state machines stay off Temporal (Stage 6b closed); every stored deadline is registered and swept by the worker |
| [ADR-040](docs/decisions/ADR-040-processing-restrictions-enforced-where-data-leaves-or-an-outcome-takes-effect.md) | Processing restrictions enforced where data leaves or an outcome takes effect: connectors get person data only through per-target ledgers; statutory lines held, returns blocked until the DPO releases; Art. 19 notices from the ledgers; one automated-outcome gate |
| [ADR-041](docs/decisions/ADR-041-staff-hear-of-case-deadlines-through-a-role-scoped-deadlines-queue.md) | Staff hear of case deadlines through a role-scoped Deadlines queue on the `case_deadline` rows, with a navigation count; no staff notification table or reminder tasks; amends ADR-039 decision 3 |
| [ADR-042](docs/decisions/ADR-042-one-nats-identity-per-service-and-a-filtered-stream-for-each-connector.md) | One NATS identity per service with allow-list permissions; the VLE connector reads only `VLE_EVENTS`, a stream sourced from `SRS_EVENTS` with its allowed subjects; decides ADR-040 decision 1.8 |
| [ADR-043](docs/decisions/ADR-043-process-variation-classes-and-pinned-process-versions.md) | Process variation by class (statutory, governed, local) in the process register; product-authored variants chosen by setup flag; institution reviews only at declared extension points; running cases pinned to their process version and moved only by controlled adoption |
| [ADR-044](docs/decisions/ADR-044-one-store-for-institution-settings-and-a-reader-for-every-identifier.md) | One store for institution settings (the settings catalogue): language and time zone there, the Globalisation config tables removed; institution name printed on documents and recorded on each issue; UKPRN wired to SID allocation, UCAS code to the live UCAS link; HESA identifier, currency and academic-year-start settings removed |

---

## Reference Model

Revelation SRS is built on the **Revelation Student Records Enterprise Reference Model v3.0** — a published reference architecture for UK HE student records ecosystems.

- [Reference model article](https://revelationcore.com/blogs/the-revelation-student-records-reference-model.html)
- [Local copy — article](docs/reference/revelation-student-records-reference-model.md)
- [Local copy — JSON model](docs/reference/revelation-student-records-enterprise-reference-model-3.0.json)

The reference model is © RevelationCore 2026, licensed [CC BY-NC 4.0](https://creativecommons.org/licenses/by-nc/4.0/).

---

## Contributing

Revelation SRS welcomes contributions. See [CONTRIBUTING.md](CONTRIBUTING.md) for the full guide, including setup instructions, branching strategy, test requirements, and the DCO sign-off process.

Before contributing, please read the [Code of Conduct](CODE_OF_CONDUCT.md). For security vulnerabilities, follow the responsible disclosure process in [SECURITY.md](SECURITY.md) rather than opening a public issue.

## Verifying release artefacts

All production container images released under `v1.0.0` and later are signed with [Sigstore/cosign](https://docs.sigstore.dev/). To verify an image:

```bash
cosign verify \
  --certificate-identity-regexp="https://github.com/RevelationCore/Revelation-SRS/.github/workflows/release.yml" \
  --certificate-oidc-issuer="https://token.actions.githubusercontent.com" \
  ghcr.io/revelationcore/revelation-srs/api:v1.0.0
```

Each release also includes an SPDX 2.3 software bill of materials (`sbom.spdx.json`) attached as a release asset.

---

## Licence

Revelation SRS is licensed under the **GNU Affero General Public License v3.0 (AGPL-3.0)**.

Under this licence:
- You may use, study, modify, and distribute the software freely.
- If you make a modified version available over a network, you must publish the source under the same licence.
- Commercial use is permitted; closed-source derivatives are not.

See [LICENSE](LICENSE) for the full licence text.
