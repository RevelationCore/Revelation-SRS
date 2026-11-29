# Egress register

Every destination outside the cluster that Revelation SRS calls, and how it gets there. The calls go through the egress proxy, `srs-egress-proxy`. It allows each calling service, through its own listener, only the host names on that service's allow-list ([ADR-036](../decisions/ADR-036-default-deny-egress-and-a-named-host-egress-proxy.md)).

- **Product-known hosts** are in the base allow-lists, `infra/k8s/base/egress-proxy/allow/<client>.txt`.
- **Institution-supplied hosts** are added by each overlay ([adoption checklist](../product/institution-adoption-checklist.md) A-21). The list is per deployment, not per tenant: a tenant administrator cannot widen it.
- **Code** calls external hosts only through `externalFetch` (`@revelation-srs/service-client`), never `fetchWithTimeout`. In-cluster calls stay direct.

A test keeps this register, the code that calls `externalFetch`, and the base allow-lists in step (`apps/api/test/architecture/egress-register.test.ts`). Add a row here, and to the allow-list, in the same change as any new external call.

| Client (listener) | Purpose | Host | Port | Calling file | Decided in |
|---|---|---|---|---|---|
| `api` (3128) | Bank-holiday import, when `calendar.bankHolidays.source` is `gov-uk` | `www.gov.uk` | 443 | `apps/api/src/routes/non-working-days.ts` | ADR-036, BL-335 |
| `vle-adapter` (3130) | Moodle web services: rosters, accommodations, marks | institution-supplied: the host of `VLE_ENDPOINT_URL` | 443 | `adapters/vle/src/vle-platforms/moodle-driver.ts` | ADR-032, ADR-036 |
| `vle-adapter` (3130) | Canvas REST API: rosters, accommodations, marks | institution-supplied: the host of `VLE_ENDPOINT_URL` | 443 | `adapters/vle/src/vle-platforms/canvas-driver.ts` | ADR-032, ADR-036 |
| `vle-adapter` (3130) | Course and enrolment writes (the simulator-shaped VLE client) | institution-supplied: the host of `VLE_ENDPOINT_URL` | 443 | `adapters/vle/src/vle-client/client.ts` | ADR-036 |
| `clamav` (3131) | Malware signature downloads by `freshclam` | `database.clamav.net` | 443 | `infra/k8s/base/clamav.yaml` (freshclam.conf) | ADR-030, ADR-036 |
| `alertmanager` (3132) | Alert notifications to the institution's receivers | institution-supplied: the receiver webhook hosts | 443 | `infra/k8s/components/alertmanager-receivers/alertmanager.yml` | ADR-035, ADR-036 |

Not yet external: email (BL-079 decides an HTTPS API through the proxy, SMTP submission through the proxy on 587, or a relay at a declared address), and the wellbeing EDRMS adapter (BL-102). Each becomes a row when it is built.
