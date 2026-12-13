/**
 * SRS EC handoff client — wraps the F-WELL-SIS-02 POST endpoint.
 *
 * POST /api/v1/students/:personId/exceptional-circumstances
 * Body: { enrolmentId, moduleOfferingId?, outcomeCode, determinationDate, notes?, studentReason? }
 * Headers: { X-Idempotency-Key }
 * Returns: 201 { exceptionalCircumstancesId }
 *
 * Only upheld and partially_upheld determinations produce a handoff call.
 * The idempotencyKey is committed to the outbox table before the first HTTP
 * attempt so retry loops cannot create duplicate SRS EC records.
 */

import { callCoreAsService, type ServiceTokenSource } from '@revelation-srs/auth';

export interface SubmitEcInput {
  /** The tenant the hand-off is for: picks that tenant's client (ADR-029). */
  tenantId:           string;
  idempotencyKey:    string;
  personId:          string;
  enrolmentId:       string;
  moduleOfferingId?: string;
  outcomeCode:       string;
  determinationDate: string;  // ISO date (YYYY-MM-DD)
  notes?:            string;
  /** SME-72: the reason SRS shows the student when the outcome is upheld. */
  studentReason?:    string;
}

export interface SubmitEcResult {
  exceptionalCircumstancesId: string;
}

export interface SrsEcClient {
  submitEc(input: SubmitEcInput): Promise<SubmitEcResult>;
}

// ── HTTP implementation ───────────────────────────────────────────────────────

export class SrsEcHttpClient implements SrsEcClient {
  constructor(
    private readonly srsApiUrl: string,
    private readonly tokens: ServiceTokenSource,
  ) {}

  async submitEc(input: SubmitEcInput): Promise<SubmitEcResult> {
    const url  = `${this.srsApiUrl}/api/v1/students/${input.personId}/exceptional-circumstances`;
    const body: Record<string, unknown> = {
      enrolmentId:       input.enrolmentId,
      outcomeCode:       input.outcomeCode,
      determinationDate: input.determinationDate,
    };
    if (input.moduleOfferingId !== undefined) body['moduleOfferingId'] = input.moduleOfferingId;
    if (input.notes            !== undefined) body['notes']            = input.notes;
    if (input.studentReason    !== undefined) body['studentReason']    = input.studentReason;

    const res = await callCoreAsService(this.tokens, input.tenantId, url, {
      method:  'POST',
      headers: {
        'content-type':      'application/json',
        'x-idempotency-key': input.idempotencyKey,
      },
      body: JSON.stringify(body),
    });

    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(`SRS F-WELL-SIS-02 EC handoff failed: ${res.status} ${res.statusText} — ${text}`);
    }

    const data = await res.json() as { exceptionalCircumstancesId: string };
    return { exceptionalCircumstancesId: data.exceptionalCircumstancesId };
  }
}

// ── Stub for development and tests ────────────────────────────────────────────

export class SrsEcStubClient implements SrsEcClient {
  readonly submissions: SubmitEcInput[] = [];

  // eslint-disable-next-line @typescript-eslint/require-await
  async submitEc(input: SubmitEcInput): Promise<SubmitEcResult> {
    this.submissions.push(input);
    return { exceptionalCircumstancesId: `stub-ec-${input.idempotencyKey}` };
  }
}
