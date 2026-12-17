/**
 * SRS EC handoff client — wraps the F-WELL-SIS-02 POST endpoint.
 *
 * POST /api/v1/students/:personId/exceptional-circumstances
 * Body: { enrolmentId, moduleOfferingId?, outcomeCode, determinationDate, studentReason? }
 * Never notes: the determination rationale stays in this module (ADR-028 item 9, BL-711).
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
  /** SME-72: the reason SRS shows the student when the outcome is upheld. */
  studentReason?:    string;
}

/**
 * SME-73 (BL-707): a claim not upheld. Core sends the student the notice and
 * keeps only that; no claim reaches core. Never the rationale.
 */
export interface NotUpheldNoticeInput {
  tenantId:       string;
  idempotencyKey: string;
  personId:       string;
  sourceClaimId:  string;
  studentReason:  string;
  moduleCodes?:   string[];
}

export interface SubmitEcResult {
  exceptionalCircumstancesId: string;
}

export interface SrsEcClient {
  submitEc(input: SubmitEcInput): Promise<SubmitEcResult>;
  sendNotUpheldNotice(input: NotUpheldNoticeInput): Promise<{ noticeId: string }>;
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

  async sendNotUpheldNotice(input: NotUpheldNoticeInput): Promise<{ noticeId: string }> {
    const url = `${this.srsApiUrl}/api/v1/students/${input.personId}/ec-not-upheld-notices`;
    const body: Record<string, unknown> = { sourceClaimId: input.sourceClaimId, studentReason: input.studentReason };
    if (input.moduleCodes !== undefined) body['moduleCodes'] = input.moduleCodes;
    const res = await callCoreAsService(this.tokens, input.tenantId, url, {
      method:  'POST',
      headers: { 'content-type': 'application/json', 'x-idempotency-key': input.idempotencyKey },
      body:    JSON.stringify(body),
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(`SRS not-upheld EC notice failed: ${res.status} ${res.statusText} — ${text}`);
    }
    return { noticeId: (await res.json() as { noticeId: string }).noticeId };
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

  readonly notices: NotUpheldNoticeInput[] = [];
  /** Set to make the next notice fail, as an unreachable core would. */
  failNextNotice = false;

  // eslint-disable-next-line @typescript-eslint/require-await
  async sendNotUpheldNotice(input: NotUpheldNoticeInput): Promise<{ noticeId: string }> {
    if (this.failNextNotice) { this.failNextNotice = false; throw new Error('core unreachable'); }
    this.notices.push(input);
    return { noticeId: `stub-notice-${input.sourceClaimId}` };
  }
}
