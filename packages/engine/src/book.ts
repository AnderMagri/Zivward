import { EngineError } from './errors.ts';
import { assertCents, isStorable, type Cents } from './money.ts';
import { recheck, type SourceRow } from './recheck.ts';
import { assertRateBps, taxAtRate } from './tax.ts';

export type AccountKind = 'revenue' | 'expense' | 'balance';
const KINDS: readonly string[] = ['revenue', 'expense', 'balance'];

export interface Account {
  readonly id: string;
  readonly kind: AccountKind;
}

export interface LedgerRow {
  readonly account: string;
  readonly cents: Cents;
}

export interface Adjustment {
  readonly id: string;
  readonly cents: Cents;
}

export interface BookInput {
  readonly accounts: readonly Account[];
  readonly rows: readonly LedgerRow[];
  readonly adjustments: readonly Adjustment[];
  /** Placeholder flat rate in basis points (2100 = 21%). Replaced by versioned rules in Phase 2. */
  readonly rateBps: number;
}

export const FIGURE_NAMES = [
  'revenue',
  'expenses',
  'bookIncome',
  'netAdjustments',
  'taxableIncome',
  'illustrativeTax',
] as const;
export type FigureName = (typeof FIGURE_NAMES)[number];
export type Figures = { readonly [K in FigureName]: Cents };

/** A result is tied to the book revision it was computed for. Revision 0 is the book as loaded. */
export interface Result {
  readonly revision: number;
  readonly figures: Figures;
}

export type Verification =
  | { readonly revision: number; readonly status: 'matched' }
  | { readonly revision: number; readonly status: 'mismatch'; readonly fields: readonly FigureName[] }
  | { readonly revision: number; readonly status: 'invalid-source' };

export interface Book {
  readonly rowCount: number;
  /** The figures to display, with the revision they belong to. */
  current(): Result;
  adjustment(id: string): Cents;
  /** Applies one edit in constant time. Setting the value it already has changes nothing, revision included. */
  setAdjustment(id: string, cents: Cents): Result;
  /** Runs the independent recheck over every source row for the current revision. Linear in rows. */
  verify(): Verification;
}

/**
 * A result may be presented as final only when a recheck matched for that same revision.
 * A recheck from an earlier revision never vouches for a later result.
 */
export function isVerified(result: Result, verification: Verification): boolean {
  return verification.status === 'matched' && verification.revision === result.revision;
}

function figuresFor(revenue: Cents, expenses: Cents, netAdjustments: Cents, rateBps: number): Figures {
  const bookIncome = revenue - expenses;
  const taxableIncome = bookIncome + netAdjustments;
  const figures: Figures = Object.freeze({
    revenue,
    expenses,
    bookIncome,
    netAdjustments,
    taxableIncome,
    illustrativeTax: taxAtRate(taxableIncome, rateBps),
  });
  for (const name of FIGURE_NAMES) {
    if (!isStorable(figures[name])) {
      throw new EngineError('result-out-of-range', `${name} is outside the range that can be stored.`);
    }
  }
  return figures;
}

export function createBook(input: BookInput): Book {
  const rateBps = assertRateBps(input.rateBps);

  const kinds = new Map<string, AccountKind>();
  for (const account of input.accounts) {
    if (typeof account.id !== 'string' || account.id === '' || !KINDS.includes(account.kind)) {
      throw new EngineError('invalid-account', 'Each account needs an ID and a kind of revenue, expense or balance.');
    }
    if (kinds.has(account.id)) throw new EngineError('duplicate-account', `Account ${account.id} appears twice.`);
    kinds.set(account.id, account.kind);
  }

  // Fast-path ledger: each row classified once at load.
  const ledger = input.rows.map((row) => {
    const kind = kinds.get(row.account);
    if (kind === undefined) throw new EngineError('unknown-account', `A ledger row points to unknown account ${row.account}.`);
    return { kind, cents: assertCents(row.cents, `Ledger row for account ${row.account}`) };
  });

  // The recheck keeps its own frozen copy of the source rows, its own kind lookup and its own record of inputs.
  const source: readonly SourceRow[] = Object.freeze(
    input.rows.map((row) => Object.freeze({ account: row.account, cents: row.cents })),
  );
  const kindOf = new Map<string, string>(input.accounts.map((account) => [account.id, account.kind]));
  const live = new Map<string, Cents>();
  const requested = new Map<string, Cents>();
  for (const adjustment of input.adjustments) {
    if (live.has(adjustment.id)) throw new EngineError('duplicate-adjustment', `Adjustment ${adjustment.id} appears twice.`);
    live.set(adjustment.id, assertCents(adjustment.cents, `Adjustment ${adjustment.id}`));
    requested.set(adjustment.id, adjustment.cents);
  }

  let revenue = 0n;
  let expenses = 0n;
  for (const { kind, cents } of ledger) {
    if (kind === 'revenue') revenue += cents;
    else if (kind === 'expense') expenses += cents;
  }
  let net = 0n;
  for (const cents of live.values()) net += cents;

  let result: Result = Object.freeze({ revision: 0, figures: figuresFor(revenue, expenses, net, rateBps) });

  return {
    rowCount: ledger.length,
    current: () => result,
    adjustment(id) {
      const cents = live.get(id);
      if (cents === undefined) throw new EngineError('unknown-adjustment', `Unknown adjustment ${id}.`);
      return cents;
    },
    setAdjustment(id, cents) {
      const previous = live.get(id);
      if (previous === undefined) throw new EngineError('unknown-adjustment', `Unknown adjustment ${id}.`);
      assertCents(cents, `Adjustment ${id}`);
      if (cents === previous) return result;
      const { figures } = result;
      // Computed in full before anything is stored, so a refused edit leaves the book unchanged.
      const next = figuresFor(figures.revenue, figures.expenses, figures.netAdjustments - previous + cents, rateBps);
      live.set(id, cents);
      requested.set(id, cents);
      result = Object.freeze({ revision: result.revision + 1, figures: next });
      return result;
    },
    verify() {
      const { revision, figures } = result;
      const expected = recheck(source, kindOf, requested.values(), rateBps);
      if (expected === null) return { revision, status: 'invalid-source' };
      const fields = FIGURE_NAMES.filter((name) => expected[name] !== figures[name]);
      return fields.length === 0 ? { revision, status: 'matched' } : { revision, status: 'mismatch', fields };
    },
  };
}
