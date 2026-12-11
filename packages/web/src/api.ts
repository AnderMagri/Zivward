/* The API's JSON shapes and one request function. Money arrives as integer-cent strings plus display text;
   saved figures are shown as the API sends them; only the import preview computes, with the same engine. */

export type Role = 'admin' | 'reviewer' | 'preparer' | 'viewer';
export type FigureName = 'revenue' | 'expenses' | 'bookIncome' | 'netAdjustments' | 'taxableIncome' | 'illustrativeTax';

export interface Me {
  readonly userId: string;
  readonly displayName: string;
  readonly email: string;
  readonly role: Role;
  readonly actorKind: 'user' | 'agent';
  readonly agentName: string | null;
  readonly tenantName: string | null;
}

export interface FigureSet {
  readonly cents: Readonly<Record<FigureName, string>>;
  readonly display: Readonly<Record<FigureName, string>>;
}

export interface Result {
  readonly revision: number;
  readonly engineVersion: string;
  readonly rulesVersion: string;
  readonly inputHash: string;
  readonly computedAt: string;
  readonly figures: FigureSet;
}

export interface Check {
  readonly revision: number;
  readonly status: 'matched' | 'mismatch' | 'invalid-source';
  readonly fields: readonly string[];
  readonly engineVersion: string;
  readonly checkedAt: string;
}

export interface Adjustment {
  readonly id: string;
  readonly label: string;
  readonly cents: string;
  readonly display: string;
}

export interface Snapshot {
  readonly id: string;
  readonly companyId: string;
  readonly companyName: string;
  readonly periodEnd: string;
  readonly basis: 'accrual' | 'cash' | 'tax';
  readonly label: string;
  readonly rateBps: number;
  readonly revision: number;
  readonly sourceHash: string;
  readonly createdBy: string;
  readonly createdAt: string;
  readonly adjustments: readonly Adjustment[];
  readonly result: Result;
  readonly check: Check | null;
  /** Figures may be presented as final only when this is true. */
  readonly verified: boolean;
}

export interface SnapshotSummary {
  readonly id: string;
  readonly companyId: string;
  readonly companyName: string;
  readonly periodEnd: string;
  readonly basis: Snapshot['basis'];
  readonly label: string;
  readonly revision: number;
  readonly createdAt: string;
  readonly verified: boolean;
}

export interface SnapshotList {
  readonly snapshots: readonly SnapshotSummary[];
  readonly truncated: boolean;
}

export interface AccountTotal {
  readonly id: string;
  readonly name: string;
  readonly kind: 'revenue' | 'expense' | 'balance';
  readonly rows: number;
  readonly cents: string;
  readonly display: string;
}

export interface EditEvent {
  readonly revision: number;
  readonly adjustmentId: string;
  readonly oldCents: string;
  readonly newCents: string;
  readonly actorId: string;
  readonly actorName: string;
  readonly actorKind: 'user' | 'agent';
  readonly agentName: string | null;
  readonly createdAt: string;
}

export interface EditResult {
  readonly outcome: 'applied' | 'unchanged' | 'replayed';
  readonly revision: number;
  readonly currentRevision: number;
  readonly result: Result;
  readonly check: Check | null;
  readonly verified: boolean;
}

export interface ReplayReport {
  readonly snapshotId: string;
  readonly revisions: number;
  readonly sourceHashMatches: boolean;
  readonly mismatches: readonly { readonly revision: number; readonly field: string; readonly stored: string; readonly recomputed: string }[];
}

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly currentRevision: number | undefined;
  constructor(status: number, code: string, message: string, currentRevision?: number) {
    super(message);
    this.status = status;
    this.code = code;
    this.currentRevision = currentRevision;
  }
}

export interface RequestOptions {
  readonly method?: 'GET' | 'POST';
  readonly body?: unknown;
  readonly headers?: Readonly<Record<string, string>>;
  readonly signal?: AbortSignal;
}

/** Calls the API with the session's bearer token. Non-2xx responses become an ApiError with the server's message. */
export async function request<T>(token: string, path: string, options: RequestOptions = {}): Promise<T> {
  const headers: Record<string, string> = { accept: 'application/json', authorization: `Bearer ${token}`, ...options.headers };
  if (options.body !== undefined) headers['content-type'] = 'application/json';
  const init: RequestInit = { method: options.method ?? 'GET', headers, cache: 'no-store' };
  if (options.body !== undefined) init.body = JSON.stringify(options.body);
  if (options.signal) init.signal = options.signal;

  const response = await fetch(path, init);
  const text = await response.text();
  let body: unknown = null;
  try {
    body = text === '' ? null : JSON.parse(text);
  } catch {
    body = null;
  }
  if (!response.ok) {
    const error = (body as { error?: { code?: string; message?: string; currentRevision?: number } } | null)?.error;
    throw new ApiError(
      response.status,
      error?.code ?? `http-${response.status}`,
      error?.message ?? 'The server could not complete the request.',
      error?.currentRevision,
    );
  }
  return body as T;
}
