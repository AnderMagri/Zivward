/*
 * The reconciliation workbook: every account with its debit or credit, then every figure recomputed by Excel formulas
 * beside LedgeFast's value and a MATCH / DIFFERENT check. Excel does the arithmetic, not this app: the file carries
 * formulas only, and every formula cell holds the text "NOT CALCULATED" until a spreadsheet app recalculates it.
 * Formulas work in whole cents (ROUND(dollars*100,0)), so Excel's own arithmetic is exact: sums of whole numbers in
 * floating point are exact below 2^53, and the tax formula multiplies taxable cents by the rate in basis points, which
 * stays exact for taxable income up to about $40 billion.
 */
import type { AccountTotal, Snapshot } from './api.ts';
import type { XlsxLib } from './sheet.ts';

/** A cell as SheetJS writes it. */
export type OutCell =
  | { readonly t: 's'; readonly v: string }
  | { readonly t: 'n'; readonly v: number; readonly z?: string }
  | { readonly t: 's'; readonly v: string; readonly f: string; readonly z?: string };

export const NOT_CALCULATED = 'NOT CALCULATED';
const DOLLARS = '#,##0.00';
const CENTS = '#,##0';

const text = (v: string): OutCell => ({ t: 's', v });
const num = (v: number, z?: string): OutCell => (z === undefined ? { t: 'n', v } : { t: 'n', v, z });
const formula = (f: string, z?: string): OutCell => (z === undefined ? { t: 's', v: NOT_CALCULATED, f } : { t: 's', v: NOT_CALCULATED, f, z });
const cents = (value: string): number => Number(value);

const KIND_TEXT: Readonly<Record<AccountTotal['kind'], string>> = { revenue: 'Revenue', expense: 'Expense', balance: 'Balance sheet' };

/**
 * Debit and credit, in cents, of an account's net balance. Revenue nets are stored credit minus debit; expense and
 * balance-sheet nets debit minus credit.
 */
export function sides(kind: AccountTotal['kind'], net: bigint): { debit: bigint; credit: bigint } {
  const credit = kind === 'revenue' ? net : -net;
  return credit >= 0n ? { debit: 0n, credit } : { debit: -credit, credit: 0n };
}

export interface Reconciliation {
  readonly rows: (OutCell | null)[][];
  /** Rows (1-based) of the account totals, the balance check and the "all figures" verdict. */
  readonly totalRow: number;
  readonly balanceRow: number;
  readonly verdictRow: number;
  readonly figureRows: Readonly<Record<'revenue' | 'expenses' | 'bookIncome' | 'netAdjustments' | 'taxableIncome' | 'illustrativeTax', number>>;
}

export function reconciliation(snapshot: Snapshot, accounts: readonly AccountTotal[], downloadedAt: string): Reconciliation {
  const rows: (OutCell | null)[][] = [];
  const put = (...cells: (OutCell | null)[]) => rows.push(cells);
  const at = () => rows.length + 1; // the row the next put() writes

  put(text('LedgeFast reconciliation'));
  put(text('Company'), text(snapshot.companyName));
  put(text('Period end'), text(snapshot.periodEnd));
  put(text('Snapshot'), text(`${snapshot.label === '' ? 'Untitled' : snapshot.label} · revision ${snapshot.revision}`));
  const rateRow = at();
  put(text('Rate (basis points)'), num(snapshot.rateBps), text(`${snapshot.rateBps / 100}%`));
  put(text('Downloaded'), text(downloadedAt), text(`Engine ${snapshot.result.engineVersion} · rules ${snapshot.result.rulesVersion}`));
  const statusRow = at();
  put(text('Calculated by your spreadsheet'), formula('IF(1=1,"YES","NO")'));
  put(
    text(
      'How to check: tick each account’s debit or credit against your trial balance. Columns I–L recompute each account in cents. ' +
        `The second table recomputes every figure with formulas and compares it with LedgeFast. If B${statusRow} says NOT CALCULATED, open the file in Excel.`,
    ),
  );
  put();

  put(text('Account'), text('Name'), text('Type'), text('Lines'), text('Debit'), text('Credit'), null, null, text('Debit (cents)'), text('Credit (cents)'), text('Revenue (cents)'), text('Expenses (cents)'));
  const first = at();
  for (const account of accounts) {
    const r = at();
    const { debit, credit } = sides(account.kind, BigInt(account.cents));
    put(
      text(account.id),
      text(account.name),
      text(KIND_TEXT[account.kind]),
      num(account.rows),
      num(Number(debit) / 100, DOLLARS),
      num(Number(credit) / 100, DOLLARS),
      null,
      null,
      formula(`ROUND(E${r}*100,0)`, CENTS),
      formula(`ROUND(F${r}*100,0)`, CENTS),
      formula(`IF(C${r}="Revenue",J${r}-I${r},0)`, CENTS),
      formula(`IF(C${r}="Expense",I${r}-J${r},0)`, CENTS),
    );
  }
  const last = at() - 1;
  const totalRow = at();
  const span = (column: string) => (accounts.length === 0 ? '0' : `SUM(${column}${first}:${column}${last})`);
  put(text('Total'), null, null, formula(span('D')), formula(span('E'), DOLLARS), formula(span('F'), DOLLARS), null, null, formula(span('I'), CENTS), formula(span('J'), CENTS), formula(span('K'), CENTS), formula(span('L'), CENTS));
  const balanceRow = at();
  put(text('Debits minus credits (cents)'), null, null, null, null, null, null, null, formula(`I${totalRow}-J${totalRow}`, CENTS), formula(`IF(I${balanceRow}=0,"BALANCED","OUT OF BALANCE")`));
  put();

  put(text('Figure'), text('Excel (cents)'), text('LedgeFast (cents)'), text('Check'), text('LedgeFast'));
  const figure = (label: string, excel: string, name: keyof Snapshot['result']['figures']['cents']) => {
    const r = at();
    put(text(label), formula(excel, CENTS), num(cents(snapshot.result.figures.cents[name]), CENTS), formula(`IF(B${r}=C${r},"MATCH","DIFFERENT")`), text(snapshot.result.figures.display[name]));
    return r;
  };
  const revenue = figure('Revenue', `K${totalRow}`, 'revenue');
  const expenses = figure('Expenses', `L${totalRow}`, 'expenses');
  const bookIncome = figure('Book income', `B${revenue}-B${expenses}`, 'bookIncome');
  const adjustmentRows = snapshot.adjustments.map((a) => {
    const r = at();
    put(text(`  ${a.label} (entered)`), num(cents(a.cents), CENTS), null, null, text(a.display));
    return r;
  });
  const netAdjustments = figure('Net adjustments', adjustmentRows.length === 0 ? '0' : `SUM(B${adjustmentRows[0]}:B${adjustmentRows.at(-1)})`, 'netAdjustments');
  const taxableIncome = figure('Taxable income', `B${bookIncome}+B${netAdjustments}`, 'taxableIncome');
  const illustrativeTax = figure('Illustrative tax', `IF(B${taxableIncome}<=0,0,ROUND(B${taxableIncome}*B${rateRow}/10000,0))`, 'illustrativeTax');
  put();
  const figureRows = { revenue, expenses, bookIncome, netAdjustments, taxableIncome, illustrativeTax };
  const verdictRow = at();
  const checks = Object.values(figureRows).map((r) => `D${r}="MATCH"`).join(',');
  put(text('All figures'), formula(`IF(AND(${checks},J${balanceRow}="BALANCED",B${statusRow}="YES"),"ALL MATCH","CHECK THE ROWS ABOVE")`));
  return { rows, totalRow, balanceRow, verdictRow, figureRows };
}

/** File name for the download: company, period and revision, safe on every system. */
export function reconciliationFileName(snapshot: Snapshot): string {
  const company = snapshot.companyName.normalize('NFKD').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'company';
  return `LedgeFast-reconciliation-${company}-${snapshot.periodEnd}-rev${snapshot.revision}.xlsx`;
}

/** The .xlsx bytes. Column widths are set so the file opens readable; values and formulas are as above. */
export function reconciliationWorkbook(X: XlsxLib, rec: Reconciliation): ArrayBuffer {
  const sheet: Record<string, unknown> = {};
  let width = 1;
  rec.rows.forEach((cells, r) => {
    width = Math.max(width, cells.length);
    cells.forEach((cell, c) => {
      if (cell !== null) sheet[X.utils.encode_cell({ r, c })] = { ...cell };
    });
  });
  sheet['!ref'] = `A1:${X.utils.encode_cell({ r: rec.rows.length - 1, c: width - 1 })}`;
  sheet['!cols'] = [28, 34, 16, 18, 18, 18, 4, 4, 16, 16, 16, 16].map((wch) => ({ wch }));
  const book = X.utils.book_new();
  X.utils.book_append_sheet(book, sheet, 'Reconciliation');
  return X.write(book, { type: 'array', bookType: 'xlsx', compression: true });
}
