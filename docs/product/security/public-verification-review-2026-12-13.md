# Security review and ZAP scan: public award verification routes (BL-067)

| | |
|---|---|
| Date | 2026-12-13 |
| Version | branch `phase-1-security-isolation`, after `f1f403fc` |
| Scope | `GET /public/v1/verify/{tenantCode}/{code}`, `POST /public/v1/verify/{tenantCode}/file`, `GET /public/v1/keys/{tenantCode}` (`apps/api/src/routes/public-verification.ts`) |
| Method | Code review of the routes and the plugins in front of them, hand probes with `curl`, and an OWASP ZAP API scan (passive and active) |
| Reviewer | Engineering (Claude Code session). This is an engineering review, not an independent penetration test. |

## How it was run

- The API ran from the integration-test app on a Testcontainers PostgreSQL database, with migrations applied, a tenant `TEST` with public verification on, and one issued, signed certificate. The rate limit was raised for the scan only, so ZAP's requests were not refused (`PUBLIC_VERIFY_RATE_LIMIT=100000`).
- ZAP `ghcr.io/zaproxy/zaproxy:stable` (2.17.1), `zap-api-scan.py -f openapi`, against an OpenAPI document holding only the three public paths. The first run used ZAP's default parameter values, so its active scan reached only the unknown-tenant 404. The second run set the real tenant code and verification code as parameter examples, so the active scan attacked a valid certificate's verification.

## Results

**ZAP (second run): 120 rules passed; 0 high, 0 medium, 0 low.** Two informational alerts:

| Alert | Where | Verdict |
|---|---|---|
| Storable and Cacheable Content (10049) | `GET /verify/TEST/<code>`, `GET /keys/TEST` | **Finding F-1 for verify, fixed.** The keys are public and meant to be cached (`public, max-age=300`). |
| A Client Error response code was returned (100000) | Paths ZAP invented (`/`, `/computeMetadata/v1/`, …) | Expected: 404 for unknown paths |

**Hand probes and review:**

| Check | Result |
|---|---|
| Security headers (helmet, global) | Present on every public response: CSP, `X-Content-Type-Options`, `Referrer-Policy`, `Strict-Transport-Security`, frame protection |
| Rate limit | 30 a minute per client address (`PUBLIC_VERIFY_RATE_LIMIT`), keyed on `request.ip`. Behind the ingress `TRUST_PROXY` makes that the real caller, not the ingress pod (BL-168, `trust-proxy.int.test.ts`) |
| Code enumeration | A found and a not-found code both answer after the same 150 ms floor and with the same 200 shape (`outcomeCode: not-found`). Codes are 12 characters, at most 64 accepted (400 above) |
| Injection and traversal in the code | `' OR 1=1--` and `..%2f..%2fetc%2fpasswd` give `not-found`; queries are parameterised |
| File check | `application/pdf` only (415 otherwise), 15 MB body limit; a changed byte gives `not-found` |
| Disclosure | Only what the document states, and only if `documents.publicVerification.discloseFacts` is on; the caller's address is logged as an HMAC under a configured key (BL-184), never in clear |
| Institution switched off | 404, the same as an unknown institution |
| Authentication | None, by design; the routes change nothing except the verification log |

## Findings

- **F-1 (Low), fixed.** A verification result names the holder, the qualification and the classification, but was sent with no `Cache-Control`, so a browser or a shared cache could keep it. Both verify routes now send `Cache-Control: no-store`; `document-rendering-verification.int.test.ts` asserts it for the code and file checks, and fails without the fix.
- **O-1 (Observation, accepted).** An unknown or switched-off institution is answered at once (about 2 ms), before the 150 ms floor, so a caller can tell which institution codes exist. Institution codes are public (they are printed on the documents), so nothing is disclosed that is not already public.
- **O-2 (Observation, accepted).** `GET /keys/{tenantCode}` answers even when public verification is off. The keys are public signing keys by design (D-20), so this discloses nothing.

## Not covered

- An authenticated scan of the rest of the API, and a test of the deployed ingress (TLS settings, the ingress's own headers and limits). Those belong to the go-live penetration test, not this item.
- A human penetration tester's review.
