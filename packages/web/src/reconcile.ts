/*
 * The reconciliation workbook: every account with its debit or credit, then every figure recomputed by Excel formulas
 * beside LedgeFast's value and a MATCH / DIFFERENT check. Once the Form 1120 mapping is complete, every form line too:
 * Excel adds up the accounts on each line (SUMIF on the account's form line) and the adjustments placed on it, and works
 * out the lines the form computes from formulas written here, separately from the app's own form code. Excel does the arithmetic, not this app: the file carries
 * formulas only, and every formula cell holds the text "NOT CALCULATED" until a spreadsheet app recalculates it.
 * Formulas work in whole cents (ROUND(dollars*100,0)), so Excel's own arithmetic is exact: sums of whole numbers in
 * floating point are exact below 2^53, and the tax formula multiplies taxable cents by the rate in basis points, which
 * stays exact for taxable income up to about $40 billion.
 */
import type { AccountTotal, FormLineView, FormView, Snapshot } from './api.ts';
import { lineName } from './mapping.ts';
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
  /** The Form 1120 part, or null when it is not included (the mapping is incomplete or a check does not pass). */
  readonly form: {
    readonly mappingRevision: number;
    /** Row of each form line, by line ID (for example "p1.28"). */
    readonly lineRows: Readonly<Record<string, number>>;
    /** Rows of the two checks on the whole form: line 28 equals taxable income, and Schedule L balances. */
    readonly taxableRow: number;
    readonly balanceSheetRow: number;
  } | null;
}

/** The Form 1120 can go in the workbook only when it is ready and was built from the revision being downloaded. */
export const formIncluded = (snapshot: Snapshot, form: FormView | null): form is FormView =>
  form !== null && form.ready && form.verified && form.snapshotRevision === snapshot.revision;

/** The direction a line counts accounts in, from what the line is: expenses, assets and the "less" lines of credit
    lines count debits; revenue, liabilities and equity count credits, and their "less" lines count debits. */
export function countsAs(line: Pick<FormLineView, 'accepts' | 'part' | 'less'>): 'debit' | 'credit' {
  if (line.accepts === 'expense') return 'debit';
  const natural = line.part === 'assets' ? 'debit' : 'credit';
  if (!line.less) return natural;
  return natural === 'debit' ? 'credit' : 'debit';
}

// The lines the form computes, as printed on the 2025 form. A leading "-" subtracts the line.
const PAGE_1_INCOME = ['p1.3', 'p1.4', 'p1.5', 'p1.6', 'p1.7', 'p1.8', 'p1.9', 'p1.10'];
const PAGE_1_DEDUCTIONS = Array.from({ length: 15 }, (_, i) => `p1.${12 + i}`);
const SCHEDULE_L_ASSETS = ['1', '2a', '-2b', '3', '4', '5', '6', '7', '8', '9', '10a', '-10b', '11a', '-11b', '12', '13a', '-13b', '14'].map((l) => l.replace(/^(-?)/, '$1L.'));
const SCHEDULE_L_CLAIMS = ['16', '17', '18', '19', '20', '21', '22a', '22b', '23', '24', '25', '26', '-27'].map((l) => l.replace(/^(-?)/, '$1L.'));
const COMPUTED: Readonly<Record<string, readonly string[] | 'book income'>> = {
  'p1.1c': ['p1.1a', '-p1.1b'],
  'p1.3': ['p1.1c', '-p1.2'],
  'p1.11': PAGE_1_INCOME,
  'p1.27': PAGE_1_DEDUCTIONS,
  'p1.28': ['p1.11', '-p1.27'],
  'L.15': SCHEDULE_L_ASSETS,
  'L.25': ['M2.8'],
  'L.28': SCHEDULE_L_CLAIMS,
  'M2.2': 'book income',
  'M2.4': ['M2.1', 'M2.2', 'M2.3'],
  'M2.7': ['M2.5a', 'M2.5b', 'M2.5c', 'M2.6'],
  'M2.8': ['M2.4', '-M2.7'],
};
const SCHEDULE_TITLE: Readonly<Record<FormLineView['schedule'], string>> = { 'Page 1': 'Page 1', 'Schedule L': 'Schedule L (end of year)', 'Schedule M-2': 'Schedule M-2' };

export function reconciliation(snapshot: Snapshot, accounts: readonly AccountTotal[], downloadedAt: string, formView: FormView | null = null): Reconciliation {
  const form = formIncluded(snapshot, formView) ? formView : null;
  // Each account's form line, as the form's trace shows it.
  const lineOfAccount = new Map<string, string>();
  for (const line of form?.lines ?? []) for (const s of line.sources) if (s.kind === 'account') lineOfAccount.set(s.id, lineName(line));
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
  const statusRow = at(); // row 7, which the guides name
  put(text('Calculated by your spreadsheet'), formula('IF(1=1,"YES","NO")'));
  put(
    text('Form 1120'),
    form === null
      ? text('Not included: every account needs a form line and the form’s checks must pass.')
      : text(`${form.catalog.form} (${form.catalog.taxYear}), mapping revision ${form.mappingRevision}`),
  );
  put(
    text(
      'How to check: tick each account’s debit or credit against your trial balance. Columns I–L recompute each account in cents. ' +
        `The second table recomputes every figure with formulas and compares it with LedgeFast.${form === null ? '' : ' The third recomputes every Form 1120 line from the accounts in column G.'} ` +
        `If B${statusRow} says NOT CALCULATED, open the file in Excel.`,
    ),
  );
  put();

  put(text('Account'), text('Name'), text('Type'), text('Lines'), text('Debit'), text('Credit'), form === null ? null : text('Form line'), null, text('Debit (cents)'), text('Credit (cents)'), text('Revenue (cents)'), text('Expenses (cents)'));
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
      form === null ? null : text(lineOfAccount.get(account.id) ?? ''),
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
  const adjustmentRow = new Map<string, number>();
  const adjustmentRows = snapshot.adjustments.map((a) => {
    const r = at();
    put(text(`  ${a.label} (entered)`), num(cents(a.cents), CENTS), null, null, text(a.display));
    adjustmentRow.set(a.id, r);
    return r;
  });
  const netAdjustments = figure('Net adjustments', adjustmentRows.length === 0 ? '0' : `SUM(B${adjustmentRows[0]}:B${adjustmentRows.at(-1)})`, 'netAdjustments');
  const taxableIncome = figure('Taxable income', `B${bookIncome}+B${netAdjustments}`, 'taxableIncome');
  const illustrativeTax = figure('Illustrative tax', `IF(B${taxableIncome}<=0,0,ROUND(B${taxableIncome}*B${rateRow}/10000,0))`, 'illustrativeTax');
  put();
  const figureRows = { revenue, expenses, bookIncome, netAdjustments, taxableIncome, illustrativeTax };
  const checks = Object.values(figureRows).map((r) => `D${r}="MATCH"`);

  let formPart: Reconciliation['form'] = null;
  if (form !== null) {
    put(text('Form 1120 line'), text('Excel (cents)'), text('LedgeFast (cents)'), text('Check'), text('LedgeFast'), text('Excel adds'), text('Description'));
    // Rows first, so a line can refer to one further down (Schedule L line 25 is Schedule M-2 line 8).
    const lineRows: Record<string, number> = {};
    let next = at();
    let schedule: string | null = null;
    for (const line of form.lines) {
      if (line.schedule !== schedule) {
        schedule = line.schedule;
        next += 1; // the schedule's heading row
      }
      lineRows[line.id] = next;
      next += 1;
    }
    const b = (term: string) => (term.startsWith('-') ? `-B${lineRows[term.slice(1)]}` : `+B${lineRows[term]}`);
    const sum = (terms: readonly string[]) => {
      for (const t of terms) if (lineRows[t.replace(/^-/, '')] === undefined) throw new Error(`The form has no line ${t.replace(/^-/, '')}.`);
      return terms.map(b).join('').replace(/^\+/, '');
    };
    const account = (column: string) => (accounts.length === 0 ? null : `${column}${first}:${column}${last}`);
    schedule = null;
    for (const line of form.lines) {
      if (line.schedule !== schedule) {
        schedule = line.schedule;
        put(text(SCHEDULE_TITLE[line.schedule]));
      }
      const r = at();
      let excel: string;
      let adds: string;
      if (line.accepts === null) {
        const computed = COMPUTED[line.id];
        if (computed === undefined) throw new Error(`No formula for computed line ${line.id}.`);
        excel = computed === 'book income' ? `B${bookIncome}` : sum(computed);
        adds = 'formula';
      } else {
        const direction = countsAs(line);
        const [plus, minus] = direction === 'debit' ? ['I', 'J'] : ['J', 'I'];
        const keys = account('G');
        const parts = keys === null ? [] : [`SUMIF(${keys},A${r},${account(plus)})`, `-SUMIF(${keys},A${r},${account(minus)})`];
        // An adjustment added back to income reduces a deduction, and the reverse: it enters the line negated.
        for (const s of line.sources) {
          if (s.kind !== 'adjustment') continue;
          const row = adjustmentRow.get(s.id);
          if (row === undefined) throw new Error(`Adjustment ${s.id} is not in this snapshot.`);
          parts.push(`-B${row}`);
        }
        excel = parts.length === 0 ? '0' : parts.join('').replace(/^\+/, '');
        adds = direction === 'debit' ? 'debit − credit' : 'credit − debit';
      }
      if (r !== lineRows[line.id]) throw new Error('Form line rows moved.');
      put(text(lineName(line)), formula(excel, CENTS), num(cents(line.cents!), CENTS), formula(`IF(B${r}=C${r},"MATCH","DIFFERENT")`), text(line.display!), text(adds), text(line.label));
      checks.push(`D${r}="MATCH"`);
    }
    put();
    const taxableRow = at();
    put(text('Line 28 equals taxable income'), formula(`IF(B${lineRows['p1.28']}=B${taxableIncome},"MATCH","DIFFERENT")`));
    const balanceSheetRow = at();
    put(text('Schedule L balances'), formula(`IF(B${lineRows['L.15']}=B${lineRows['L.28']},"BALANCED","OUT OF BALANCE")`));
    checks.push(`B${taxableRow}="MATCH"`, `B${balanceSheetRow}="BALANCED"`);
    put();
    formPart = { mappingRevision: form.mappingRevision, lineRows, taxableRow, balanceSheetRow };
  }

  const verdictRow = at();
  put(text(form === null ? 'All figures' : 'All figures and form lines'), formula(`IF(AND(${checks.join(',')},J${balanceRow}="BALANCED",B${statusRow}="YES"),"ALL MATCH","CHECK THE ROWS ABOVE")`));
  return { rows, totalRow, balanceRow, verdictRow, figureRows, form: formPart };
}

/** File name for the download: company, period and revision, safe on every system. */
export function reconciliationFileName(snapshot: Snapshot, rec?: Pick<Reconciliation, 'form'>): string {
  const company = snapshot.companyName.normalize('NFKD').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'company';
  const mapping = rec?.form ? `-map${rec.form.mappingRevision}` : '';
  return `LedgeFast-reconciliation-${company}-${snapshot.periodEnd}-rev${snapshot.revision}${mapping}.xlsx`;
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
  sheet['!cols'] = [28, 34, 16, 18, 18, 18, 20, 4, 16, 16, 16, 16].map((wch) => ({ wch }));
  const book = X.utils.book_new();
  X.utils.book_append_sheet(book, sheet, 'Reconciliation');
  return X.write(book, { type: 'array', bookType: 'xlsx', compression: true });
}
