/** Stable codes so an API can map engine refusals to user messages without parsing text. */
export type EngineErrorCode =
  | 'invalid-amount'
  | 'amount-out-of-range'
  | 'invalid-amount-text'
  | 'invalid-rate'
  | 'invalid-account'
  | 'duplicate-account'
  | 'unknown-account'
  | 'duplicate-adjustment'
  | 'unknown-adjustment'
  | 'result-out-of-range';

export class EngineError extends Error {
  readonly code: EngineErrorCode;

  constructor(code: EngineErrorCode, message: string) {
    super(message);
    this.name = 'EngineError';
    this.code = code;
  }
}
