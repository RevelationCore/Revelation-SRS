# Deployment Architecture

> Status: Draft — Phase 2
> Last updated: 2026-06-04

---

## Deployment Tiers

| Tier | Configuration | Target |
|---|---|---|
| **Local development** | Docker Compose (single machine) | Developer Mac Mini with OrbStack |
| **Single institution** | Docker Compose or small Kubernetes cluster | On-premises or hosted per-institution |
| **Multi-institution** | Kubernetes | Cloud or on-premises; multi-tenant SaaS |

All tiers use the same container images; differences are in composition and configuration only.

---

## Environment Lifecycle

Each deployment tier supports a controlled environment lifecycle. The expected baseline environments are:

| Environment | Purpose |
|---|---|
| **Development** | Local or shared engineering environment for feature work and integration debugging. |
| **Test** | Automated integration, contract, migration, accessibility, and regression testing. |
| **UAT** | Institution-led acceptance testing using configured workflows, roles, feature flags, and representative data. |
| **Pre-production** | Production-like rehearsal environment for release candidates, operational runbooks, migrations, integrations, and performance checks. |
| **Production** | Live service of record. |

Additional environments may be created for training, sandbox demonstrations, supplier integration testing, or major change programmes.

The same built artefact is promoted between environments. Promotion changes configuration, secrets, tenant data, feature flags, integration endpoints, and approval metadata; it does not rebuild application code. Each environment has isolated databases, secrets, identity configuration, plugin registrations, observability streams, and integration endpoints.

Non-production environments must be production-like where it matters for safety: migrations, workflow execution, feature flag evaluation, integration contracts, audit, row-level security, and operational monitoring. Production data must not be copied into non-production without anonymisation, minimisation, access control, and explicit approval under privacy and security governance.

UAT and pre-production may connect to external test endpoints or simulators. They must never send live statutory, financial, admissions, identity, or student communications traffic unless the environment has been explicitly approved for that purpose.

---

## Local Development Stack (Docker Compose)

The complete development environment starts from the Compose directory with `docker compose up -d`, or from the repository root with `docker compose -f infra/compose/docker-compose.yml up -d`. OrbStack provides the Docker runtime on macOS.

```
infra/compose/
├── docker-compose.yml          # Core stack (database, messaging, auth, workflow, observability)
├── init/                       # PostgreSQL first-run bootstrap scripts
├── keycloak/                   # Optional realm import files
├── prometheus/
├── grafana/
├── loki/
└── alloy/                      # Log collector (replaced Promtail, BL-425)
```

### Service inventory

```mermaid
graph TB
    subgraph Compose["infra/compose docker compose up"]
        PG["postgres:16\nPort 5432"]
        NATS["nats:2 (JetStream)\nPort 4222 · 8222 (monitor)"]
        KC["keycloak:26 (Quarkus)\nPort 8081"]
        TMP["temporalio/temporal 1.10.0 (dev server + UI)\nPort 7233 · 8233 (UI)"]
        PROM["prom/prometheus\nPort 9090"]
        GRF["grafana/grafana\nPort 3001"]
        LOKI["grafana/loki\nPort 3100"]
        ALLOY["grafana/alloy\n(log collector)"]
    end
```

The local stack uses the official Temporal CLI dev server (`temporalio/temporal:1.10.0`, bundling Server 1.32.2 and the Web UI) with SQLite persistence on a named volume. It is not production-like; production uses `temporalio/server:1.32.2` with PostgreSQL (see [ADR-024](../decisions/ADR-024-live-temporal-execution.md)). The PostgreSQL init scripts create the Keycloak schema used by the local identity provider.

### Resource allocation guidance (Mac Mini)

| Service | RAM target |
|---|---|
| PostgreSQL | 512 MB |
| Keycloak | 512 MB |
| Temporal (dev) | 256 MB |
| NATS | 64 MB |
| Prometheus + Grafana + Loki | 256 MB |
| Application services | 512 MB |
| **Total** | **~2.1 GB** |

A Mac Mini with **8 GB RAM** comfortably runs the full stack. 16 GB+ is recommended when running tests alongside the development stack.

### Single-command setup

```bash
cd infra/compose
docker compose up -d          # Start all platform services
cd ../..
corepack pnpm install         # Install Node.js dependencies
corepack pnpm --filter @revelation-srs/api dev  # Start the API in watch mode
```

---

## Container Design

### Dockerfile pattern

Every service follows this structure:

See `infra/docker/api/Dockerfile` for the current multi-stage API image. It uses Node 22 Alpine, activates `pnpm@9.15.9`, builds workspace packages, and runs the API as a non-root user.

Rules applied to all images:
- Non-root user (`srs` or service-specific).
- Pinned base image tag (updated on a defined schedule; PRs auto-raised by Dependabot).
- Multi-stage build to exclude dev dependencies and build tools from runtime image.
- `HEALTHCHECK` instruction on every service image.
- No secrets in image; all configuration injected at runtime.

---

## Environment Configuration

All runtime configuration is injected as environment variables. No configuration is baked into images.

### Configuration categories

| Category | Variable pattern | Example |
|---|---|---|
| Database | `DB_*` | `DB_HOST`, `DB_PORT`, `DB_NAME` |
| Auth | `KEYCLOAK_*` | `KEYCLOAK_URL`, `KEYCLOAK_REALM` |
| NATS | `NATS_*` | `NATS_URL`, `NATS_CREDENTIALS_PATH` |
| Temporal | `TEMPORAL_*` | `TEMPORAL_ADDRESS`, `TEMPORAL_NAMESPACE` |
| App | `APP_*` | `APP_PORT`, `APP_LOG_LEVEL` |
| Observability | `OTEL_*` | `OTEL_EXPORTER_OTLP_ENDPOINT` |

In development: values from `.env` file (gitignored). In production: injected from OpenBao via the container orchestrator.

---

## Production Topology (Single Institution — Docker Compose)

A single-institution production deployment adds:

- PostgreSQL with streaming replication replica.
- Temporal Server (production distribution) pointing at PostgreSQL `temporal` schema.
- Keycloak in production mode with an external PostgreSQL database.
- NATS in clustered mode (3 nodes for HA).
- Reverse proxy (Nginx or Caddy) for TLS termination and routing.
- OpenBao for secrets management.

```
infra/compose/
└── docker-compose.production.yml   # Production overrides
```

---

## Production Topology (Multi-Institution — Kubernetes)

For multi-institution SaaS deployment:

```
infra/kubernetes/
├── base/                           # Kustomize base manifests
│   ├── api/
│   ├── portal/
│   ├── wellbeing/
│   ├── keycloak/
│   ├── nats/
│   ├── temporal/
│   └── observability/
└── overlays/
    ├── staging/
    └── production/
```

Kubernetes-specific provisions:
- Horizontal Pod Autoscaler on the SRS Core API (scale on CPU/memory).
- Dedicated PostgreSQL instance per Kubernetes namespace (or a managed RDS/Cloud SQL instance).
- NATS cluster with 3 replicas.
- Temporal Server cluster with PostgreSQL backend.
- Keycloak cluster with shared PostgreSQL.
- OpenBao Agent sidecar for secrets injection into pods.

---

## CI/CD Pipeline

```mermaid
graph LR
    PR["Pull Request"] --> L["Lint + Type Check"]
    L --> UT["Unit Tests\n(Vitest)"]
    UT --> IT["Integration Tests\n(Testcontainers)"]
    IT --> CT["Contract Tests\n(Dredd)"]
    CT --> ACC["Accessibility Scan\n(axe-core + Playwright)"]
    ACC --> SEC["Security Scan\n(Semgrep + npm audit)"]
    SEC --> IMG["Build & Scan Images\n(Docker + Trivy)"]
    IMG --> MERGE["Merge permitted"]
    MERGE --> MAIN["Push to main"]
    MAIN --> PUB["Publish images\nghcr.io"]
    PUB --> DEP["Deploy to staging"]
```

### Scheduled pipelines (not on every PR)

| Pipeline | Trigger | Purpose |
|---|---|---|
| Performance tests | Nightly | k6 load tests against staging |
| Full E2E tests | Nightly | Playwright golden path tests |
| Dependency updates | Weekly | Dependabot PRs for base images + npm packages |
| DAST | Weekly | Dynamic security scan against staging |

---

## Health and Readiness Endpoints

Every service exposes two standard endpoints:

| Endpoint | Purpose | Checks |
|---|---|---|
| `GET /health` | Liveness — is the process alive? | Process running; no fatal internal error |
| `GET /ready` | Readiness — can it serve traffic? | Database connection pool healthy; NATS connected; Keycloak JWKS reachable. Temporal is reported with `required: false` and does not fail readiness (ADR-024); worker readiness is the worker's own `/ready` on port 9466 |

Format (both endpoints):
```json
{
  "status": "ok",
  "checks": {
    "database":  { "status": "ok",    "latencyMs": 2  },
    "nats":      { "status": "ok"                      },
    "temporal":  { "status": "ok"                      },
    "keycloak":  { "status": "ok",    "latencyMs": 15 }
  },
  "version": "1.2.3",
  "uptime":  3600
}
```

On readiness failure: `503 Service Unavailable`; container orchestrator routes traffic away until recovery.
