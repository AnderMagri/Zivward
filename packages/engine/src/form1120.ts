/*
 * Form 1120 for tax year 2025: the line catalogue, suggested lines for trial-balance accounts, and the form's
 * totals from a mapping.
 *
 * Source: IRS Form 1120 (2025), Cat. No. 11450Q, printed "Created 9/26/25", https://www.irs.gov/pub/irs-pdf/f1120.pdf
 * (SHA-256 below). Labels are the printed text without dot leaders.
 *
 * Scope today: page 1 lines 1a to 28, Schedule L (end of year) and Schedule M-2. Not yet: lines 29 to 37 (net
 * operating loss, special deductions, tax, payments), Schedules C, J, K and M-1, Form 1125-A, beginning-of-year
 * balances. Mapping is classification only: it never changes book income or taxable income. Line 28 must equal
 * the engine's taxable income, and Schedule L must balance, or the form is withheld.
 */
import type { AccountKind } from './book.ts';
import { formatUSD as usd, type Cents } from './money.ts';

export const FORM_1120_2025 = {
  id: '1120-2025',
  form: 'Form 1120',
  title: 'U.S. Corporation Income Tax Return',
  taxYear: 2025,
  catalogNumber: 'Cat. No. 11450Q',
  printed: 'Created 9/26/25',
  url: 'https://www.irs.gov/pub/irs-pdf/f1120.pdf',
  sha256: '016c7fb4042a565c23a98014b17019af7ddc89e3260dd3f926b84d6688b7be6e',
} as const;
export type FormCatalogId = typeof FORM_1120_2025.id;

export type FormSchedule = 'Page 1' | 'Schedule L' | 'Schedule M-2';
export type FormPart = 'income' | 'deductions' | 'assets' | 'liabilities' | 'retained';

export interface FormLine {
  /** Stable ID, for example p1.1a, L.10b, M2.5a. */
  readonly id: string;
  readonly schedule: FormSchedule;
  /** The line number as printed: 1a, 13, 22b. */
  readonly line: string;
  readonly label: string;
  readonly part: FormPart;
  /** The kind of account this line takes, or null for a line the form computes. */
  readonly accepts: AccountKind | null;
  /** For a line that takes accounts: debit means debit − credit is positive on the line, credit the reverse. */
  readonly flow: 'debit' | 'credit' | null;
  /** The line is subtracted in its total (returns and allowances, "Less …" lines, treasury stock, distributions). */
  readonly less: boolean;
}

const line = (
  id: string, schedule: FormSchedule, number: string, label: string, part: FormPart,
  accepts: AccountKind | null, flow: 'debit' | 'credit' | null, less = false,
): FormLine => ({ id, schedule, line: number, label, part, accepts, flow, less });
const p1 = (n: string, label: string, part: FormPart, accepts: AccountKind | null, flow: 'debit' | 'credit' | null, less = false) =>
  line(`p1.${n}`, 'Page 1', n, label, part, accepts, flow, less);
const sl = (n: string, label: string, part: FormPart, flow: 'debit' | 'credit' | null, less = false) =>
  line(`L.${n}`, 'Schedule L', n, label, part, flow === null ? null : 'balance', flow, less);
const m2 = (n: string, label: string, flow: 'debit' | 'credit' | null, less = false) =>
  line(`M2.${n}`, 'Schedule M-2', n, label, 'retained', flow === null ? null : 'balance', flow, less);

/** Every line in scope, in form order. */
export const FORM_LINES: readonly FormLine[] = [
  p1('1a', 'Gross receipts or sales', 'income', 'revenue', 'credit'),
  p1('1b', 'Returns and allowances', 'income', 'revenue', 'debit', true),
  p1('1c', 'Balance. Subtract line 1b from line 1a', 'income', null, null),
  p1('2', 'Cost of goods sold (attach Form 1125-A)', 'income', 'expense', 'debit', true),
  p1('3', 'Gross profit. Subtract line 2 from line 1c', 'income', null, null),
  p1('4', 'Dividends and inclusions (Schedule C, line 23)', 'income', 'revenue', 'credit'),
  p1('5', 'Interest', 'income', 'revenue', 'credit'),
  p1('6', 'Gross rents', 'income', 'revenue', 'credit'),
  p1('7', 'Gross royalties', 'income', 'revenue', 'credit'),
  p1('8', 'Capital gain net income (attach Schedule D (Form 1120))', 'income', 'revenue', 'credit'),
  p1('9', 'Net gain or (loss) from Form 4797, Part II, line 17 (attach Form 4797)', 'income', 'revenue', 'credit'),
  p1('10', 'Other income (see instructions—attach statement)', 'income', 'revenue', 'credit'),
  p1('11', 'Total income. Add lines 3 through 10', 'income', null, null),
  p1('12', 'Compensation of officers (see instructions—attach Form 1125-E)', 'deductions', 'expense', 'debit'),
  p1('13', 'Salaries and wages (less employment credits)', 'deductions', 'expense', 'debit'),
  p1('14', 'Repairs and maintenance', 'deductions', 'expense', 'debit'),
  p1('15', 'Bad debts', 'deductions', 'expense', 'debit'),
  p1('16', 'Rents', 'deductions', 'expense', 'debit'),
  p1('17', 'Taxes and licenses', 'deductions', 'expense', 'debit'),
  p1('18', 'Interest (see instructions)', 'deductions', 'expense', 'debit'),
  p1('19', 'Charitable contributions', 'deductions', 'expense', 'debit'),
  p1('20', 'Depreciation from Form 4562 not claimed on Form 1125-A or elsewhere on return (attach Form 4562)', 'deductions', 'expense', 'debit'),
  p1('21', 'Depletion', 'deductions', 'expense', 'debit'),
  p1('22', 'Advertising', 'deductions', 'expense', 'debit'),
  p1('23', 'Pension, profit-sharing, etc., plans', 'deductions', 'expense', 'debit'),
  p1('24', 'Employee benefit programs', 'deductions', 'expense', 'debit'),
  p1('25', 'Energy efficient commercial buildings deduction (attach Form 7205)', 'deductions', 'expense', 'debit'),
  p1('26', 'Other deductions (attach statement)', 'deductions', 'expense', 'debit'),
  p1('27', 'Total deductions. Add lines 12 through 26', 'deductions', null, null),
  p1('28', 'Taxable income before net operating loss deduction and special deductions. Subtract line 27 from line 11.', 'deductions', null, null),

  sl('1', 'Cash', 'assets', 'debit'),
  sl('2a', 'Trade notes and accounts receivable', 'assets', 'debit'),
  sl('2b', 'Less allowance for bad debts', 'assets', 'credit', true),
  sl('3', 'Inventories', 'assets', 'debit'),
  sl('4', 'U.S. government obligations', 'assets', 'debit'),
  sl('5', 'Tax-exempt securities (see instructions)', 'assets', 'debit'),
  sl('6', 'Other current assets (attach statement)', 'assets', 'debit'),
  sl('7', 'Loans to shareholders', 'assets', 'debit'),
  sl('8', 'Mortgage and real estate loans', 'assets', 'debit'),
  sl('9', 'Other investments (attach statement)', 'assets', 'debit'),
  sl('10a', 'Buildings and other depreciable assets', 'assets', 'debit'),
  sl('10b', 'Less accumulated depreciation', 'assets', 'credit', true),
  sl('11a', 'Depletable assets', 'assets', 'debit'),
  sl('11b', 'Less accumulated depletion', 'assets', 'credit', true),
  sl('12', 'Land (net of any amortization)', 'assets', 'debit'),
  sl('13a', 'Intangible assets (amortizable only)', 'assets', 'debit'),
  sl('13b', 'Less accumulated amortization', 'assets', 'credit', true),
  sl('14', 'Other assets (attach statement)', 'assets', 'debit'),
  sl('15', 'Total assets', 'assets', null),
  sl('16', 'Accounts payable', 'liabilities', 'credit'),
  sl('17', 'Mortgages, notes, bonds payable in less than 1 year', 'liabilities', 'credit'),
  sl('18', 'Other current liabilities (attach statement)', 'liabilities', 'credit'),
  sl('19', 'Loans from shareholders', 'liabilities', 'credit'),
  sl('20', 'Mortgages, notes, bonds payable in 1 year or more', 'liabilities', 'credit'),
  sl('21', 'Other liabilities (attach statement)', 'liabilities', 'credit'),
  sl('22a', 'Capital stock: Preferred stock', 'liabilities', 'credit'),
  sl('22b', 'Capital stock: Common stock', 'liabilities', 'credit'),
  sl('23', 'Additional paid-in capital', 'liabilities', 'credit'),
  sl('24', 'Retained earnings—Appropriated (attach statement)', 'liabilities', 'credit'),
  sl('25', 'Retained earnings—Unappropriated', 'liabilities', null),
  sl('26', 'Adjustments to shareholders’ equity (attach statement)', 'liabilities', 'credit'),
  sl('27', 'Less cost of treasury stock', 'liabilities', 'debit', true),
  sl('28', 'Total liabilities and shareholders’ equity', 'liabilities', null),

  m2('1', 'Balance at beginning of year', 'credit'),
  m2('2', 'Net income (loss) per books', null),
  m2('3', 'Other increases (itemize)', 'credit'),
  m2('4', 'Add lines 1, 2, and 3', null),
  m2('5a', 'Distributions: Cash', 'debit', true),
  m2('5b', 'Distributions: Stock', 'debit', true),
  m2('5c', 'Distributions: Property', 'debit', true),
  m2('6', 'Other decreases (itemize)', 'debit', true),
  m2('7', 'Add lines 5 and 6', null),
  m2('8', 'Balance at end of year (line 4 less line 7)', null),
];

const BY_ID = new Map(FORM_LINES.map((l) => [l.id, l]));
export const formLine = (id: string): FormLine | undefined => BY_ID.get(id);

/** The lines an account of this kind may be mapped to, in form order. */
export const linesFor = (kind: AccountKind): readonly FormLine[] => FORM_LINES.filter((l) => l.accepts === kind);

/** Why an account cannot be mapped to a line, or null when it can. */
export function mappingProblem(kind: AccountKind, lineId: string): string | null {
  const target = BY_ID.get(lineId);
  if (target === undefined) return `There is no line ${lineId} on Form 1120 (${FORM_1120_2025.taxYear}).`;
  if (target.accepts === null) return `${target.schedule} line ${target.line} is computed by the form; map the accounts to the lines it adds up.`;
  if (target.accepts !== kind) {
    const what = { revenue: 'a revenue account', expense: 'an expense account', balance: 'a balance-sheet account' }[kind];
    return `${target.schedule} line ${target.line} does not take ${what}.`;
  }
  return null;
}

/**
 * Where each book-to-tax adjustment lands on page 1. Adjustments change deductions: an add-back (positive)
 * reduces the line, a deduction (negative) increases it. Any other adjustment goes to line 26.
 */
export const ADJUSTMENT_LINES: Readonly<Record<string, string>> = { 'book-dep': 'p1.20', 'tax-dep': 'p1.20', 'non-deduct': 'p1.26' };
const OTHER_ADJUSTMENT_LINE = 'p1.26';
export const adjustmentLine = (adjustmentId: string): string => ADJUSTMENT_LINES[adjustmentId] ?? OTHER_ADJUSTMENT_LINE;

// ---------------------------------------------------------------------------------------------- suggestions

export interface MappableAccount {
  readonly id: string;
  readonly name: string;
  readonly kind: AccountKind;
  /** The file's own account type, for example QuickBooks "Other Current Asset". Optional. */
  readonly typeText?: string;
}

const has = (text: string, pattern: RegExp) => pattern.test(text);

/**
 * A suggested line for an account, from its kind, its type in the file and its name. A suggestion only: the
 * preparer confirms every line. Null when nothing is clear enough to suggest (for example federal income tax).
 */
export function suggestLine(account: MappableAccount): string | null {
  const name = account.name.toLowerCase();
  const type = (account.typeText ?? '').toLowerCase().trim();
  if (account.kind === 'revenue') {
    if (has(name, /\breturns?\b|allowances?|\bdiscounts?\b|refunds? to customers/)) return 'p1.1b';
    if (has(name, /dividend/)) return 'p1.4';
    if (has(name, /interest/)) return 'p1.5';
    if (has(name, /royalt/)) return 'p1.7';
    if (has(name, /\brent(s|al)?\b|\blease income/)) return 'p1.6';
    if (has(name, /capital gain/)) return 'p1.8';
    if (has(name, /\bgain|\bloss/) && has(name, /sale|dispos|asset|equipment|vehicle|property/)) return 'p1.9';
    if (type === 'other income') return 'p1.10';
    return 'p1.1a';
  }
  if (account.kind === 'expense') {
    if (has(name, /income tax/) && !has(name, /\bstate\b|\blocal\b/)) return null; // federal income tax is not deductible
    if (type === 'cost of goods sold' || has(name, /cost of (goods|sales|revenue)|\bcogs\b|\bpurchases?\b|inbound freight|freight[- ]in|shrinkage|inventory/)) return 'p1.2';
    if (has(name, /\bofficers?\b/)) return 'p1.12';
    if (has(name, /\btax(es)?\b|licen[cs]e/)) return 'p1.17';
    if (has(name, /salar|wages?|payroll|commissions? paid|bonus/)) return 'p1.13';
    if (has(name, /repair|maintenance/)) return 'p1.14';
    if (has(name, /bad debt/)) return 'p1.15';
    if (has(name, /\brents?\b|\blease\b|\brental\b/)) return 'p1.16';
    if (has(name, /interest/)) return 'p1.18';
    if (has(name, /charit|donation|contribution/) && !has(name, /401|pension|retirement/)) return 'p1.19';
    if (has(name, /depreciation/)) return 'p1.20';
    if (has(name, /depletion/)) return 'p1.21';
    if (has(name, /advertis|marketing/)) return 'p1.22';
    if (has(name, /pension|profit[- ]sharing|401\s?\(?k|retirement plan/)) return 'p1.23';
    if (has(name, /employee benefit|benefits?\b|health insurance|group insurance|medical insurance/)) return 'p1.24';
    return 'p1.26';
  }
  // Balance-sheet accounts.
  if (has(name, /accumulated depreciation/)) return 'L.10b';
  if (has(name, /accumulated amorti[sz]ation/)) return 'L.13b';
  if (has(name, /accumulated depletion/)) return 'L.11b';
  if (has(name, /allowance for (doubtful|bad|uncollect)/)) return 'L.2b';
  if (has(name, /retained earnings/)) return 'M2.1';
  if (has(name, /dividends? (paid|declared)|distributions?\b|\bdraws?\b/)) return 'M2.5a';
  if (has(name, /treasury stock/)) return 'L.27';
  if (has(name, /preferred stock/)) return 'L.22a';
  if (has(name, /common stock|capital stock/)) return 'L.22b';
  if (has(name, /paid[- ]in capital|\bapic\b/)) return 'L.23';
  if (has(name, /(loans?|due) (to|from) (shareholders?|officers?|owners?)|shareholder loans?/)) {
    return type.includes('liabilit') || has(name, /\bto\b|payable/) ? 'L.19' : 'L.7';
  }
  // Liabilities by the file's type first, so "Equipment loan" is a loan, not equipment.
  if (type === 'accounts payable' || type === 'a/p' || has(name, /accounts payable|trade payable/)) return 'L.16';
  if (type === 'credit card') return 'L.18';
  if (type === 'long term liability' || type === 'long term liabilities') {
    return has(name, /loan|note|mortgage|bond/) ? 'L.20' : 'L.21';
  }
  if (type === 'other current liability' || type === 'other current liabilities' || type === 'current liability' || type === 'current liabilities') {
    return has(name, /\bloan|\bnote|line of credit|current portion/) ? 'L.17' : 'L.18';
  }
  if (type === 'liability' || type === 'liabilities' || has(name, /payable|accrued|deferred revenue|unearned|\bloan\b|line of credit/)) {
    return has(name, /\bloan|\bnote|mortgage|line of credit/) ? (has(name, /long[- ]term/) ? 'L.20' : 'L.17') : 'L.18';
  }
  if (type === 'equity') return null;
  if (type === 'bank' || has(name, /\bcash\b|checking|savings|petty|money market/)) return 'L.1';
  if (type === 'accounts receivable' || type === 'a/r' || has(name, /receivable/)) return 'L.2a';
  if (has(name, /inventor/)) return 'L.3';
  if (has(name, /treasury bills?|u\.?s\.? (government|treasury)/)) return 'L.4';
  if (has(name, /municipal|tax[- ]exempt/)) return 'L.5';
  if (has(name, /\bland\b/) && !has(name, /improvement/)) return 'L.12';
  if (type === 'fixed asset' || type === 'fixed assets' || has(name, /equipment|vehicles?|machinery|furniture|buildings?|leasehold|improvements?|computers?/)) return 'L.10a';
  if (has(name, /goodwill|intangible|customer list|patent|trademark|copyright|franchise/)) return 'L.13a';
  if (type === 'other current asset' || type === 'other current assets' || type === 'current asset' || type === 'current assets' || has(name, /prepaid/)) return 'L.6';
  if (type === 'other asset' || type === 'other assets' || has(name, /deposit/)) return 'L.14';
  return null;
}

// ---------------------------------------------------------------------------------------------- the form

export interface FormAccount extends MappableAccount {
  /** The account's total in the engine's convention: revenue credit − debit; expense and balance debit − credit. */
  readonly cents: Cents;
}

export interface FormAdjustment {
  readonly id: string;
  readonly label: string;
  /** As in the engine: positive increases taxable income, negative reduces it. */
  readonly cents: Cents;
}

export interface FormInput {
  readonly accounts: readonly FormAccount[];
  readonly adjustments: readonly FormAdjustment[];
  /** Account ID to line ID. Entries for accounts not in this trial balance are ignored. */
  readonly mapping: ReadonlyMap<string, string>;
  /** The engine's figures for the same revision, for the cross-checks. */
  readonly bookIncome: Cents;
  readonly taxableIncome: Cents;
}

export interface LineSource {
  readonly kind: 'account' | 'adjustment';
  readonly id: string;
  readonly label: string;
  /** What this source adds to the line, in the line's own direction. */
  readonly cents: Cents;
}

export interface LineValue {
  readonly line: FormLine;
  /** Null while the form is withheld. */
  readonly cents: Cents | null;
  readonly sources: readonly LineSource[];
  /** For a computed line: how the form computes it. */
  readonly formula: string | null;
}

export interface FormCheck {
  readonly id: 'book-income' | 'taxable-income' | 'balance-sheet';
  readonly ok: boolean;
  readonly message: string;
}

export interface FormResult {
  readonly catalog: FormCatalogId;
  /** Every account is mapped to a line that takes it. */
  readonly complete: boolean;
  /** Complete and every check passed: only then are the amounts shown. */
  readonly ready: boolean;
  readonly unmapped: readonly string[];
  readonly problems: readonly { readonly account: string; readonly line: string; readonly message: string }[];
  readonly lines: readonly LineValue[];
  readonly checks: readonly FormCheck[];
  readonly warnings: readonly string[];
}

const FORMULAS: Readonly<Record<string, string>> = {
  'p1.1c': 'Line 1a minus line 1b',
  'p1.3': 'Line 1c minus line 2',
  'p1.11': 'Lines 3 through 10',
  'p1.27': 'Lines 12 through 26',
  'p1.28': 'Line 11 minus line 27',
  'L.15': 'Lines 1 through 14, less lines 2b, 10b, 11b and 13b',
  'L.25': 'Schedule M-2, line 8',
  'L.28': 'Lines 16 through 26, less line 27',
  'M2.2': 'Revenue less expenses in the trial balance',
  'M2.4': 'Lines 1, 2 and 3',
  'M2.7': 'Lines 5a, 5b, 5c and 6',
  'M2.8': 'Line 4 less line 7',
};

/** Computes the form's lines from the trial balance, the adjustments and the mapping. */
export function buildForm(input: FormInput): FormResult {
  const unmapped: string[] = [];
  const problems: { account: string; line: string; message: string }[] = [];
  const sources = new Map<string, LineSource[]>(FORM_LINES.map((l) => [l.id, []]));

  for (const account of input.accounts) {
    const lineId = input.mapping.get(account.id);
    if (lineId === undefined) {
      unmapped.push(account.id);
      continue;
    }
    const problem = mappingProblem(account.kind, lineId);
    if (problem !== null) {
      problems.push({ account: account.id, line: lineId, message: problem });
      continue;
    }
    const target = BY_ID.get(lineId)!;
    const debit = account.kind === 'revenue' ? -account.cents : account.cents;
    sources.get(lineId)!.push({ kind: 'account', id: account.id, label: account.name, cents: target.flow === 'debit' ? debit : -debit });
  }
  for (const adjustment of input.adjustments) {
    if (adjustment.cents === 0n) continue;
    sources.get(adjustmentLine(adjustment.id))!.push({ kind: 'adjustment', id: adjustment.id, label: adjustment.label || adjustment.id, cents: -adjustment.cents });
  }

  const complete = unmapped.length === 0 && problems.length === 0;
  const v = new Map<string, Cents>();
  for (const l of FORM_LINES) if (l.accepts !== null) v.set(l.id, sources.get(l.id)!.reduce((sum, s) => sum + s.cents, 0n));
  const get = (id: string): Cents => v.get(id)!;
  const sum = (ids: readonly string[]) => ids.reduce((total, id) => total + get(id), 0n);

  v.set('p1.1c', get('p1.1a') - get('p1.1b'));
  v.set('p1.3', get('p1.1c') - get('p1.2'));
  v.set('p1.11', get('p1.3') + sum(['p1.4', 'p1.5', 'p1.6', 'p1.7', 'p1.8', 'p1.9', 'p1.10']));
  v.set('p1.27', sum(FORM_LINES.filter((l) => l.part === 'deductions' && l.accepts !== null).map((l) => l.id)));
  v.set('p1.28', get('p1.11') - get('p1.27'));
  const bookIncome = input.accounts.reduce((total, a) => (a.kind === 'revenue' ? total + a.cents : a.kind === 'expense' ? total - a.cents : total), 0n);
  v.set('M2.2', bookIncome);
  v.set('M2.4', sum(['M2.1', 'M2.2', 'M2.3']));
  v.set('M2.7', sum(['M2.5a', 'M2.5b', 'M2.5c', 'M2.6']));
  v.set('M2.8', get('M2.4') - get('M2.7'));
  v.set('L.25', get('M2.8'));
  const signed = (l: FormLine) => (l.less ? -get(l.id) : get(l.id));
  v.set('L.15', FORM_LINES.filter((l) => l.schedule === 'Schedule L' && l.part === 'assets' && l.accepts !== null).reduce((t, l) => t + signed(l), 0n));
  v.set('L.28', FORM_LINES.filter((l) => l.schedule === 'Schedule L' && l.part === 'liabilities' && l.id !== 'L.28').reduce((t, l) => t + signed(l), 0n));

  const checks: FormCheck[] = [];
  const warnings: string[] = [];
  if (complete) {
    checks.push({
      id: 'book-income',
      ok: bookIncome === input.bookIncome,
      message: bookIncome === input.bookIncome
        ? `Net income per books (Schedule M-2, line 2) equals book income on the review: ${usd(bookIncome)}.`
        : `Net income per books from the accounts (${usd(bookIncome)}) differs from book income on the review (${usd(input.bookIncome)}).`,
    });
    const line28 = get('p1.28');
    checks.push({
      id: 'taxable-income',
      ok: line28 === input.taxableIncome,
      message: line28 === input.taxableIncome
        ? `Line 28 equals taxable income on the review: ${usd(line28)}.`
        : `Line 28 (${usd(line28)}) differs from taxable income on the review (${usd(input.taxableIncome)}).`,
    });
    const assets = get('L.15');
    const claims = get('L.28');
    checks.push({
      id: 'balance-sheet',
      ok: assets === claims,
      message: assets === claims
        ? `Schedule L balances: total assets (line 15) and total liabilities and shareholders’ equity (line 28) are both ${usd(assets)}.`
        : `Schedule L does not balance: total assets ${usd(assets)}, total liabilities and shareholders’ equity ${usd(claims)}.`,
    });
    for (const l of FORM_LINES) {
      if (l.accepts === null || l.id === 'p1.9' || l.id === 'L.26') continue;
      const value = get(l.id);
      if (value >= 0n) continue;
      warnings.push(
        l.id === 'p1.8'
          ? `Line 8 is negative (${usd(value)}). A net capital loss is not deducted on page 1; it belongs on Schedule M-1, line 3, which LedgeFast does not compute yet.`
          : `${l.schedule} line ${l.line} (${l.label}) is negative: ${usd(value)}. Check the accounts${l.schedule === 'Page 1' ? ' and adjustments' : ''} on it.`,
      );
    }
  }
  const ready = complete && checks.every((c) => c.ok);
  return {
    catalog: FORM_1120_2025.id,
    complete,
    ready,
    unmapped,
    problems,
    lines: FORM_LINES.map((l) => ({ line: l, cents: ready ? get(l.id) : null, sources: sources.get(l.id)!, formula: FORMULAS[l.id] ?? null })),
    checks,
    warnings: ready ? warnings : [],
  };
}
