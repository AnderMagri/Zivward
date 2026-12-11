/*
 * LedgeFast HTTP API (Phase 0, with the Phase 1 form mapping).
 *  - Every request runs in one database transaction bound to the caller's tenant; PostgreSQL enforces isolation.
 *  - Figures come only from @zivward/engine through @zivward/db. Responses say whether they are verified.
 *  - Money crosses the wire as integer cents in decimal strings, never as JSON numbers.
 *  - Edits need If-Match (the revision being edited) and Idempotency-Key; a stale revision is a 409, not an overwrite.
 *    The same holds for the form mapping, which has its own revision per company.
 *  - This file does not depend on Node: server.ts serves it over Node's http server, and the in-browser demo calls
 *    handleRequest directly. It must stay free of Node-only modules (node:*, Buffer, process).
 */
import {
  accountTotals,
  applyEdit,
  applyMappingChanges,
  createCompany,
  createSnapshot,
  DbError,
  getSnapshot,
  getTenantName,
  getUser,
  listCompanies,
  listEvents,
  listSnapshots,
  replaySnapshot,
  snapshotForm,
  withTenant,
  type Basis,
  type SnapshotForm,
  type SnapshotView,
  type Sql,
  type TxOptions,
  type UserRole,
} from '@zivward/db';
import { ENGINE_VERSION, FORM_1120_2025, FORM_LINES, formatUSD, MAX_INPUT_CENTS, RULES_VERSION, type AccountKind, type Figures, type FormLine, type LineSource } from '@zivward/engine';
import type { Authenticate, Identity, RequestHeaders } from './identity.ts';

export interface ApiOptions {
  readonly sql: Sql;
  readonly authenticate: Authenticate;
  /** Role to assume per transaction when the connection is not already the app role (PGlite, tests). */
  readonly dbRole?: TxOptions['role'];
  /** Largest request body accepted, in bytes. Default 32 MiB (about 300,000 ledger rows). */
  readonly maxBodyBytes?: number;
}

/** One HTTP request, whatever carries it (Node's http server, or the in-browser demo). */
export interface ApiRequest {
  readonly method: string;
  /** Path and query, for example /v1/snapshots. */
  readonly url: string;
  readonly headers: RequestHeaders;
  /** The body as UTF-8 text, or null once it is longer than `limit` bytes. Called only for POST, after sign-in. */
  readBody(limit: number): Promise<string | null>;
}

/** The reply to send. The transport adds Content-Length. */
export interface ApiResponse {
  readonly status: number;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: string;
}

class HttpError extends Error {
  readonly status: number;
  readonly code: string;
  readonly extra: Record<string, unknown>;
  constructor(status: number, code: string, message: string, extra: Record<string, unknown> = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.extra = extra;
  }
}

const CAN_EDIT: readonly UserRole[] = ['admin', 'preparer'];
const CAN_AUDIT: readonly UserRole[] = ['admin', 'reviewer'];

// ------------------------------------------------------------------------------------------------ input parsing

const CENTS_TEXT = /^-?(0|[1-9]\d{0,17})$/;
function cents(value: unknown, what: string): bigint {
  if (typeof value !== 'string' || !CENTS_TEXT.test(value)) {
    throw new HttpError(422, 'invalid-amount', `${what} must be integer cents as a string, for example "-190000000".`);
  }
  const amount = BigInt(value);
  if (amount > MAX_INPUT_CENTS || amount < -MAX_INPUT_CENTS) throw new HttpError(422, 'amount-out-of-range', `${what} must be within ±$10 trillion.`);
  return amount;
}

// Control characters and unpaired surrogates: PostgreSQL rejects NUL, and the driver rewrites unpaired surrogates,
// so the stored text would no longer match its fingerprint.
const UNSAFE_TEXT = /[\p{Cc}\p{Cs}]/u;
function text(value: unknown, what: string, max = 200, min = 1): string {
  if (typeof value !== 'string' || value.length < min || value.length > max) {
    throw new HttpError(422, 'invalid-field', `${what} must be text of ${min}–${max} characters.`);
  }
  if (UNSAFE_TEXT.test(value)) throw new HttpError(422, 'invalid-field', `${what} contains control characters or invalid Unicode.`);
  return value;
}

function list(value: unknown, what: string, max: number): unknown[] {
  if (!Array.isArray(value) || value.length > max) throw new HttpError(422, 'invalid-field', `${what} must be a list of at most ${max} items.`);
  return value;
}

function record(value: unknown, what: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new HttpError(422, 'invalid-field', `${what} must be an object.`);
  return value as Record<string, unknown>;
}

async function readJson(request: ApiRequest, limit: number): Promise<Record<string, unknown>> {
  const type = request.headers['content-type'] ?? '';
  if (!/^application\/json(;|$)/i.test(type)) throw new HttpError(415, 'unsupported-media-type', 'Send JSON with Content-Type: application/json.');
  const declared = Number(request.headers['content-length'] ?? 0);
  if (declared > limit) throw new HttpError(413, 'body-too-large', 'Request body is too large.');
  const text = await request.readBody(limit);
  if (text === null) throw new HttpError(413, 'body-too-large', 'Request body is too large.');
  try {
    return record(JSON.parse(text), 'Body');
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw new HttpError(400, 'invalid-json', 'Body is not valid JSON.');
  }
}

// ------------------------------------------------------------------------------------------------ output

const money = (figures: Figures) => ({
  cents: Object.fromEntries(Object.entries(figures).map(([k, v]) => [k, v.toString()])),
  display: Object.fromEntries(Object.entries(figures).map(([k, v]) => [k, formatUSD(v)])),
});

function snapshotBody(view: SnapshotView) {
  return {
    id: view.id,
    companyId: view.companyId,
    companyName: view.companyName,
    periodEnd: view.periodEnd,
    basis: view.basis,
    label: view.label,
    rateBps: view.rateBps,
    revision: view.revision,
    sourceHash: view.sourceHash,
    createdBy: view.createdBy,
    createdAt: view.createdAt,
    adjustments: view.adjustments.map((a) => ({ id: a.id, label: a.label, cents: a.cents.toString(), display: formatUSD(a.cents) })),
    result: { ...view.result, figures: money(view.result.figures) },
    check: view.check,
    // Clients must not present figures as final unless this is true.
    verified: view.verified,
  };
}

const lineBody = (l: FormLine) => ({ id: l.id, schedule: l.schedule, line: l.line, label: l.label, part: l.part, accepts: l.accepts, less: l.less });

/** A snapshot's accounts with their form lines. Account amounts are debit-positive, except revenue (credit-positive). */
function mappingBody(view: SnapshotForm) {
  return {
    catalog: FORM_1120_2025,
    snapshotId: view.snapshot.id,
    companyId: view.snapshot.companyId,
    companyName: view.snapshot.companyName,
    periodEnd: view.snapshot.periodEnd,
    label: view.snapshot.label,
    revision: view.mapping.revision,
    accounts: view.accounts.map((a) => {
      const mapped = view.mapping.lines.get(a.id);
      return {
        id: a.id, name: a.name, kind: a.kind, typeText: a.typeText, rows: a.rows, cents: a.cents.toString(), display: formatUSD(a.cents),
        line: mapped?.lineId ?? null, suggestion: a.suggestion,
        setBy: mapped?.setBy ?? null, agentName: mapped?.agentName ?? null, setAt: mapped?.setAt ?? null,
      };
    }),
    // The lines an account can go to; computed lines are listed by the form endpoint.
    lines: FORM_LINES.filter((l) => l.accepts !== null).map(lineBody),
  };
}

const sourceBody = (s: LineSource) => ({ kind: s.kind, id: s.id, label: s.label, cents: s.cents.toString(), display: formatUSD(s.cents) });

/** The form built from the mapping. Amounts are null unless every account is mapped and every check passes; nothing at
    all is shown from a snapshot whose figures are not verified. */
function formBody(view: SnapshotForm) {
  const form = view.form;
  return {
    catalog: FORM_1120_2025,
    snapshotId: view.snapshot.id,
    snapshotRevision: view.snapshot.revision,
    mappingRevision: view.mapping.revision,
    verified: view.snapshot.verified,
    complete: form?.complete ?? false,
    ready: form?.ready ?? false,
    accounts: view.accounts.length,
    unmapped: form?.unmapped ?? [],
    problems: form?.problems ?? [],
    checks: form?.checks ?? [],
    warnings: form?.warnings ?? [],
    lines: form
      ? form.lines.map((l) => ({
          ...lineBody(l.line), formula: l.formula,
          cents: l.cents === null ? null : l.cents.toString(), display: l.cents === null ? null : formatUSD(l.cents),
          sources: l.sources.map(sourceBody),
        }))
      : FORM_LINES.map((l) => ({ ...lineBody(l), formula: null, cents: null, display: null, sources: [] })),
  };
}

function respond(status: number, body: unknown, headers: Record<string, string> = {}): ApiResponse {
  return {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...headers },
    body: JSON.stringify(body, (_k, v: unknown) => (typeof v === 'bigint' ? v.toString() : v)),
  };
}

const etag = (revision: number) => `"${revision}"`;

function ifMatchRevision(request: ApiRequest): number {
  const header = request.headers['if-match'];
  if (typeof header !== 'string') throw new HttpError(428, 'revision-required', 'Send If-Match with the revision you are editing, for example If-Match: "3".');
  const match = /^"(\d{1,9})"$/.exec(header.trim());
  if (!match) throw new HttpError(400, 'invalid-if-match', 'If-Match must be a quoted revision number, for example "3".');
  return Number(match[1]);
}

function idempotencyKey(request: ApiRequest): string {
  const header = request.headers['idempotency-key'];
  if (typeof header !== 'string' || !/^[A-Za-z0-9._:-]{8,200}$/.test(header)) {
    throw new HttpError(400, 'idempotency-key-required', 'Send an Idempotency-Key header of 8–200 letters, digits, dots, colons, dashes or underscores.');
  }
  return header;
}

// ------------------------------------------------------------------------------------------------ routes

const SNAPSHOT_PATH = /^\/v1\/snapshots\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?:\/(edits|events|replay|accounts|mapping|form))?$/;

function requireRole(role: UserRole, allowed: readonly UserRole[]): void {
  if (!allowed.includes(role)) throw new HttpError(403, 'forbidden', 'Your role does not allow this action.');
}

interface Reply {
  readonly status: number;
  readonly body: unknown;
  readonly headers?: Record<string, string>;
}
const reply = (status: number, body: unknown, headers?: Record<string, string>): Reply => (headers ? { status, body, headers } : { status, body });

/** Runs one request in one tenant transaction and returns the reply; the caller sends it only after the commit. */
async function route(options: ApiOptions, identity: Identity, request: ApiRequest, path: string): Promise<Reply> {
  const method = request.method;
  const limit = options.maxBodyBytes ?? 32 * 1024 * 1024;
  const snapshotMatch = SNAPSHOT_PATH.exec(path);
  const postsTo = path === '/v1/companies' || path === '/v1/snapshots' || (snapshotMatch !== null && (snapshotMatch[2] === 'edits' || snapshotMatch[2] === 'mapping'));
  if (method === 'POST' && !postsTo) throw new HttpError(404, 'not-found', 'No such endpoint.');
  // Read the body before opening a transaction, so a slow client never holds a database connection.
  const body = method === 'POST' ? await readJson(request, limit) : {};

  return withTenant(options.sql, identity.tenantId, async (tx): Promise<Reply> => {
    const user = await getUser(tx, identity.userId);
    if (!user) throw new HttpError(401, 'unauthenticated', 'Sign in again.');

    if (method === 'GET' && path === '/v1/me') {
      return reply(200, {
        userId: user.id,
        displayName: user.displayName,
        email: user.email,
        role: user.role,
        actorKind: identity.actorKind,
        agentName: identity.agentName ?? null,
        tenantName: await getTenantName(tx),
      });
    }

    if (method === 'GET' && path === '/v1/companies') {
      return reply(200, { companies: await listCompanies(tx) });
    }

    if (method === 'POST' && path === '/v1/companies') {
      requireRole(user.role, CAN_EDIT);
      const id = await createCompany(tx, { name: text(body.name, 'name') });
      return reply(201, { id });
    }

    if (method === 'GET' && path === '/v1/snapshots') {
      return reply(200, await listSnapshots(tx));
    }

    if (method === 'POST' && path === '/v1/snapshots') {
      requireRole(user.role, CAN_EDIT);
      const basis = body.basis;
      if (basis !== 'accrual' && basis !== 'cash' && basis !== 'tax') throw new HttpError(422, 'invalid-field', 'basis must be accrual, cash or tax.');
      if (typeof body.rateBps !== 'number') throw new HttpError(422, 'invalid-field', 'rateBps must be a number of basis points.');
      const view = await createSnapshot(tx, {
        companyId: text(body.companyId, 'companyId', 36, 36),
        periodEnd: text(body.periodEnd, 'periodEnd', 10, 10),
        basis: basis as Basis,
        label: body.label === undefined ? '' : text(body.label, 'label', 200, 0),
        rateBps: body.rateBps,
        createdBy: user.id,
        accounts: list(body.accounts, 'accounts', 10_000).map((item, i) => {
          const a = record(item, `accounts[${i}]`);
          return {
            id: text(a.id, `accounts[${i}].id`, 64),
            name: text(a.name, `accounts[${i}].name`, 200, 0),
            kind: text(a.kind, `accounts[${i}].kind`, 7) as AccountKind,
            // The file's own account type, a hint for form-line suggestions.
            ...(a.typeText === undefined ? {} : { typeText: text(a.typeText, `accounts[${i}].typeText`, 64, 0) }),
          };
        }),
        rows: list(body.rows, 'rows', 1_000_000).map((item, i) => {
          const r = record(item, `rows[${i}]`);
          return { account: text(r.account, `rows[${i}].account`, 64), region: r.region === undefined ? '' : text(r.region, `rows[${i}].region`, 64, 0), cents: cents(r.cents, `rows[${i}].cents`) };
        }),
        adjustments: list(body.adjustments, 'adjustments', 1_000).map((item, i) => {
          const a = record(item, `adjustments[${i}]`);
          return { id: text(a.id, `adjustments[${i}].id`, 64), label: text(a.label, `adjustments[${i}].label`, 200, 0), cents: cents(a.cents, `adjustments[${i}].cents`) };
        }),
      });
      return reply(201, snapshotBody(view), { etag: etag(view.revision) });
    }

    if (snapshotMatch) {
      const [, snapshotId, action] = snapshotMatch as unknown as [string, string, string | undefined];
      if (method === 'GET' && action === undefined) {
        const view = await getSnapshot(tx, snapshotId);
        if (!view) throw new HttpError(404, 'not-found', 'Snapshot not found.');
        return reply(200, snapshotBody(view), { etag: etag(view.revision) });
      }
      if (method === 'GET' && action === 'events') {
        if (!(await getSnapshot(tx, snapshotId))) throw new HttpError(404, 'not-found', 'Snapshot not found.');
        const events = await listEvents(tx, snapshotId);
        return reply(200, { events: events.map((e) => ({ ...e, oldCents: e.oldCents.toString(), newCents: e.newCents.toString() })) });
      }
      if (method === 'GET' && action === 'accounts') {
        const totals = await accountTotals(tx, snapshotId);
        if (!totals) throw new HttpError(404, 'not-found', 'Snapshot not found.');
        return reply(200, { accounts: totals.map((a) => ({ ...a, cents: a.cents.toString(), display: formatUSD(a.cents) })) });
      }
      if (method === 'GET' && (action === 'mapping' || action === 'form')) {
        const view = await snapshotForm(tx, snapshotId);
        if (!view) throw new HttpError(404, 'not-found', 'Snapshot not found.');
        return action === 'mapping' ? reply(200, mappingBody(view), { etag: etag(view.mapping.revision) }) : reply(200, formBody(view));
      }
      if (method === 'POST' && action === 'mapping') {
        requireRole(user.role, CAN_EDIT);
        const outcome = await applyMappingChanges(tx, {
          snapshotId,
          expectedRevision: ifMatchRevision(request),
          changes: list(body.changes, 'changes', 10_000).map((item, i) => {
            const c = record(item, `changes[${i}]`);
            return { account: text(c.account, `changes[${i}].account`, 64), line: c.line === null ? null : text(c.line, `changes[${i}].line`, 16) };
          }),
          actorId: user.id,
          actorKind: identity.actorKind,
          ...(identity.agentName === undefined ? {} : { agentName: identity.agentName }),
          idempotencyKey: idempotencyKey(request),
        });
        const view = (await snapshotForm(tx, snapshotId))!;
        // `revision` (and the ETag) is the current mapping revision, to edit from next; `savedRevision` is the one this
        // request produced or, for a retry, produced earlier.
        return reply(outcome.outcome === 'applied' ? 201 : 200, { outcome: outcome.outcome, savedRevision: outcome.revision, ...mappingBody(view) },
          { etag: etag(view.mapping.revision) });
      }
      if (method === 'GET' && action === 'replay') {
        requireRole(user.role, CAN_AUDIT);
        return reply(200, await replaySnapshot(tx, snapshotId));
      }
      if (method === 'POST' && action === 'edits') {
        requireRole(user.role, CAN_EDIT);
        const outcome = await applyEdit(tx, {
          snapshotId,
          expectedRevision: ifMatchRevision(request),
          adjustmentId: text(body.adjustmentId, 'adjustmentId', 64),
          cents: cents(body.cents, 'cents'),
          actorId: user.id,
          actorKind: identity.actorKind,
          ...(identity.agentName === undefined ? {} : { agentName: identity.agentName }),
          idempotencyKey: idempotencyKey(request),
        });
        const status = outcome.outcome === 'applied' ? 201 : 200;
        return reply(status, {
          outcome: outcome.outcome,
          // The revision this edit produced (for a replay, the original one). The ETag is always the snapshot's
          // current revision, so a client can edit again from it.
          revision: outcome.revision,
          currentRevision: outcome.currentRevision,
          result: { ...outcome.result, figures: money(outcome.result.figures) },
          check: outcome.check,
          verified: outcome.check?.status === 'matched' && outcome.check.revision === outcome.revision,
        }, { etag: etag(outcome.currentRevision) });
      }
    }
    throw new HttpError(404, 'not-found', 'No such endpoint.');
  }, options.dbRole === undefined ? {} : { role: options.dbRole });
}

const DB_STATUS: Record<DbError['code'], number> = {
  'not-found': 404,
  conflict: 409,
  'invalid-input': 422,
  'idempotency-key-reused': 422,
  integrity: 500,
};

/** Answers one request. Never throws: every failure becomes an error reply, without internal details. */
export async function handleRequest(options: ApiOptions, request: ApiRequest): Promise<ApiResponse> {
  try {
    const url = new URL(request.url, 'http://localhost');
    if (request.method === 'GET' && url.pathname === '/v1/health') {
      return respond(200, { ok: true, engineVersion: ENGINE_VERSION, rulesVersion: RULES_VERSION });
    }
    const identity = await options.authenticate(request);
    if (!identity) throw new HttpError(401, 'unauthenticated', 'Send a valid bearer token.');
    const { status, body, headers } = await route(options, identity, request, url.pathname);
    return respond(status, body, headers);
  } catch (error) {
    if (error instanceof HttpError) {
      return respond(error.status, { error: { code: error.code, message: error.message, ...error.extra } });
    }
    if (error instanceof DbError) {
      const status = DB_STATUS[error.code];
      const message = status === 500 ? 'The stored records failed an integrity check. The figures are withheld.' : error.message;
      return respond(status, {
        error: { code: error.code, message, ...(error.currentRevision === undefined ? {} : { currentRevision: error.currentRevision }) },
      });
    }
    // Never echo internal errors (SQL, stack traces) to the client.
    console.error('Unhandled API error', error);
    return respond(500, { error: { code: 'internal', message: 'Something went wrong. Nothing was changed.' } });
  }
}
