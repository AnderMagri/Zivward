/*
 * Form mapping: the tax-form line each account goes to, kept per company so every later period of that company
 * starts from it. Every function expects a transaction opened by `withTenant`. Which lines exist and which
 * accounts they take comes from the engine's catalogue; the database keeps the history append-only and in order.
 */
import { createHash } from 'node:crypto';
import { buildForm, FORM_1120_2025, mappingProblem, suggestLine, type FormResult } from '@zivward/engine';
import { DbError } from './errors.ts';
import { accountTotals, getSnapshot, type AccountTotal, type SnapshotView } from './repo.ts';
import { isUuid, type Sql } from './sql.ts';

const ISO = (column: string) => `to_char(${column}, 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;
const MAX_CHANGES = 10_000;
const LINE_ID = /^[A-Za-z0-9.]{1,16}$/;

function pgCode(error: unknown): string | undefined {
  return typeof error === 'object' && error !== null && 'code' in error && typeof error.code === 'string' ? error.code : undefined;
}

export interface CompanySummary {
  readonly id: string;
  readonly name: string;
  readonly snapshots: number;
  readonly latestPeriodEnd: string | null;
}

/** The tenant's companies by name, with how many snapshots each has. */
export async function listCompanies(tx: Sql): Promise<CompanySummary[]> {
  const { rows } = await tx.query<{ id: string; name: string; snapshots: number; latest: string | null }>(
    `SELECT c.id, c.name, count(s.id)::int AS snapshots, max(s.period_end)::text AS latest
     FROM ledgerfast.companies c
     LEFT JOIN ledgerfast.snapshots s ON s.tenant_id = c.tenant_id AND s.company_id = c.id
     GROUP BY c.id, c.name
     ORDER BY lower(c.name), c.id
     LIMIT 1000`,
  );
  return rows.map((r) => ({ id: r.id, name: r.name, snapshots: r.snapshots, latestPeriodEnd: r.latest }));
}

export interface MappedLine {
  readonly accountId: string;
  readonly lineId: string;
  /** The mapping revision that set this line. */
  readonly revision: number;
  readonly setBy: string;
  readonly agentName: string | null;
  readonly setAt: string;
}

export interface CompanyMapping {
  readonly companyId: string;
  /** 0 before the first change. */
  readonly revision: number;
  /** Account ID to its current line. Accounts without a line are absent. */
  readonly lines: ReadonlyMap<string, MappedLine>;
}

export async function getMapping(tx: Sql, companyId: string): Promise<CompanyMapping> {
  if (!isUuid(companyId)) throw new DbError('not-found', 'Company not found.');
  const latest = await tx.query<{ revision: number }>(
    'SELECT coalesce(max(revision), 0)::int AS revision FROM ledgerfast.mapping_revisions WHERE company_id = $1',
    [companyId],
  );
  const { rows } = await tx.query<{ account_id: string; line_id: string | null; revision: number; set_by: string; agent_name: string | null; set_at: string }>(
    `SELECT DISTINCT ON (c.account_id) c.account_id, c.line_id, c.revision, u.display_name AS set_by, r.agent_name,
       ${ISO('r.created_at')} AS set_at
     FROM ledgerfast.mapping_changes c
     JOIN ledgerfast.mapping_revisions r ON r.tenant_id = c.tenant_id AND r.company_id = c.company_id AND r.revision = c.revision
     JOIN ledgerfast.users u ON u.tenant_id = r.tenant_id AND u.id = r.actor_id
     WHERE c.company_id = $1
     ORDER BY c.account_id, c.revision DESC`,
    [companyId],
  );
  const lines = new Map<string, MappedLine>();
  for (const r of rows) {
    if (r.line_id === null) continue;
    lines.set(r.account_id, { accountId: r.account_id, lineId: r.line_id, revision: r.revision, setBy: r.set_by, agentName: r.agent_name, setAt: r.set_at });
  }
  return { companyId, revision: latest.rows[0]!.revision, lines };
}

export interface MappingChangeInput {
  /** The snapshot the preparer is mapping from: its company owns the mapping, its accounts are validated. */
  readonly snapshotId: string;
  /** The mapping revision the preparer was looking at. A different current revision is a conflict. */
  readonly expectedRevision: number;
  /** A null line clears the account's line. */
  readonly changes: readonly { readonly account: string; readonly line: string | null }[];
  readonly actorId: string;
  readonly actorKind: 'user' | 'agent';
  readonly agentName?: string;
  readonly idempotencyKey: string;
}

export interface MappingOutcome {
  readonly outcome: 'applied' | 'unchanged' | 'replayed';
  /** The revision this request produced or found. */
  readonly revision: number;
  readonly mapping: CompanyMapping;
}

/** Records a batch of mapping changes as the company's next mapping revision. */
export async function applyMappingChanges(tx: Sql, input: MappingChangeInput): Promise<MappingOutcome> {
  if (!isUuid(input.snapshotId)) throw new DbError('not-found', 'Snapshot not found.');
  if (input.actorKind === 'agent' ? !input.agentName : input.agentName !== undefined) {
    throw new DbError('invalid-input', 'An agent change names the agent; a user change does not.');
  }
  if (input.idempotencyKey.length < 8 || input.idempotencyKey.length > 200) throw new DbError('invalid-input', 'Idempotency key must be 8–200 characters.');
  if (input.changes.length === 0 || input.changes.length > MAX_CHANGES) throw new DbError('invalid-input', `Send 1 to ${MAX_CHANGES.toLocaleString('en-US')} changes.`);
  const wanted = new Map<string, string | null>();
  for (const change of input.changes) {
    if (wanted.has(change.account)) throw new DbError('invalid-input', `Account ${change.account} appears twice in one change.`);
    if (change.line !== null && !LINE_ID.test(change.line)) throw new DbError('invalid-input', `Line ${change.line} is not a line ID.`);
    wanted.set(change.account, change.line);
  }

  const snapshot = await tx.query<{ company_id: string }>('SELECT company_id FROM ledgerfast.snapshots WHERE id = $1', [input.snapshotId]);
  const companyId = snapshot.rows[0]?.company_id;
  if (companyId === undefined) throw new DbError('not-found', 'Snapshot not found.');
  const kinds = new Map(
    (await tx.query<{ id: string; kind: 'revenue' | 'expense' | 'balance' }>(
      'SELECT account_id AS id, kind FROM ledgerfast.snapshot_accounts WHERE snapshot_id = $1', [input.snapshotId])).rows.map((r) => [r.id, r.kind]),
  );
  for (const [account, line] of wanted) {
    const kind = kinds.get(account);
    if (kind === undefined) throw new DbError('invalid-input', `Account ${account} is not in this trial balance.`);
    const problem = line === null ? null : mappingProblem(kind, line);
    if (problem !== null) throw new DbError('invalid-input', `Account ${account}: ${problem}`);
  }

  // One mapping change per company at a time: later requests queue here instead of racing for the next revision.
  await tx.query(`SELECT pg_advisory_xact_lock(hashtext('ledgerfast.mapping'), hashtext($1))`, [companyId]);
  const current = await getMapping(tx, companyId);

  // The request's fingerprint: its changes in account order. A retry carries the same request.
  const requestHash = createHash('sha256').update(JSON.stringify([...wanted].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))), 'utf8').digest('hex');
  const earlier = await tx.query<{ revision: number; request_hash: string }>(
    'SELECT revision, request_hash FROM ledgerfast.mapping_revisions WHERE company_id = $1 AND idempotency_key = $2',
    [companyId, input.idempotencyKey],
  );
  if (earlier.rows[0]) {
    if (earlier.rows[0].request_hash !== requestHash) throw new DbError('idempotency-key-reused', 'This idempotency key was already used for a different change.');
    return { outcome: 'replayed', revision: earlier.rows[0].revision, mapping: current };
  }
  if (current.revision !== input.expectedRevision) {
    throw new DbError('conflict', `The mapping changed: you edited revision ${input.expectedRevision}, it is now at ${current.revision}.`, current.revision);
  }

  const effective = [...wanted].filter(([account, line]) => (current.lines.get(account)?.lineId ?? null) !== line);
  if (effective.length === 0) return { outcome: 'unchanged', revision: current.revision, mapping: current };
  const revision = current.revision + 1;
  try {
    await tx.query(
      `INSERT INTO ledgerfast.mapping_revisions (tenant_id, company_id, revision, catalog, actor_id, actor_kind, agent_name, idempotency_key, request_hash)
       VALUES (ledgerfast.current_tenant(), $1, $2, $3, $4, $5, $6, $7, $8)`,
      [companyId, revision, FORM_1120_2025.id, input.actorId, input.actorKind, input.agentName ?? null, input.idempotencyKey, requestHash],
    );
  } catch (error) {
    if (pgCode(error) === '23503' || pgCode(error) === '22P02') throw new DbError('not-found', 'User not found.');
    throw error;
  }
  await tx.query(
    `INSERT INTO ledgerfast.mapping_changes (tenant_id, company_id, revision, account_id, line_id)
     SELECT ledgerfast.current_tenant(), $1, $2, a, l FROM unnest($3::text[], $4::text[]) AS t(a, l)`,
    [companyId, revision, effective.map(([account]) => account), effective.map(([, line]) => line)],
  );
  return { outcome: 'applied', revision, mapping: await getMapping(tx, companyId) };
}

export interface FormAccountView extends AccountTotal {
  /** The line the catalogue suggests for this account, for the preparer to confirm. */
  readonly suggestion: string | null;
}

export interface SnapshotForm {
  readonly snapshot: SnapshotView;
  readonly accounts: readonly FormAccountView[];
  readonly mapping: CompanyMapping;
  /** Null while the snapshot's figures are not verified: the form is never built from unverified figures. */
  readonly form: FormResult | null;
}

/** A snapshot's accounts with their lines and suggestions, and the form built from them. Null when not visible. */
export async function snapshotForm(tx: Sql, snapshotId: string): Promise<SnapshotForm | null> {
  const snapshot = await getSnapshot(tx, snapshotId);
  if (!snapshot) return null;
  const totals = (await accountTotals(tx, snapshotId))!;
  const mapping = await getMapping(tx, snapshot.companyId);
  const accounts = totals.map((a) => ({ ...a, suggestion: suggestLine(a) }));
  const form = snapshot.verified
    ? buildForm({
        accounts: totals,
        adjustments: snapshot.adjustments,
        mapping: new Map([...mapping.lines].map(([account, line]) => [account, line.lineId])),
        bookIncome: snapshot.result.figures.bookIncome,
        taxableIncome: snapshot.result.figures.taxableIncome,
      })
    : null;
  return { snapshot, accounts, mapping, form };
}
