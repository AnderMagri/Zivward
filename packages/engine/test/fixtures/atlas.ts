/* Atlas Auto Parts: fictional books ported from ledgerfast/data.js (parity.test.ts checks they are identical).
   One U.S. C corporation, 18 accounts, 11 reporting regions. Regions are reporting segments, not entities. */
import type { Account, Adjustment, BookInput, LedgerRow } from '../../src/index.ts';

export interface AtlasAccount extends Account {
  readonly name: string;
  readonly side: 'debit' | 'credit';
  readonly cents: bigint;
}
export interface AtlasRow extends LedgerRow {
  readonly region: string;
}

export const regions = (
  [
    ['FL', 'Florida (HQ)', 7], ['GA', 'Georgia', 15], ['TX', 'Texas', 13], ['IL', 'Illinois', 11],
    ['CA', 'California', 10], ['OH', 'Ohio', 9], ['NJ', 'New Jersey', 9], ['CO', 'Colorado', 8],
    ['WA', 'Washington', 7], ['AZ', 'Arizona', 6], ['PA', 'Pennsylvania', 5],
  ] as const
).map(([id, name, weight]) => ({ id, name, weight: BigInt(weight) }));

export const accounts: readonly AtlasAccount[] = (
  [
    ['1000', 'Cash', 'balance', 'debit', 4_200_000], ['1100', 'Accounts receivable', 'balance', 'debit', 8_400_000],
    ['1200', 'Inventory', 'balance', 'debit', 14_600_000], ['1300', 'Prepaid expenses', 'balance', 'debit', 800_000],
    ['1500', 'Property, plant & equipment', 'balance', 'debit', 12_500_000],
    ['1590', 'Accumulated depreciation', 'balance', 'credit', 4_300_000],
    ['2000', 'Accounts payable', 'balance', 'credit', 7_200_000], ['2100', 'Accrued expenses', 'balance', 'credit', 2_100_000],
    ['2200', 'Debt', 'balance', 'credit', 6_500_000], ['3000', 'Equity', 'balance', 'credit', 9_000_000],
    ['4000', 'Auto-parts sales', 'revenue', 'credit', 72_000_000], ['5000', 'Cost of goods sold', 'expense', 'debit', 43_200_000],
    ['5100', 'Payroll', 'expense', 'debit', 8_100_000], ['5200', 'Freight', 'expense', 'debit', 2_600_000],
    ['5300', 'Rent', 'expense', 'debit', 1_200_000], ['5400', 'Book depreciation', 'expense', 'debit', 1_400_000],
    ['5500', 'Selling, general & admin', 'expense', 'debit', 3_500_000], ['5600', 'Interest', 'expense', 'debit', 600_000],
  ] as const
).map(([id, name, kind, side, dollars]) => ({ id, name, kind, side, cents: BigInt(dollars) * 100n }));

export const adjustments: readonly (Adjustment & { readonly label: string })[] = [
  { id: 'book-dep', label: 'Book depreciation added back', cents: 140_000_000n },
  { id: 'tax-dep', label: 'Assumed tax depreciation deducted', cents: -170_000_000n },
  { id: 'non-deduct', label: 'Assumed nondeductible expenses added back', cents: 15_000_000n },
];

/** Each account split across regions by weight; the last region takes the remainder so totals are exact. */
export const rows: readonly AtlasRow[] = accounts.flatMap((account) => {
  let remaining = account.cents;
  return regions.map((region, index) => {
    const cents = index === regions.length - 1 ? remaining : (account.cents * region.weight) / 100n;
    remaining -= cents;
    return { account: account.id, region: region.id, cents };
  });
});

/** The rows as a trial-balance import stores them: balance-sheet accounts as debit minus credit, so a credit
    balance such as accumulated depreciation or accounts payable is negative. `rows` keeps the prototype's unsigned
    amounts (the engine reads only revenue and expense rows, and parity.test.ts compares them with the prototype). */
export function signedRows(ledger: readonly AtlasRow[] = rows): AtlasRow[] {
  const credit = new Set(accounts.filter((a) => a.kind === 'balance' && a.side === 'credit').map((a) => a.id));
  return ledger.map((row) => (credit.has(row.account) ? { ...row, cents: -row.cents } : row));
}

/** Splits every summary row into `parts` detail rows with the same total (198 × 1,200 = 237,600 rows). */
export function expandRows(parts = 1200): AtlasRow[] {
  const n = BigInt(parts);
  return rows.flatMap((row) => {
    const base = row.cents / n;
    const extra = row.cents % n;
    return Array.from({ length: parts }, (_, index) => ({ ...row, cents: base + (BigInt(index) < extra ? 1n : 0n) }));
  });
}

export function atlasInput(ledger: readonly LedgerRow[] = rows): BookInput {
  return { accounts, rows: ledger, adjustments, rateBps: 2100 };
}
