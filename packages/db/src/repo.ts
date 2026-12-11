/*
 * Tenant-scoped data access. Every function here expects a transaction opened by `withTenant`, so row-level
 * security limits it to one tenant. Figures come only from @zivward/engine; this layer stores and replays them.
 */
import { randomUUID } from 'node:crypto';
import {
  createBook,
  ENGINE_VERSION,
  EngineError,
  FIGURE_NAMES,
  RULES_VERSION,
  type AccountKind,
  type Book,
  type FigureName,
  type Figures,
} from '@zivward/engine';
import { DbError } from './errors.ts';
import { inputHash, sourceHash } from './hash.ts';
import { isUuid, withTenant, type Sql, type TxOptions } from './sql.ts';

export type UserRole = 'admin' | 'reviewer' | 'preparer' | 'viewer';
export type Basis = 'accrual' | 'cash' | 'tax';

export interface AccountInput {
  readonly id: string;
  readonly name: string;
  readonly kind: AccountKind;
  /** The file's own account type, a hint for form-line suggestions. Not part of the source fingerprint. */
  readonly typeText?: string;
}
export interface RowInput { readonly account: string; readonly cents: bigint; readonly region?: string }
export interface AdjustmentInput { readonly id: string; readonly label: string; readonly cents: bigint }

export interface SnapshotInput {
  readonly companyId: string;
  /** YYYY-MM-DD */
  readonly periodEnd: string;
  readonly basis: Basis;
  readonly label?: string;
  readonly rateBps: number;
  readonly accounts: readonly AccountInput[];
  readonly rows: readonly RowInput[];
  readonly adjustments: readonly AdjustmentInput[];
  readonly createdBy: string;
}

export interface StoredResult {
  readonly revision: number;
  readonly engineVersion: string;
  readonly rulesVersion: string;
  readonly inputHash: string;
  readonly figures: Figures;
  readonly computedAt: string;
}

export interface StoredCheck {
  readonly revision: number;
  readonly status: 'matched' | 'mismatch' | 'invalid-source';
  readonly fields: readonly string[];
  readonly engineVersion: string;
  readonly checkedAt: string;
}

export interface SnapshotView {
  readonly id: string;
  readonly companyId: string;
  readonly companyName: string;
  readonly periodEnd: string;
  readonly basis: Basis;
  readonly label: string;
  readonly rateBps: number;
  readonly revision: number;
  readonly sourceHash: string;
  readonly createdBy: string;
  readonly createdAt: string;
  readonly adjustments: readonly { readonly id: string; readonly label: string; readonly cents: bigint }[];
  readonly result: StoredResult;
  readonly check: StoredCheck | null;
  /** True only when a recheck matched for exactly the revision shown. Anything else must not be shown as final. */
  readonly verified: boolean;
}

export interface EditInput {
  readonly snapshotId: string;
  /** The revision the editor was looking at. A different current revision is a conflict, never a silent overwrite. */
  readonly expectedRevision: number;
  readonly adjustmentId: string;
  readonly cents: bigint;
  readonly actorId: string;
  readonly actorKind: 'user' | 'agent';
  /** Required when actorKind is 'agent': the agent acting for actorId. */
  readonly agentName?: string;
  /** Client-chosen key, unique per intended change. A retry with the same key returns the original outcome. */
  readonly idempotencyKey: string;
}

export interface EditOutcome {
  /**
   * applied: new revision. replayed: retry of an earlier applied request (its original result).
   * unchanged: the value was already set; nothing is recorded, so a retry after someone else's edit is a conflict.
   */
  readonly outcome: 'applied' | 'unchanged' | 'replayed';
  /** The revision this request produced or found. */
  readonly revision: number;
  /** The snapshot's revision now; differs from `revision` only for a replay of an older edit. */
  readonly currentRevision: number;
  readonly result: StoredResult;
  readonly check: StoredCheck | null;
}

export interface EditEvent {
  readonly revision: number;
  readonly adjustmentId: string;
  readonly oldCents: bigint;
  readonly newCents: bigint;
  readonly actorId: string;
  /** The editor's display name, for the audit log. */
  readonly actorName: string;
  readonly actorKind: 'user' | 'agent';
  readonly agentName: string | null;
  readonly createdAt: string;
}

export interface ReplayReport {
  readonly snapshotId: string;
  readonly revisions: number;
  readonly sourceHashMatches: boolean;
  readonly mismatches: readonly { readonly revision: number; readonly field: string; readonly stored: string; readonly recomputed: string }[];
}

const ISO = (column: string) => `to_char(${column}, 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;
const ROW_CHUNK = 5_000;

function pgCode(error: unknown): string | undefined {
  return typeof error === 'object' && error !== null && 'code' in error && typeof error.code === 'string' ? error.code : undefined;
}

function engine<T>(run: () => T): T {
  try {
    return run();
  } catch (error) {
    if (error instanceof EngineError) throw new DbError('invalid-input', `${error.code}: ${error.message}`);
    throw error;
  }
}

// PostgreSQL text cannot hold NUL, and drivers rewrite unpaired surrogates, which would break the source fingerprint.
const UNSAFE_TEXT = /[\p{Cc}\p{Cs}]/u;
function requireCleanText(values: Iterable<string | undefined>, what: string): void {
  for (const value of values) {
    if (value !== undefined && UNSAFE_TEXT.test(value)) throw new DbError('invalid-input', `${what} contain control characters or invalid Unicode.`);
  }
}

function requireUuid(value: string, what: string): void {
  if (!isUuid(value)) throw new DbError('not-found', `${what} not found.`);
}

// ---------------------------------------------------------------------------------------------- tenants, users

/** Platform-admin operation: creates a tenant and its first admin. Needs the owner role (the app role cannot). */
export async function createTenant(
  sql: Sql,
  input: { readonly name: string; readonly admin: { readonly email: string; readonly displayName: string } },
  options: TxOptions = {},
): Promise<{ tenantId: string; adminUserId: string }> {
  const tenantId = randomUUID();
  return withTenant(
    sql,
    tenantId,
    async (tx) => {
      await tx.query('INSERT INTO ledgerfast.tenants (id, name) VALUES ($1, $2)', [tenantId, input.name]);
      const adminUserId = await addUser(tx, { ...input.admin, role: 'admin' });
      return { tenantId, adminUserId };
    },
    options,
  );
}

export async function addUser(tx: Sql, input: { readonly email: string; readonly displayName: string; readonly role: UserRole }): Promise<string> {
  const { rows } = await tx.query<{ id: string }>(
    `INSERT INTO ledgerfast.users (tenant_id, email, display_name, role)
     VALUES (ledgerfast.current_tenant(), $1, $2, $3) RETURNING id`,
    [input.email.trim().toLowerCase(), input.displayName, input.role],
  );
  return rows[0]!.id;
}

export async function getUser(tx: Sql, userId: string): Promise<{ id: string; email: string; displayName: string; role: UserRole } | null> {
  if (!isUuid(userId)) return null;
  const { rows } = await tx.query<{ id: string; email: string; display_name: string; role: UserRole }>(
    'SELECT id, email, display_name, role FROM ledgerfast.users WHERE id = $1',
    [userId],
  );
  const row = rows[0];
  return row ? { id: row.id, email: row.email, displayName: row.display_name, role: row.role } : null;
}

/** The current tenant's display name. */
export async function getTenantName(tx: Sql): Promise<string | null> {
  const { rows } = await tx.query<{ name: string }>('SELECT name FROM ledgerfast.tenants');
  return rows[0]?.name ?? null;
}

export async function createCompany(tx: Sql, input: { readonly name: string }): Promise<string> {
  const { rows } = await tx.query<{ id: string }>(
    'INSERT INTO ledgerfast.companies (tenant_id, name) VALUES (ledgerfast.current_tenant(), $1) RETURNING id',
    [input.name],
  );
  return rows[0]!.id;
}

// ---------------------------------------------------------------------------------------------- snapshots

export async function createSnapshot(tx: Sql, input: SnapshotInput): Promise<SnapshotView> {
  requireUuid(input.companyId, 'Company');
  requireUuid(input.createdBy, 'User');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.periodEnd)) throw new DbError('invalid-input', 'Period end must be YYYY-MM-DD.');
  requireCleanText([input.label], 'The label must not');
  requireCleanText(input.accounts.flatMap((a) => [a.id, a.name, a.typeText]), 'Account IDs, names and types must not');
  requireCleanText(input.rows.flatMap((r) => [r.account, r.region]), 'Ledger rows must not');
  requireCleanText(input.adjustments.flatMap((a) => [a.id, a.label]), 'Adjustment IDs and labels must not');
  // The engine validates accounts, rows, amounts, adjustments and the rate before anything is written.
  const book = engine(() => createBook({ accounts: input.accounts, rows: input.rows, adjustments: input.adjustments, rateBps: input.rateBps }));
  const rows = input.rows.map((row) => ({ account: row.account, region: row.region ?? '', cents: row.cents }));
  const hash = sourceHash({ rateBps: input.rateBps, accounts: input.accounts, rows, adjustments: input.adjustments });

  let snapshotId: string;
  try {
    const inserted = await tx.query<{ id: string }>(
      `INSERT INTO ledgerfast.snapshots (tenant_id, company_id, period_end, basis, label, rate_bps, source_hash, created_by)
       VALUES (ledgerfast.current_tenant(), $1, $2::date, $3, $4, $5, $6, $7) RETURNING id`,
      [input.companyId, input.periodEnd, input.basis, input.label ?? '', input.rateBps, hash, input.createdBy],
    );
    snapshotId = inserted.rows[0]!.id;
  } catch (error) {
    // A composite (tenant_id, id) key never matches a row from another tenant, so this reveals nothing about one.
    if (pgCode(error) === '23503') throw new DbError('not-found', 'Company or user not found.');
    if (pgCode(error) === '23514' || pgCode(error) === '22007' || pgCode(error) === '22008') {
      throw new DbError('invalid-input', 'Snapshot details are not valid.');
    }
    throw error;
  }

  try {
    await tx.query(
      `INSERT INTO ledgerfast.snapshot_accounts (tenant_id, snapshot_id, account_id, name, kind, type_text)
       SELECT ledgerfast.current_tenant(), $1, a, n, k, y FROM unnest($2::text[], $3::text[], $4::text[], $5::text[]) AS t(a, n, k, y)`,
      [snapshotId, input.accounts.map((a) => a.id), input.accounts.map((a) => a.name), input.accounts.map((a) => a.kind), input.accounts.map((a) => a.typeText ?? '')],
    );
    for (let start = 0; start < rows.length; start += ROW_CHUNK) {
      const chunk = rows.slice(start, start + ROW_CHUNK);
      await tx.query(
        `INSERT INTO ledgerfast.ledger_rows (tenant_id, snapshot_id, line, account_id, region, cents)
         SELECT ledgerfast.current_tenant(), $1, l, a, r, c FROM unnest($2::int[], $3::text[], $4::text[], $5::bigint[]) AS t(l, a, r, c)`,
        [snapshotId, chunk.map((_, i) => start + i + 1), chunk.map((r) => r.account), chunk.map((r) => r.region), chunk.map((r) => r.cents.toString())],
      );
    }
    await tx.query(
      `INSERT INTO ledgerfast.snapshot_adjustments (tenant_id, snapshot_id, adjustment_id, label, initial_cents)
       SELECT ledgerfast.current_tenant(), $1, i, l, c FROM unnest($2::text[], $3::text[], $4::bigint[]) AS t(i, l, c)`,
      [snapshotId, input.adjustments.map((a) => a.id), input.adjustments.map((a) => a.label), input.adjustments.map((a) => a.cents.toString())],
    );
  } catch (error) {
    if (pgCode(error) === '23514') throw new DbError('invalid-input', 'An account, row or adjustment field is too long or empty.');
    throw error;
  }

  await recordResult(tx, snapshotId, hash, book, input.adjustments.map((a) => a.id));
  return (await getSnapshot(tx, snapshotId))!;
}

async function recordResult(tx: Sql, snapshotId: string, hash: string, book: Book, adjustmentIds: readonly string[]): Promise<void> {
  const { revision, figures } = book.current();
  const verification = book.verify();
  const values = new Map(adjustmentIds.map((id) => [id, book.adjustment(id)]));
  const fingerprint = inputHash({ sourceHash: hash, adjustments: values, engineVersion: ENGINE_VERSION, rulesVersion: RULES_VERSION });
  await tx.query(
    `INSERT INTO ledgerfast.results (tenant_id, snapshot_id, revision, engine_version, rules_version, input_hash,
       revenue, expenses, book_income, net_adjustments, taxable_income, illustrative_tax)
     VALUES (ledgerfast.current_tenant(), $1, $2, $3, $4, $5, $6::bigint, $7::bigint, $8::bigint, $9::bigint, $10::bigint, $11::bigint)`,
    [snapshotId, revision, ENGINE_VERSION, RULES_VERSION, fingerprint, ...FIGURE_NAMES.map((name) => figures[name].toString())],
  );
  await tx.query(
    `INSERT INTO ledgerfast.result_checks (tenant_id, snapshot_id, revision, status, fields, engine_version)
     VALUES (ledgerfast.current_tenant(), $1, $2, $3, $4::text[], $5)`,
    [snapshotId, revision, verification.status, verification.status === 'mismatch' ? [...verification.fields] : [], ENGINE_VERSION],
  );
}

interface SnapshotRow {
  id: string; company_id: string; period_end: string; basis: Basis; label: string; rate_bps: number;
  revision: number; source_hash: string; created_by: string; created_at: string;
}
const SNAPSHOT_COLUMNS = `id, company_id, period_end::text AS period_end, basis, label, rate_bps, revision, source_hash, created_by,
  ${ISO('created_at')} AS created_at`;

interface ResultRow {
  revision: number; engine_version: string; rules_version: string; input_hash: string; computed_at: string;
  revenue: string; expenses: string; book_income: string; net_adjustments: string; taxable_income: string; illustrative_tax: string;
}
const RESULT_COLUMNS = `revision, engine_version, rules_version, input_hash, ${ISO('computed_at')} AS computed_at,
  revenue::text AS revenue, expenses::text AS expenses, book_income::text AS book_income, net_adjustments::text AS net_adjustments,
  taxable_income::text AS taxable_income, illustrative_tax::text AS illustrative_tax`;

function toResult(row: ResultRow): StoredResult {
  return {
    revision: row.revision,
    engineVersion: row.engine_version,
    rulesVersion: row.rules_version,
    inputHash: row.input_hash,
    computedAt: row.computed_at,
    figures: {
      revenue: BigInt(row.revenue),
      expenses: BigInt(row.expenses),
      bookIncome: BigInt(row.book_income),
      netAdjustments: BigInt(row.net_adjustments),
      taxableIncome: BigInt(row.taxable_income),
      illustrativeTax: BigInt(row.illustrative_tax),
    },
  };
}

interface CheckRow { revision: number; status: StoredCheck['status']; fields: string[]; engine_version: string; checked_at: string }
const CHECK_COLUMNS = `revision, status, fields, engine_version, ${ISO('checked_at')} AS checked_at`;
const toCheck = (row: CheckRow): StoredCheck => ({
  revision: row.revision, status: row.status, fields: row.fields, engineVersion: row.engine_version, checkedAt: row.checked_at,
});

async function resultAt(tx: Sql, snapshotId: string, revision: number): Promise<{ result: StoredResult; check: StoredCheck | null }> {
  const results = await tx.query<ResultRow>(`SELECT ${RESULT_COLUMNS} FROM ledgerfast.results WHERE snapshot_id = $1 AND revision = $2`, [snapshotId, revision]);
  if (!results.rows[0]) throw new DbError('integrity', `Snapshot has no stored result for revision ${revision}.`);
  const checks = await tx.query<CheckRow>(`SELECT ${CHECK_COLUMNS} FROM ledgerfast.result_checks WHERE snapshot_id = $1 AND revision = $2`, [snapshotId, revision]);
  return { result: toResult(results.rows[0]), check: checks.rows[0] ? toCheck(checks.rows[0]) : null };
}

/** Reads a snapshot and its current figures without loading the ledger rows. Null when not visible to this tenant. */
export async function getSnapshot(tx: Sql, snapshotId: string): Promise<SnapshotView | null> {
  if (!isUuid(snapshotId)) return null;
  const { rows } = await tx.query<SnapshotRow>(`SELECT ${SNAPSHOT_COLUMNS} FROM ledgerfast.snapshots WHERE id = $1`, [snapshotId]);
  const snapshot = rows[0];
  if (!snapshot) return null;
  const adjustments = await tx.query<{ id: string; label: string; cents: string }>(
    `SELECT a.adjustment_id AS id, a.label,
       coalesce((SELECT e.new_cents FROM ledgerfast.edit_events e
                 WHERE e.tenant_id = a.tenant_id AND e.snapshot_id = a.snapshot_id AND e.adjustment_id = a.adjustment_id
                 ORDER BY e.revision DESC LIMIT 1), a.initial_cents)::text AS cents
     FROM ledgerfast.snapshot_adjustments a WHERE a.snapshot_id = $1 ORDER BY a.adjustment_id`,
    [snapshotId],
  );
  const { result, check } = await resultAt(tx, snapshotId, snapshot.revision);
  const company = await tx.query<{ name: string }>('SELECT name FROM ledgerfast.companies WHERE id = $1', [snapshot.company_id]);
  return {
    id: snapshot.id,
    companyId: snapshot.company_id,
    companyName: company.rows[0]?.name ?? '',
    periodEnd: snapshot.period_end,
    basis: snapshot.basis,
    label: snapshot.label,
    rateBps: snapshot.rate_bps,
    revision: snapshot.revision,
    sourceHash: snapshot.source_hash,
    createdBy: snapshot.created_by,
    createdAt: snapshot.created_at,
    adjustments: adjustments.rows.map((a) => ({ id: a.id, label: a.label, cents: BigInt(a.cents) })),
    result,
    check,
    verified: check !== null && check.status === 'matched' && check.revision === result.revision && result.revision === snapshot.revision,
  };
}

interface Source {
  readonly snapshot: SnapshotRow;
  readonly accounts: { id: string; name: string; kind: AccountKind }[];
  readonly rows: { account: string; region: string; cents: bigint }[];
  readonly adjustments: { id: string; label: string; cents: bigint }[];
  readonly events: EditEvent[];
}

async function loadSource(tx: Sql, snapshotId: string, lock: boolean): Promise<Source> {
  requireUuid(snapshotId, 'Snapshot');
  const meta = await tx.query<SnapshotRow>(
    `SELECT ${SNAPSHOT_COLUMNS} FROM ledgerfast.snapshots WHERE id = $1${lock ? ' FOR UPDATE' : ''}`,
    [snapshotId],
  );
  const snapshot = meta.rows[0];
  if (!snapshot) throw new DbError('not-found', 'Snapshot not found.');
  const [accounts, rows, adjustments] = [
    await tx.query<{ id: string; name: string; kind: AccountKind }>(
      'SELECT account_id AS id, name, kind FROM ledgerfast.snapshot_accounts WHERE snapshot_id = $1 ORDER BY account_id', [snapshotId]),
    await tx.query<{ account: string; region: string; cents: string }>(
      'SELECT account_id AS account, region, cents::text AS cents FROM ledgerfast.ledger_rows WHERE snapshot_id = $1 ORDER BY line', [snapshotId]),
    await tx.query<{ id: string; label: string; cents: string }>(
      'SELECT adjustment_id AS id, label, initial_cents::text AS cents FROM ledgerfast.snapshot_adjustments WHERE snapshot_id = $1 ORDER BY adjustment_id', [snapshotId]),
  ];
  return {
    snapshot,
    accounts: accounts.rows,
    rows: rows.rows.map((r) => ({ account: r.account, region: r.region, cents: BigInt(r.cents) })),
    adjustments: adjustments.rows.map((a) => ({ id: a.id, label: a.label, cents: BigInt(a.cents) })),
    events: await listEvents(tx, snapshotId),
  };
}

/** Applies one recorded event to a book, refusing anything that does not follow from the previous state. */
function applyEvent(book: Book, event: EditEvent): void {
  if (event.revision !== book.current().revision + 1) throw new DbError('integrity', `Edit events skip from revision ${book.current().revision} to ${event.revision}.`);
  if (book.adjustment(event.adjustmentId) !== event.oldCents) throw new DbError('integrity', `Event ${event.revision} does not follow from the previous value.`);
  book.setAdjustment(event.adjustmentId, event.newCents);
}

/** Rebuilds the book from its source rows and the full audit log. */
function rebuild(source: Source, upTo = source.snapshot.revision): Book {
  const book = engine(() => createBook({ accounts: source.accounts, rows: source.rows, adjustments: source.adjustments, rateBps: source.snapshot.rate_bps }));
  for (const event of source.events) {
    if (event.revision > upTo) break;
    applyEvent(book, event);
  }
  if (book.current().revision !== upTo) throw new DbError('integrity', `Audit log ends at revision ${book.current().revision}, snapshot is at ${upTo}.`);
  return book;
}

export interface SnapshotSummary {
  readonly id: string;
  readonly companyId: string;
  readonly companyName: string;
  readonly periodEnd: string;
  readonly basis: Basis;
  readonly label: string;
  readonly revision: number;
  readonly createdAt: string;
  readonly verified: boolean;
}

/**
 * The tenant's snapshots, newest period first, with whether the current revision's figures are verified.
 * `truncated` says more exist than were returned. (Paging arrives with the snapshot list screen.)
 */
export async function listSnapshots(tx: Sql, limit = 200): Promise<{ snapshots: SnapshotSummary[]; truncated: boolean }> {
  const take = Math.max(1, Math.min(limit, 1000));
  const { rows } = await tx.query<{
    id: string; company_id: string; company_name: string; period_end: string; basis: Basis; label: string;
    revision: number; created_at: string; verified: boolean;
  }>(
    `SELECT s.id, s.company_id, c.name AS company_name, s.period_end::text AS period_end, s.basis, s.label, s.revision,
       ${ISO('s.created_at')} AS created_at,
       EXISTS (SELECT FROM ledgerfast.result_checks k
               WHERE k.tenant_id = s.tenant_id AND k.snapshot_id = s.id AND k.revision = s.revision AND k.status = 'matched') AS verified
     FROM ledgerfast.snapshots s
     JOIN ledgerfast.companies c ON c.tenant_id = s.tenant_id AND c.id = s.company_id
     ORDER BY s.period_end DESC, s.created_at DESC, s.id
     LIMIT $1`,
    [take + 1],
  );
  return {
    snapshots: rows.slice(0, take).map((r) => ({
      id: r.id, companyId: r.company_id, companyName: r.company_name, periodEnd: r.period_end, basis: r.basis,
      label: r.label, revision: r.revision, createdAt: r.created_at, verified: r.verified,
    })),
    truncated: rows.length > take,
  };
}

export interface AccountTotal {
  readonly id: string;
  readonly name: string;
  readonly kind: AccountKind;
  /** The file's own account type, or '' when the file had none. */
  readonly typeText: string;
  readonly rows: number;
  readonly cents: bigint;
}

/** Per-account totals of a snapshot's ledger rows, for the trial-balance view. Null when not visible. */
export async function accountTotals(tx: Sql, snapshotId: string): Promise<AccountTotal[] | null> {
  if (!isUuid(snapshotId)) return null;
  const exists = await tx.query('SELECT 1 FROM ledgerfast.snapshots WHERE id = $1', [snapshotId]);
  if (exists.rows.length === 0) return null;
  const { rows } = await tx.query<{ id: string; name: string; kind: AccountKind; type_text: string; rows: number; cents: string }>(
    `SELECT a.account_id AS id, a.name, a.kind, a.type_text, count(r.line)::int AS rows, coalesce(sum(r.cents), 0)::text AS cents
     FROM ledgerfast.snapshot_accounts a
     LEFT JOIN ledgerfast.ledger_rows r
       ON r.tenant_id = a.tenant_id AND r.snapshot_id = a.snapshot_id AND r.account_id = a.account_id
     WHERE a.snapshot_id = $1
     GROUP BY a.account_id, a.name, a.kind, a.type_text
     ORDER BY a.account_id`,
    [snapshotId],
  );
  return rows.map((r) => ({ id: r.id, name: r.name, kind: r.kind, typeText: r.type_text, rows: r.rows, cents: BigInt(r.cents) }));
}

// ---------------------------------------------------------------------------------------------- edits

export async function applyEdit(tx: Sql, input: EditInput): Promise<EditOutcome> {
  requireUuid(input.snapshotId, 'Snapshot');
  if (input.actorKind === 'agent' ? !input.agentName : input.agentName !== undefined) {
    throw new DbError('invalid-input', 'An agent edit names the agent; a user edit does not.');
  }
  if (input.idempotencyKey.length < 8 || input.idempotencyKey.length > 200) {
    throw new DbError('invalid-input', 'Idempotency key must be 8–200 characters.');
  }
  // Lock the snapshot row: concurrent edits to one snapshot queue here instead of racing.
  const locked = await tx.query<{ revision: number }>('SELECT revision FROM ledgerfast.snapshots WHERE id = $1 FOR UPDATE', [input.snapshotId]);
  const current = locked.rows[0];
  if (!current) throw new DbError('not-found', 'Snapshot not found.');

  const earlier = await tx.query<{ revision: number; adjustment_id: string; new_cents: string }>(
    'SELECT revision, adjustment_id, new_cents::text AS new_cents FROM ledgerfast.edit_events WHERE snapshot_id = $1 AND idempotency_key = $2',
    [input.snapshotId, input.idempotencyKey],
  );
  if (earlier.rows[0]) {
    const event = earlier.rows[0];
    if (event.adjustment_id !== input.adjustmentId || BigInt(event.new_cents) !== input.cents) {
      throw new DbError('idempotency-key-reused', 'This idempotency key was already used for a different change.');
    }
    return { outcome: 'replayed', revision: event.revision, currentRevision: current.revision, ...(await resultAt(tx, input.snapshotId, event.revision)) };
  }
  if (current.revision !== input.expectedRevision) {
    throw new DbError('conflict', `The snapshot changed: you edited revision ${input.expectedRevision}, it is now at ${current.revision}.`, current.revision);
  }

  const source = await loadSource(tx, input.snapshotId, false);
  const book = rebuild(source);
  const previous = engine(() => book.adjustment(input.adjustmentId));
  engine(() => book.setAdjustment(input.adjustmentId, input.cents));
  if (book.current().revision === current.revision) {
    return { outcome: 'unchanged', revision: current.revision, currentRevision: current.revision, ...(await resultAt(tx, input.snapshotId, current.revision)) };
  }
  const revision = book.current().revision;

  try {
    await tx.query(
      `INSERT INTO ledgerfast.edit_events (tenant_id, snapshot_id, revision, adjustment_id, old_cents, new_cents,
         actor_id, actor_kind, agent_name, idempotency_key)
       VALUES (ledgerfast.current_tenant(), $1, $2, $3, $4::bigint, $5::bigint, $6, $7, $8, $9)`,
      [input.snapshotId, revision, input.adjustmentId, previous.toString(), input.cents.toString(),
        input.actorId, input.actorKind, input.agentName ?? null, input.idempotencyKey],
    );
  } catch (error) {
    if (pgCode(error) === '23503' || pgCode(error) === '22P02') throw new DbError('not-found', 'User not found.');
    throw error;
  }
  await recordResult(tx, input.snapshotId, source.snapshot.source_hash, book, source.adjustments.map((a) => a.id));
  await tx.query('UPDATE ledgerfast.snapshots SET revision = $2 WHERE id = $1', [input.snapshotId, revision]);
  return { outcome: 'applied', revision, currentRevision: revision, ...(await resultAt(tx, input.snapshotId, revision)) };
}

export async function listEvents(tx: Sql, snapshotId: string): Promise<EditEvent[]> {
  if (!isUuid(snapshotId)) return [];
  const { rows } = await tx.query<{
    revision: number; adjustment_id: string; old_cents: string; new_cents: string;
    actor_id: string; actor_name: string; actor_kind: 'user' | 'agent'; agent_name: string | null; created_at: string;
  }>(
    `SELECT e.revision, e.adjustment_id, e.old_cents::text AS old_cents, e.new_cents::text AS new_cents, e.actor_id,
       u.display_name AS actor_name, e.actor_kind, e.agent_name, ${ISO('e.created_at')} AS created_at
     FROM ledgerfast.edit_events e
     JOIN ledgerfast.users u ON u.tenant_id = e.tenant_id AND u.id = e.actor_id
     WHERE e.snapshot_id = $1 ORDER BY e.revision`,
    [snapshotId],
  );
  return rows.map((r) => ({
    revision: r.revision, adjustmentId: r.adjustment_id, oldCents: BigInt(r.old_cents), newCents: BigInt(r.new_cents),
    actorId: r.actor_id, actorName: r.actor_name, actorKind: r.actor_kind, agentName: r.agent_name, createdAt: r.created_at,
  }));
}

// ---------------------------------------------------------------------------------------------- audit replay

/**
 * Independent audit: rebuilds the books from the stored source rows and the audit log, revision by revision,
 * and compares every stored figure and fingerprint with what the engine computes now.
 */
export async function replaySnapshot(tx: Sql, snapshotId: string): Promise<ReplayReport> {
  const source = await loadSource(tx, snapshotId, false);
  const stored = new Map(
    (await tx.query<ResultRow>(`SELECT ${RESULT_COLUMNS} FROM ledgerfast.results WHERE snapshot_id = $1 ORDER BY revision`, [snapshotId]))
      .rows.map((row) => [row.revision, toResult(row)]),
  );
  const recomputedSource = sourceHash({ rateBps: source.snapshot.rate_bps, accounts: source.accounts, rows: source.rows, adjustments: source.adjustments });
  const mismatches: { revision: number; field: string; stored: string; recomputed: string }[] = [];
  const book = engine(() => createBook({ accounts: source.accounts, rows: source.rows, adjustments: source.adjustments, rateBps: source.snapshot.rate_bps }));
  const events = new Map(source.events.map((event) => [event.revision, event]));

  for (let revision = 0; revision <= source.snapshot.revision; revision += 1) {
    if (revision > 0) {
      const event = events.get(revision);
      if (!event) {
        mismatches.push({ revision, field: 'edit_event', stored: 'missing', recomputed: 'required' });
        break;
      }
      const before = book.adjustment(event.adjustmentId);
      if (event.oldCents !== before) {
        // The log does not follow from the previous state: report it rather than failing the audit.
        mismatches.push({ revision, field: 'edit_event', stored: `old ${event.oldCents}`, recomputed: `old ${before}` });
        break;
      }
      applyEvent(book, event);
    }
    const result = stored.get(revision);
    if (!result) {
      mismatches.push({ revision, field: 'result', stored: 'missing', recomputed: 'required' });
      continue;
    }
    const { figures } = book.current();
    for (const name of FIGURE_NAMES as readonly FigureName[]) {
      if (result.figures[name] !== figures[name]) {
        mismatches.push({ revision, field: name, stored: result.figures[name].toString(), recomputed: figures[name].toString() });
      }
    }
    const values = new Map(source.adjustments.map((a) => [a.id, book.adjustment(a.id)]));
    const fingerprint = inputHash({ sourceHash: recomputedSource, adjustments: values, engineVersion: result.engineVersion, rulesVersion: result.rulesVersion });
    if (fingerprint !== result.inputHash) mismatches.push({ revision, field: 'input_hash', stored: result.inputHash, recomputed: fingerprint });
  }
  return {
    snapshotId,
    revisions: source.snapshot.revision + 1,
    sourceHashMatches: recomputedSource === source.snapshot.source_hash,
    mismatches,
  };
}
