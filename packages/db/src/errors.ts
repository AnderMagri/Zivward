export type DbErrorCode =
  | 'not-found'
  | 'conflict'
  | 'invalid-input'
  | 'idempotency-key-reused'
  | 'integrity';

export class DbError extends Error {
  readonly code: DbErrorCode;
  /** For 'conflict': the snapshot's revision now, so the caller can reload and show both values. */
  readonly currentRevision: number | undefined;

  constructor(code: DbErrorCode, message: string, currentRevision?: number) {
    super(message);
    this.name = 'DbError';
    this.code = code;
    this.currentRevision = currentRevision;
  }
}
