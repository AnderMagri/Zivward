/*
 * Reads a trial balance exported from accounting software (CSV text, or the cells of an Excel sheet) into exact
 * integer cents. Pure: no I/O, and money never passes through a floating-point calculation. An Excel number is read
 * from its shortest exact decimal text, so 1234.56 stays 1234.56 and 1234.5600000000002 is refused, never rounded.
 *
 * Nothing is guessed. Anything the reader cannot take exactly as written is a problem that names the row and column,
 * as Excel numbers them (row 1 is the first line of the file), and the import stops until the file is fixed.
 */
import type { AccountKind } from './book.ts';
import { formatUSD, MAX_INPUT_CENTS, type Cents } from './money.ts';

/** One cell of an Excel sheet. CSV cells are plain strings. */
export interface SheetCell {
  /** The text Excel shows. Used for account numbers and names, so leading zeros such as 0100 survive. */
  readonly text: string;
  /** The stored number of a numeric cell. Used for amounts instead of the display text, which may be rounded. */
  readonly number?: number;
  /** The cell holds a formula; its saved result is used. */
  readonly formula?: boolean;
  /** An Excel error shown in the cell, such as #REF!, or 'no-value' for a formula saved without a result. */
  readonly error?: string;
}
export type Cell = string | SheetCell | null | undefined;
export type Grid = readonly (readonly Cell[])[];

export interface Problem {
  /** Row as Excel numbers it (1 = first line), or null for the file as a whole. */
  readonly row: number | null;
  /** Column letter (A, B, …), or null. */
  readonly column: string | null;
  readonly message: string;
}

export type Layout = 'debit-credit' | 'signed';

export interface TrialBalanceLine {
  readonly row: number;
  readonly account: string;
  readonly region: string;
  /** Nonnegative. A line has a debit or a credit, not both. */
  readonly debit: Cents;
  readonly credit: Cents;
}

export interface TrialBalanceAccount {
  readonly id: string;
  readonly name: string;
  /** Null when the file gives no type, or one this reader does not recognise: the user must choose. */
  readonly kind: AccountKind | null;
  /** The type as written in the file ('' if none). */
  readonly typeText: string;
  readonly debit: Cents;
  readonly credit: Cents;
  readonly lines: number;
  readonly firstRow: number;
}

export interface TrialBalance {
  readonly headerRow: number;
  readonly layout: Layout;
  /** Column letter of each field used. */
  readonly columns: Readonly<Partial<Record<Field, string>>>;
  readonly accounts: readonly TrialBalanceAccount[];
  readonly lines: readonly TrialBalanceLine[];
  readonly totalDebit: Cents;
  readonly totalCredit: Cents;
  /** The file's own grand-total row, when it has one. Already checked against the lines. */
  readonly fileTotal: { readonly row: number; readonly debit: Cents; readonly credit: Cents } | null;
  /** What the reader did that a reviewer should know: skipped rows, formula cells, unused columns. */
  readonly notes: readonly string[];
}

export type ReadResult =
  | { readonly ok: true; readonly trialBalance: TrialBalance }
  | { readonly ok: false; readonly problems: readonly Problem[] };

export type Field = 'account' | 'name' | 'kind' | 'debit' | 'credit' | 'balance' | 'region';

/** Upper limits for one import. The API accepts at most 10,000 accounts. */
export const LIMITS = { rows: 100_000, accounts: 10_000, headerSearchRows: 30, idLength: 64, nameLength: 200, regionLength: 64 } as const;

// Header text → field. Compared after normalising case, punctuation and currency marks ("Acct. #" → "acct").
const HEADERS: Readonly<Record<Field, readonly string[]>> = {
  account: ['account', 'account number', 'account no', 'account code', 'account id', 'acct', 'acct no', 'gl account', 'gl code', 'code', 'number', 'no'],
  name: ['name', 'account name', 'description', 'account description', 'title', 'account title'],
  kind: ['kind', 'type', 'account type'],
  debit: ['debit', 'debits', 'dr', 'debit amount', 'debit balance'],
  credit: ['credit', 'credits', 'cr', 'credit amount', 'credit balance'],
  balance: ['balance', 'net', 'net balance', 'amount', 'ending balance', 'closing balance'],
  region: ['region', 'state', 'segment'],
};
const FIELD_BY_HEADER = new Map<string, Field>(
  (Object.entries(HEADERS) as [Field, readonly string[]][]).flatMap(([field, names]) => names.map((name) => [name, field] as const)),
);
const ACTIVITY_HEADER = /\b(beginning|opening|starting|prior|previous)\b/;

// Account type as written → kind. Includes QuickBooks account types. Anything else is left for the user to choose.
const KIND_WORDS = new Map<string, AccountKind>([
  ...['revenue', 'revenues', 'income', 'sales', 'other income'].map((w) => [w, 'revenue'] as const),
  ...['expense', 'expenses', 'cost of goods sold', 'cogs', 'cost of sales', 'other expense', 'other expenses'].map((w) => [w, 'expense'] as const),
  ...[
    'balance', 'balance sheet', 'asset', 'assets', 'liability', 'liabilities', 'equity', 'bank', 'accounts receivable', 'a/r',
    'other current asset', 'other current assets', 'fixed asset', 'fixed assets', 'other asset', 'other assets', 'current asset',
    'current assets', 'accounts payable', 'a/p', 'credit card', 'other current liability', 'other current liabilities',
    'current liability', 'current liabilities', 'long term liability', 'long term liabilities',
  ].map((w) => [w, 'balance'] as const),
]);

const GRAND_TOTAL = /^(grand\s+)?totals?\s*:?$/i;
const SUBTOTAL = /^total\b/i;

export const columnLetter = (index: number): string => {
  let n = index + 1;
  let out = '';
  while (n > 0) {
    const r = (n - 1) % 26;
    out = String.fromCharCode(65 + r) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
};

const textOf = (cell: Cell): string => (cell === null || cell === undefined ? '' : typeof cell === 'string' ? cell : cell.text).trim();
const isBlank = (cell: Cell): boolean =>
  cell === null || cell === undefined || (typeof cell === 'string' ? cell.trim() === '' : cell.number === undefined && cell.error === undefined && cell.text.trim() === '');

const normaliseHeader = (text: string): string =>
  text.toLowerCase().replace(/\(usd\)|\busd\b|\$|#|\./g, ' ').replace(/[_\-/:()]/g, ' ').replace(/\s+/g, ' ').trim();
const normaliseKind = (text: string): string => text.toLowerCase().replace(/[-_]/g, ' ').replace(/\s+/g, ' ').trim();

/** Kind for an account type as written, or null if it is blank or not recognised. */
export function kindFromText(text: string): AccountKind | null {
  return KIND_WORDS.get(normaliseKind(text)) ?? null;
}

// ---------------------------------------------------------------------------------------------------------------
// CSV

export class CsvError extends Error {
  readonly row: number;
  constructor(row: number, message: string) {
    super(message);
    this.name = 'CsvError';
    this.row = row;
  }
}

/**
 * Splits CSV text (RFC 4180: comma-separated, double quotes, "" for a quote inside quotes, CRLF or LF line ends,
 * optional UTF-8 byte-order mark) into rows of text cells. Throws CsvError for a quote it cannot read unambiguously.
 */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  let closed = false; // just read the closing quote of a quoted field
  let i = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  let quoteRow = 0;
  const end = () => {
    row.push(field);
    field = '';
    closed = false;
  };
  for (; i < text.length; i += 1) {
    const c = text[i]!;
    if (quoted) {
      if (c !== '"') field += c;
      else if (text[i + 1] === '"') {
        field += '"';
        i += 1;
      } else {
        quoted = false;
        closed = true;
      }
    } else if (c === ',') end();
    else if (c === '\r' || c === '\n') {
      end();
      rows.push(row);
      row = [];
      if (c === '\r' && text[i + 1] === '\n') i += 1;
    } else if (closed) {
      throw new CsvError(rows.length + 1, `Row ${rows.length + 1}: text follows a closing quote in column ${columnLetter(row.length)}. Save the file again as CSV from Excel.`);
    } else if (c === '"') {
      if (field !== '') throw new CsvError(rows.length + 1, `Row ${rows.length + 1}: a quote mark inside column ${columnLetter(row.length)} is not enclosed in quotes. Save the file again as CSV from Excel.`);
      quoted = true;
      quoteRow = rows.length + 1;
    } else field += c;
  }
  if (quoted) throw new CsvError(quoteRow, `Row ${quoteRow}: a quoted value is never closed. Save the file again as CSV from Excel.`);
  if (field !== '' || closed || row.length > 0) {
    end();
    rows.push(row);
  }
  return rows;
}

// ---------------------------------------------------------------------------------------------------------------
// Amounts

const DECIMAL = /^(-)?(\d+)(?:\.(\d{1,2}))?$/;
const TEXT_AMOUNT = /^(\()?\s*([-−])?\s*\$?\s*([-−])?\s*(\d+|\d{1,3}(?:,\d{3})+)?(?:\.(\d{1,2}))?\s*(\))?$/;

/** A cell that cannot be read exactly; the message names the row and column. */
class CellError extends Error {}

type Amount = { readonly cents: Cents; readonly formula: boolean } | null;

/** Reads one amount cell exactly. Null for a blank cell. Throws a message for anything that is not an exact amount. */
function readAmount(cell: Cell, where: string): Amount {
  if (isBlank(cell)) return null;
  const formula = typeof cell === 'object' && cell !== null && cell.formula === true;
  if (typeof cell === 'object' && cell !== null) {
    if (cell.error === 'no-value') throw new CellError(`${where} is a formula saved without its result. Open the file in Excel, let it calculate, and save it again.`);
    if (cell.error !== undefined) throw new CellError(`${where} shows the Excel error ${cell.error}.`);
    if (cell.number !== undefined) {
      const n = cell.number;
      if (!Number.isFinite(n)) throw new CellError(`${where} is not a finite number.`);
      const exact = String(n); // shortest text that reads back as exactly this number
      const match = DECIMAL.exec(exact);
      if (!match) {
        if (Math.abs(n) >= 1e15) throw new CellError(`${where} is larger than $10 trillion.`);
        throw new CellError(`${where} holds ${exact}, which has more than two decimal places. Round it in Excel (for example with =ROUND(…,2)) and save again.`);
      }
      return { cents: toCents(match[1] === '-', match[2]!, match[3] ?? '', where), formula };
    }
  }
  const text = textOf(cell);
  const match = TEXT_AMOUNT.exec(text);
  const valid = match !== null && (match[4] !== undefined || match[5] !== undefined) && (match[1] === undefined) === (match[6] === undefined) && !(match[2] && match[3]) && !(match[1] && (match[2] || match[3]));
  if (!valid) {
    if (/\.\d{3,}\)?$/.test(text)) throw new CellError(`${where} (${text}) has more than two decimal places.`);
    throw new CellError(`${where} (${text}) is not an amount in U.S. dollars. Use digits with an optional $, commas between thousands and up to two decimals, such as 1,234.56.`);
  }
  const negative = match[1] !== undefined || match[2] !== undefined || match[3] !== undefined;
  return { cents: toCents(negative, (match[4] ?? '0').replaceAll(',', ''), match[5] ?? '', where), formula };
}

function toCents(negative: boolean, whole: string, fraction: string, where: string): Cents {
  const magnitude = BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0'));
  if (magnitude > MAX_INPUT_CENTS) throw new CellError(`${where} is larger than $10 trillion.`);
  return negative ? -magnitude : magnitude;
}

// ---------------------------------------------------------------------------------------------------------------
// Header

interface Header {
  readonly row: number; // index into the grid
  readonly columns: Partial<Record<Field, number>>;
}

function findHeader(grid: Grid, problems: Problem[]): Header | null {
  const limit = Math.min(grid.length, LIMITS.headerSearchRows);
  for (let r = 0; r < limit; r += 1) {
    const cells = grid[r] ?? [];
    const columns: Partial<Record<Field, number>> = {};
    let duplicate: string | null = null;
    cells.forEach((cell, c) => {
      const field = FIELD_BY_HEADER.get(normaliseHeader(textOf(cell)));
      if (field === undefined) return;
      if (columns[field] !== undefined) duplicate ??= `Row ${r + 1} has two ${field} columns (${columnLetter(columns[field]!)} and ${columnLetter(c)}). Keep one.`;
      else columns[field] = c;
    });
    const hasAmounts = (columns.debit !== undefined && columns.credit !== undefined) || columns.balance !== undefined;
    if (columns.account === undefined || !hasAmounts) continue;
    if (duplicate !== null) {
      problems.push({ row: r + 1, column: null, message: duplicate });
      return null;
    }
    const activity = cells.findIndex((cell) => ACTIVITY_HEADER.test(normaliseHeader(textOf(cell))));
    if (activity >= 0) {
      problems.push({
        row: r + 1,
        column: columnLetter(activity),
        message: `Column ${columnLetter(activity)} (${textOf(cells[activity])}) suggests an activity report with opening balances. Export a trial balance that shows each account's ending balance in Debit and Credit columns, or in one Balance column.`,
      });
      return null;
    }
    return { row: r, columns };
  }
  const first = grid.slice(0, limit).find((cells) => cells.some((cell) => !isBlank(cell)));
  const single = first?.filter((cell) => !isBlank(cell)) ?? [];
  const delimiterHint = single.length === 1 && /[;\t]/.test(textOf(single[0])) ? ' The file seems to use semicolons or tabs between columns: save it from Excel as "CSV UTF-8 (Comma delimited)".' : '';
  problems.push({
    row: null,
    column: null,
    message: `No header row found in the first ${LIMITS.headerSearchRows} rows. The file needs an Account column and either Debit and Credit columns or one Balance column (debits positive, credits negative).${delimiterHint}`,
  });
  return null;
}

// ---------------------------------------------------------------------------------------------------------------
// Reading

interface Building {
  id: string;
  name: string;
  nameRow: number;
  kind: AccountKind | null;
  typeText: string;
  typeRow: number;
  debit: Cents;
  credit: Cents;
  lines: number;
  firstRow: number;
}

/** Reads a whole sheet. Collects every problem it finds (up to 50) rather than stopping at the first. */
export function readTrialBalance(grid: Grid): ReadResult {
  const problems: Problem[] = [];
  if (grid.length > LIMITS.rows + LIMITS.headerSearchRows) {
    return { ok: false, problems: [{ row: null, column: null, message: `The sheet has ${grid.length.toLocaleString('en-US')} rows; the limit is ${LIMITS.rows.toLocaleString('en-US')}.` }] };
  }
  const header = findHeader(grid, problems);
  if (header === null) return { ok: false, problems };

  const { columns } = header;
  const layout: Layout = columns.debit !== undefined && columns.credit !== undefined ? 'debit-credit' : 'signed';
  const notes: string[] = [];
  if (layout === 'debit-credit' && columns.balance !== undefined) {
    notes.push(`Column ${columnLetter(columns.balance)} (${textOf(grid[header.row]![columns.balance])}) was not used: the Debit and Credit columns were.`);
  }
  if (columns.kind === undefined) notes.push('The file has no Type column, so every account needs a type chosen here.');

  const accounts = new Map<string, Building>();
  const lines: TrialBalanceLine[] = [];
  let totalDebit = 0n;
  let totalCredit = 0n;
  let fileTotal: { row: number; debit: Cents; credit: Cents } | null = null;
  const skipped: number[] = [];
  const subtotals: number[] = [];
  const formulas: number[] = [];
  const at = (row: number, field: Field) => `Row ${row}, column ${columnLetter(columns[field]!)}`;
  const add = (row: number, field: Field | null, message: string) => {
    if (problems.length < 50) problems.push({ row, column: field === null ? null : columnLetter(columns[field]!), message });
  };

  /** Debit and credit of one row, or null if all its amount cells are blank. A total row may have both. */
  const amounts = (cells: readonly Cell[], row: number, total = false): { debit: Cents; credit: Cents } | null | 'invalid' => {
    try {
      if (layout === 'signed') {
        const balance = readAmount(cells[columns.balance!], at(row, 'balance'));
        if (balance === null) return null;
        if (balance.formula) formulas.push(row);
        return balance.cents >= 0n ? { debit: balance.cents, credit: 0n } : { debit: 0n, credit: -balance.cents };
      }
      const debit = readAmount(cells[columns.debit!], at(row, 'debit'));
      const credit = readAmount(cells[columns.credit!], at(row, 'credit'));
      if (debit === null && credit === null) return null;
      if (debit?.formula || credit?.formula) formulas.push(row);
      const d = debit?.cents ?? 0n;
      const c = credit?.cents ?? 0n;
      if (d < 0n || c < 0n) {
        add(row, d < 0n ? 'debit' : 'credit', `${at(row, d < 0n ? 'debit' : 'credit')} is negative. In Debit and Credit columns every amount is positive; the column gives the side.`);
        return 'invalid';
      }
      if (d !== 0n && c !== 0n && !total) {
        add(row, null, `Row ${row} has both a debit (${formatUSD(d)}) and a credit (${formatUSD(c)}). A trial balance shows each line's net balance on one side.`);
        return 'invalid';
      }
      return { debit: d, credit: c };
    } catch (error) {
      if (!(error instanceof CellError)) throw error;
      add(row, null, error.message);
      return 'invalid';
    }
  };

  for (let r = header.row + 1; r < grid.length; r += 1) {
    const cells = grid[r] ?? [];
    const row = r + 1;
    if (cells.every(isBlank)) continue;
    const id = columns.account === undefined ? '' : textOf(cells[columns.account]);
    const name = columns.name === undefined ? '' : textOf(cells[columns.name]);

    if (GRAND_TOTAL.test(id) || (id === '' && GRAND_TOTAL.test(name))) {
      const total = amounts(cells, row, true);
      if (total !== null && total !== 'invalid') {
        fileTotal = layout === 'signed' ? { row, debit: total.debit - total.credit, credit: 0n } : { row, ...total };
      }
      continue;
    }
    if (SUBTOTAL.test(id) || (id === '' && SUBTOTAL.test(name))) {
      subtotals.push(row);
      continue;
    }
    const amount = amounts(cells, row);
    if (amount === 'invalid') continue;
    if (amount === null) {
      skipped.push(row);
      continue;
    }
    if (id === '') {
      add(row, 'account', `Row ${row} has an amount but no account number.`);
      continue;
    }
    if (id.length > LIMITS.idLength) add(row, 'account', `${at(row, 'account')}: account numbers can be at most ${LIMITS.idLength} characters.`);
    if (name.length > LIMITS.nameLength) add(row, 'name', `${at(row, 'name')}: account names can be at most ${LIMITS.nameLength} characters.`);
    const region = columns.region === undefined ? '' : textOf(cells[columns.region]);
    if (region.length > LIMITS.regionLength) add(row, 'region', `${at(row, 'region')}: regions can be at most ${LIMITS.regionLength} characters.`);
    const typeText = columns.kind === undefined ? '' : textOf(cells[columns.kind]);
    const kind = kindFromText(typeText);

    let account = accounts.get(id);
    if (account === undefined) {
      if (accounts.size === LIMITS.accounts) {
        add(row, 'account', `More than ${LIMITS.accounts.toLocaleString('en-US')} accounts. Import a summarised trial balance.`);
        break;
      }
      account = { id, name, nameRow: row, kind, typeText, typeRow: row, debit: 0n, credit: 0n, lines: 0, firstRow: row };
      accounts.set(id, account);
    } else {
      if (name !== '' && account.name !== '' && name !== account.name) {
        add(row, 'name', `Account ${id} is named "${account.name}" in row ${account.nameRow} and "${name}" in row ${row}. One account number needs one name.`);
      } else if (account.name === '' && name !== '') {
        account.name = name;
        account.nameRow = row;
      }
      if (typeText !== '' && account.typeText !== '' && normaliseKind(typeText) !== normaliseKind(account.typeText)) {
        add(row, 'kind', `Account ${id} has type "${account.typeText}" in row ${account.typeRow} and "${typeText}" in row ${row}.`);
      } else if (account.typeText === '' && typeText !== '') {
        account.typeText = typeText;
        account.typeRow = row;
        account.kind = kind;
      }
    }
    account.debit += amount.debit;
    account.credit += amount.credit;
    account.lines += 1;
    totalDebit += amount.debit;
    totalCredit += amount.credit;
    lines.push({ row, account: id, region, ...amount });
  }

  if (accounts.size === 0 && problems.length === 0) add(header.row + 1, null, `No account rows with amounts below the header in row ${header.row + 1}.`);
  if (problems.length === 0 && totalDebit !== totalCredit) {
    const difference = totalDebit > totalCredit ? totalDebit - totalCredit : totalCredit - totalDebit;
    problems.push({
      row: null,
      column: null,
      message: `The trial balance does not balance: debits ${formatUSD(totalDebit)}, credits ${formatUSD(totalCredit)}, a difference of ${formatUSD(difference)}. Check for missing or hidden rows.`,
    });
  }
  if (problems.length === 0 && fileTotal !== null) {
    const expected = layout === 'signed' ? { debit: totalDebit - totalCredit, credit: 0n } : { debit: totalDebit, credit: totalCredit };
    if (fileTotal.debit !== expected.debit || fileTotal.credit !== expected.credit) {
      problems.push({
        row: fileTotal.row,
        column: null,
        message:
          layout === 'signed'
            ? `The file's total row (row ${fileTotal.row}) shows ${formatUSD(fileTotal.debit)}, but the account rows add up to ${formatUSD(expected.debit)}.`
            : `The file's total row (row ${fileTotal.row}) shows debits ${formatUSD(fileTotal.debit)} and credits ${formatUSD(fileTotal.credit)}, but the account rows add up to ${formatUSD(expected.debit)} and ${formatUSD(expected.credit)}.`,
      });
    } else {
      notes.push(`The file's own total row (row ${fileTotal.row}) agrees with the account rows to the cent.`);
    }
  }
  if (problems.length > 0) return { ok: false, problems };

  const list = (rows: number[]) => (rows.length <= 8 ? rows.join(', ') : `${rows.slice(0, 8).join(', ')} and ${rows.length - 8} more`);
  if (subtotals.length > 0) notes.push(`Subtotal rows were left out: ${list(subtotals)}.`);
  if (skipped.length > 0) notes.push(`Rows without amounts were left out (headings or empty accounts): ${list(skipped)}.`);
  if (formulas.length > 0) notes.push(`Amounts in these rows are Excel formulas; the results saved in the file were used: ${list(formulas)}.`);

  const letters: Partial<Record<Field, string>> = {};
  for (const [field, index] of Object.entries(columns) as [Field, number][]) {
    if (layout === 'debit-credit' && field === 'balance') continue;
    letters[field] = columnLetter(index);
  }
  return {
    ok: true,
    trialBalance: {
      headerRow: header.row + 1,
      layout,
      columns: letters,
      accounts: [...accounts.values()].map(({ nameRow: _n, typeRow: _t, ...account }) => account),
      lines,
      totalDebit,
      totalCredit,
      fileTotal,
      notes,
    },
  };
}

// ---------------------------------------------------------------------------------------------------------------
// From trial balance to book

/** The book-to-tax lines a tester enters, in bridge order. Amounts are entered as positive numbers. */
export const BRIDGE_LINES = [
  { id: 'book-dep', label: 'Book depreciation added back', sign: 1n },
  { id: 'tax-dep', label: 'Tax depreciation deducted', sign: -1n },
  { id: 'non-deduct', label: 'Nondeductible expenses added back', sign: 1n },
] as const;
export type BridgeLineId = (typeof BRIDGE_LINES)[number]['id'];

/**
 * The cents a line contributes, by kind: revenue counts credit minus debit (a debit balance, such as sales returns,
 * reduces revenue); expenses and balance-sheet accounts count debit minus credit (a credit balance on an expense
 * account, such as a purchase discount, reduces expenses).
 */
export const netCents = (kind: AccountKind, debit: Cents, credit: Cents): Cents => (kind === 'revenue' ? credit - debit : debit - credit);

export interface ImportedBook {
  /** `typeText` is the file's own account type (for example "Other Current Asset"), kept as a hint for form-line
      suggestions: at most 64 characters, control characters replaced by spaces. */
  readonly accounts: readonly { readonly id: string; readonly name: string; readonly kind: AccountKind; readonly typeText: string }[];
  readonly rows: readonly { readonly account: string; readonly region: string; readonly cents: Cents }[];
  readonly adjustments: readonly { readonly id: BridgeLineId; readonly label: string; readonly cents: Cents }[];
}

/**
 * Builds the book input. `chosen` gives the type of each account the file left untyped (and may override the file).
 * `bridge` gives the three book-to-tax amounts as positive cents. Throws if an account still has no type.
 */
/** The file's type text cut to 64 UTF-16 units on a character boundary, without control characters. */
function typeHint(text: string): string {
  let out = '';
  for (const ch of text.replace(/[\p{Cc}\p{Cs}]/gu, ' ').trim()) {
    if (out.length + ch.length > 64) break;
    out += ch;
  }
  return out.trimEnd();
}

export function toBook(tb: TrialBalance, chosen: ReadonlyMap<string, AccountKind>, bridge: Readonly<Record<BridgeLineId, Cents>>): ImportedBook {
  const kinds = new Map<string, AccountKind>();
  const missing: string[] = [];
  const accounts = tb.accounts.map((account) => {
    const kind = chosen.get(account.id) ?? account.kind;
    if (kind === null) missing.push(account.id);
    else kinds.set(account.id, kind);
    return { id: account.id, name: account.name, kind: kind as AccountKind, typeText: typeHint(account.typeText) };
  });
  if (missing.length > 0) throw new Error(`Choose a type for ${missing.length === 1 ? 'account' : 'accounts'} ${missing.slice(0, 5).join(', ')}${missing.length > 5 ? ` and ${missing.length - 5} more` : ''}.`);
  return {
    accounts,
    rows: tb.lines.map((line) => ({ account: line.account, region: line.region, cents: netCents(kinds.get(line.account)!, line.debit, line.credit) })),
    adjustments: BRIDGE_LINES.map(({ id, label, sign }) => {
      const cents = bridge[id];
      if (cents < 0n) throw new Error(`${label}: enter a positive amount.`);
      if (cents > MAX_INPUT_CENTS) throw new Error(`${label}: the amount is larger than $10 trillion.`);
      return { id, label, cents: sign * cents };
    }),
  };
}

/** Expense accounts whose names mention depreciation or amortization: book depreciation is usually their total. */
export function depreciationAccounts(tb: TrialBalance, chosen: ReadonlyMap<string, AccountKind>): { id: string; name: string; cents: Cents }[] {
  return tb.accounts
    .filter((a) => (chosen.get(a.id) ?? a.kind) === 'expense' && /depreciation|amortization|amortisation/i.test(a.name))
    .map((a) => ({ id: a.id, name: a.name, cents: a.debit - a.credit }));
}
