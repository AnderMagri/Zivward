/*
 * Independent recheck.
 *
 * Deliberately written apart from the fast path in book.ts: it imports no runtime code from the engine,
 * totals each account before classifying it, resolves account kinds from its own lookup, and rounds with an
 * explicit quotient and remainder. A defect in the fast path's arithmetic therefore shows up as a mismatch.
 * It proves the two implementations agree; hand-computed fixtures in the tests prove the agreed answer is
 * the intended one. Keep this file free of runtime imports (a test enforces it).
 */

export interface SourceRow {
  readonly account: string;
  readonly cents: bigint;
}

export interface Recomputed {
  readonly revenue: bigint;
  readonly expenses: bigint;
  readonly bookIncome: bigint;
  readonly netAdjustments: bigint;
  readonly taxableIncome: bigint;
  readonly illustrativeTax: bigint;
}

/** Returns null when a row points at an account whose kind it cannot resolve. */
export function recheck(
  rows: readonly SourceRow[],
  kindOf: ReadonlyMap<string, string>,
  inputs: Iterable<bigint>,
  rateBps: number,
): Recomputed | null {
  const totals = new Map<string, bigint>();
  for (const row of rows) totals.set(row.account, (totals.get(row.account) ?? 0n) + row.cents);

  let sales = 0n;
  let costs = 0n;
  for (const [account, total] of totals) {
    switch (kindOf.get(account)) {
      case 'revenue':
        sales += total;
        break;
      case 'expense':
        costs += total;
        break;
      case 'balance':
        break;
      default:
        return null;
    }
  }

  let adjustments = 0n;
  for (const amount of inputs) adjustments += amount;

  const book = sales - costs;
  const taxable = adjustments + book;
  const floored = taxable < 0n ? 0n : taxable;
  const scaled = floored * BigInt(rateBps);
  const whole = scaled / 10000n;
  const tax = scaled % 10000n >= 5000n ? whole + 1n : whole;

  return {
    revenue: sales,
    expenses: costs,
    bookIncome: book,
    netAdjustments: adjustments,
    taxableIncome: taxable,
    illustrativeTax: tax,
  };
}
