/** Base class for all domain errors. Carries an RFC 7807 `type` suffix. */
export class DomainError extends Error {
  constructor(
    message: string,
    public readonly code: string,
    public readonly statusCode: number = 400,
  ) {
    super(message);
    this.name = 'DomainError';
  }
}

export class NotFoundError extends DomainError {
  constructor(resource: string, id: string) {
    super(`${resource} '${id}' not found`, 'not-found', 404);
    this.name = 'NotFoundError';
  }
}

export class ForbiddenError extends DomainError {
  constructor(message = 'Insufficient permissions') {
    super(message, 'forbidden', 403);
    this.name = 'ForbiddenError';
  }
}

export class ConflictError extends DomainError {
  constructor(message: string) {
    super(message, 'conflict', 409);
    this.name = 'ConflictError';
  }
}

/**
 * A status, programme, mode or intensity change may not be recorded underneath
 * a later recorded change to the same field (ADR-037 item 3): 409
 * later-change-pending; the pending change must be rescinded first.
 */
export class ChangePendingError extends DomainError {
  constructor(public readonly field: string, public readonly pendingFrom: Date) {
    super(`A later change to ${field} is already recorded, taking effect on ${pendingFrom.toISOString().slice(0, 10)}: rescind it before recording a change before that date`, 'later-change-pending', 409);
    this.name = 'ChangePendingError';
  }
}

/**
 * A whole-population return cannot be submitted while records of people
 * whose processing is restricted are held in it (ADR-040 2.2): 409
 * restriction-held, with how many.
 */
export class RestrictionHeldError extends DomainError {
  constructor(public readonly heldCount: number, what = 'This return') {
    super(`${what} holds ${heldCount} record(s) of people whose processing is restricted; the DPO must release them before it is submitted`, 'restriction-held', 409);
    this.name = 'RestrictionHeldError';
  }
}

/**
 * A calculation about a person whose processing is paused is held (ADR-040
 * 4.4): no figure is produced until the restriction is lifted or its family
 * released, and it is recalculated at its next natural run.
 */
export class CalculationHeldError extends DomainError {
  constructor(what: string) {
    super(`${what} is held: processing of this student's data is restricted`, 'calculation-held', 409);
    this.name = 'CalculationHeldError';
  }
}

export class RecordLockedError extends DomainError {
  constructor(resource: string, id: string) {
    super(`${resource} '${id}' is locked and cannot be modified outside a correction workflow`, 'record-locked', 409);
    this.name = 'RecordLockedError';
  }
}

export class ValidationError extends DomainError {
  constructor(
    message: string,
    public readonly fields?: Array<{ field: string; message: string }>,
  ) {
    super(message, 'validation-error', 422);
    this.name = 'ValidationError';
  }
}

export class RuleNotConfiguredError extends DomainError {
  constructor(ruleType: string, context: string) {
    super(`Rule '${ruleType}' is not configured for ${context}`, 'rule-not-configured', 422);
    this.name = 'RuleNotConfiguredError';
  }
}

/** A dependency cannot answer, so the request is refused for now (503); safe to retry. */
export class ServiceUnavailableError extends DomainError {
  constructor(message: string, public readonly retryAfterSeconds?: number) {
    super(message, 'service-unavailable', 503);
    this.name = 'ServiceUnavailableError';
  }
}
