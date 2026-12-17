/**
 * SRS adjustment handoff client — wraps the F-WELL-SIS-01 POST endpoint.
 *
 * POST /api/v1/students/:personId/adjustments
 * Body: { enrolmentId, adjustmentTypeCode, scopeCode, validFrom, validTo?, amount?, sourceCaseId? }
 * No free text: the outcome is the minimum the SRS needs (ADR-017, BL-243).
 * Headers: { X-Idempotency-Key }
 * Returns: 201 { adjustmentId }
 *
 * The idempotencyKey is stored in the outbox BEFORE the first HTTP attempt.
 * SRS deduplicates on X-Idempotency-Key; even if the network call is
 * repeated during retry, SRS will return the same adjustmentId.
 */

import { callCoreAsService, type ServiceTokenSource } from '@revelation-srs/auth';

export interface SubmitAdjustmentInput {
  /** The tenant the hand-off is for: picks that tenant's client (ADR-029). */
  tenantId:           string;
  idempotencyKey:     string;
  personId:           string;
  enrolmentId:        string;
  adjustmentTypeCode: string;
  scopeCode:          string;
  validFrom:          string;
  validTo?:           string;
  /** Structured amount, e.g. { value: 25, unitCode: 'percent-of-duration' }. */
  amount?:            { value: number; unitCode: string };
  /** This wellbeing module case's logical id — carried through so the
   * core-SRS `reasonable_adjustment` record it produces is traceable back
   * to the case that approved it (see packages/db's `source_case_id`
   * column). Opaque cross-service reference, not a foreign key. */
  sourceCaseId?:      string;
}

export interface SubmitAdjustmentResult {
  adjustmentId: string;
}

/**
 * The SRS refused the request (4xx other than 401/403/429): retrying the same
 * body cannot succeed. Distinct from transport errors and 5xx, which may.
 */
export class SrsHandoffRejectedError extends Error {
  constructor(
    public readonly status: number,
    public readonly detail: string,
  ) {
    super(`SRS F-WELL-SIS-01 handoff rejected: ${status} — ${detail}`);
    this.name = 'SrsHandoffRejectedError';
  }
}

/**
 * BL-240 (ADR-034 item 4): end a core adjustment under this case's
 * authority. POST /api/v1/students/:personId/adjustments/:adjustmentId/withdrawal
 * with the case and a reason code; a modified outcome names its replacement.
 * Core sends the student the notice (SME-15).
 */
export interface WithdrawAdjustmentInput {
  tenantId:              string;
  idempotencyKey:        string;
  personId:              string;
  adjustmentId:          string;
  sourceCaseId:          string;
  withdrawalReasonCode:  'student-request' | 'no-longer-needed' | 'recorded-in-error' | 'superseded';
  replacementAdjustmentId?: string;
}

export interface SrsAdjustmentClient {
  submitAdjustment(input: SubmitAdjustmentInput): Promise<SubmitAdjustmentResult>;
  withdrawAdjustment(input: WithdrawAdjustmentInput): Promise<{ adjustmentId: string }>;
  /**
   * BL-241 (SME-43): whether an SRS adjustment type changes how the student
   * is assessed (the value-set attribute assessmentAffecting; a type without
   * it counts as affecting). 'unknown-type' when the SRS has no such type (it
   * will refuse the hand-off, so that is sent at once and the refusal shown);
   * null when the SRS cannot be asked: the caller then holds the hand-off, so
   * nothing that changes an assessment is sent without the student's consent.
   */
  isAssessmentAffecting(tenantId: string, adjustmentTypeCode: string): Promise<boolean | 'unknown-type' | null>;
}

// ── HTTP implementation ───────────────────────────────────────────────────────

export class SrsAdjustmentHttpClient implements SrsAdjustmentClient {
  constructor(
    private readonly srsApiUrl: string,
    private readonly tokens: ServiceTokenSource,
  ) {}

  async submitAdjustment(input: SubmitAdjustmentInput): Promise<SubmitAdjustmentResult> {
    const url  = `${this.srsApiUrl}/api/v1/students/${input.personId}/adjustments`;
    const body = {
      enrolmentId:        input.enrolmentId,
      adjustmentTypeCode: input.adjustmentTypeCode,
      scopeCode:          input.scopeCode,
      validFrom:          input.validFrom,
      ...(input.validTo !== undefined ? { validTo: input.validTo } : {}),
      ...(input.amount  !== undefined ? { amount:  input.amount }  : {}),
      ...(input.sourceCaseId !== undefined ? { sourceCaseId: input.sourceCaseId } : {}),
    };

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
      if (res.status >= 400 && res.status < 500 && ![401, 403, 408, 429].includes(res.status)) {
        throw new SrsHandoffRejectedError(res.status, srsErrorDetail(text));
      }
      throw new Error(`SRS F-WELL-SIS-01 handoff failed: ${res.status} ${res.statusText} — ${text}`);
    }

    const data = await res.json() as { adjustmentId: string };
    return { adjustmentId: data.adjustmentId };
  }

  async withdrawAdjustment(input: WithdrawAdjustmentInput): Promise<{ adjustmentId: string }> {
    const url = `${this.srsApiUrl}/api/v1/students/${input.personId}/adjustments/${input.adjustmentId}/withdrawal`;
    const res = await callCoreAsService(this.tokens, input.tenantId, url, {
      method:  'POST',
      headers: { 'content-type': 'application/json', 'x-idempotency-key': input.idempotencyKey },
      body: JSON.stringify({
        sourceCaseId: input.sourceCaseId,
        withdrawalReasonCode: input.withdrawalReasonCode,
        ...(input.replacementAdjustmentId ? { replacementAdjustmentId: input.replacementAdjustmentId } : {}),
      }),
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      if (res.status >= 400 && res.status < 500 && ![401, 403, 408, 429].includes(res.status)) {
        throw new SrsHandoffRejectedError(res.status, srsErrorDetail(text));
      }
      throw new Error(`SRS adjustment withdrawal failed: ${res.status} ${res.statusText} — ${text}`);
    }
    return { adjustmentId: input.adjustmentId };
  }

  async isAssessmentAffecting(tenantId: string, adjustmentTypeCode: string): Promise<boolean | 'unknown-type' | null> {
    try {
      const res = await callCoreAsService(this.tokens, tenantId, `${this.srsApiUrl}/api/v1/fields/reasonable_adjustment/adjustment_type_code/value-set`, { method: 'GET' });
      if (!res.ok) return null;
      const set = await res.json() as { members?: Array<{ code: string; sourceMetadata?: Record<string, unknown> | null }> };
      const member = set.members?.find((m) => m.code === adjustmentTypeCode);
      if (!member) return 'unknown-type';
      return member.sourceMetadata?.['assessmentAffecting'] !== false;
    } catch {
      return null;
    }
  }
}

/** The SRS returns RFC 7807 problem details; prefer `detail`, fall back to the raw body. */
function srsErrorDetail(body: string): string {
  try {
    const parsed = JSON.parse(body) as { detail?: unknown; title?: unknown };
    if (typeof parsed.detail === 'string') return parsed.detail;
    if (typeof parsed.title === 'string') return parsed.title;
  } catch {
    // not JSON
  }
  return body.slice(0, 500);
}

// ── Stub for development and tests ────────────────────────────────────────────

export class SrsAdjustmentStubClient implements SrsAdjustmentClient {
  readonly submissions: SubmitAdjustmentInput[] = [];
  /** SRS adjustment types the stub accepts, as the real SRS value set would. */
  acceptedTypeCodes: readonly string[] = ['extra-time', 'separate-room', 'deadline-extension', 'reader', 'scribe', 'rest-breaks'];
  /** SRS adjustment scopes the stub accepts (adjustment-scope-code). */
  acceptedScopeCodes: readonly string[] = ['all', 'exam', 'coursework', 'attendance'];

  // eslint-disable-next-line @typescript-eslint/require-await
  async submitAdjustment(input: SubmitAdjustmentInput): Promise<SubmitAdjustmentResult> {
    if (!this.acceptedTypeCodes.includes(input.adjustmentTypeCode)) {
      throw new SrsHandoffRejectedError(422, `Invalid value '${input.adjustmentTypeCode}' for reasonable_adjustment.adjustment_type_code`);
    }
    if (!this.acceptedScopeCodes.includes(input.scopeCode)) {
      throw new SrsHandoffRejectedError(422, `Invalid value '${input.scopeCode}' for reasonable_adjustment.scope_code`);
    }
    this.submissions.push(input);
    return { adjustmentId: `stub-adj-${input.idempotencyKey}` };
  }

  readonly withdrawals: WithdrawAdjustmentInput[] = [];
  /** The product's classification of the seeded types (SME-43): exam arrangements change how the student is assessed. */
  assessmentAffectingTypeCodes: readonly string[] = ['extra-time', 'separate-room', 'reader', 'scribe', 'rest-breaks'];

  // eslint-disable-next-line @typescript-eslint/require-await
  async isAssessmentAffecting(_tenantId: string, adjustmentTypeCode: string): Promise<boolean | 'unknown-type' | null> {
    if (!this.acceptedTypeCodes.includes(adjustmentTypeCode)) return 'unknown-type';
    return this.assessmentAffectingTypeCodes.includes(adjustmentTypeCode);
  }

  // eslint-disable-next-line @typescript-eslint/require-await
  async withdrawAdjustment(input: WithdrawAdjustmentInput): Promise<{ adjustmentId: string }> {
    this.withdrawals.push(input);
    return { adjustmentId: input.adjustmentId };
  }
}
