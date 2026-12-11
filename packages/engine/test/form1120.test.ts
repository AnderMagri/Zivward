/* Form 1120 (2025): the line catalogue against the printed form, suggestions, the Harbor Lane sample computed by
   hand, blocking, and two invariants over random books (line 28 equals taxable income; Schedule L balances). */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  buildForm,
  createBook,
  FORM_1120_2025,
  FORM_LINES,
  linesFor,
  mappingProblem,
  parseCsv,
  readTrialBalance,
  suggestLine,
  toBook,
  type AccountKind,
  type FormAccount,
  type FormAdjustment,
  type FormResult,
} from '../src/index.ts';

const numbers = (schedule: string) => FORM_LINES.filter((l) => l.schedule === schedule).map((l) => l.line);

test('the catalogue has every line of the 2025 form in scope, in printed order', () => {
  assert.equal(FORM_1120_2025.taxYear, 2025);
  assert.equal(FORM_1120_2025.catalogNumber, 'Cat. No. 11450Q');
  assert.deepEqual(numbers('Page 1'), ['1a', '1b', '1c', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11', '12', '13', '14', '15', '16', '17', '18', '19', '20', '21', '22', '23', '24', '25', '26', '27', '28']);
  assert.deepEqual(numbers('Schedule L'), ['1', '2a', '2b', '3', '4', '5', '6', '7', '8', '9', '10a', '10b', '11a', '11b', '12', '13a', '13b', '14', '15', '16', '17', '18', '19', '20', '21', '22a', '22b', '23', '24', '25', '26', '27', '28']);
  assert.deepEqual(numbers('Schedule M-2'), ['1', '2', '3', '4', '5a', '5b', '5c', '6', '7', '8']);
  assert.equal(new Set(FORM_LINES.map((l) => l.id)).size, FORM_LINES.length);
  // Labels as printed on the 2025 form (spot checks, including the lines that changed in recent years).
  const label = (id: string) => FORM_LINES.find((l) => l.id === id)!.label;
  assert.equal(label('p1.20'), 'Depreciation from Form 4562 not claimed on Form 1125-A or elsewhere on return (attach Form 4562)');
  assert.equal(label('p1.25'), 'Energy efficient commercial buildings deduction (attach Form 7205)');
  assert.equal(label('p1.28'), 'Taxable income before net operating loss deduction and special deductions. Subtract line 27 from line 11.');
  assert.equal(label('L.13a'), 'Intangible assets (amortizable only)');
  assert.equal(label('M2.8'), 'Balance at end of year (line 4 less line 7)');
  // Computed lines take no accounts; every other line takes exactly one kind.
  for (const id of ['p1.1c', 'p1.3', 'p1.11', 'p1.27', 'p1.28', 'L.15', 'L.25', 'L.28', 'M2.2', 'M2.4', 'M2.7', 'M2.8']) {
    assert.equal(FORM_LINES.find((l) => l.id === id)!.accepts, null, id);
  }
  assert.equal(linesFor('revenue').length, 9);
  assert.equal(linesFor('expense').length, 16);
  assert.equal(linesFor('balance').length, 36); // Schedule L: 18 asset and 12 liability and equity lines; M-2: lines 1, 3, 5a, 5b, 5c and 6
});

test('a line refuses accounts of the wrong kind, computed lines and unknown lines', () => {
  assert.equal(mappingProblem('revenue', 'p1.1a'), null);
  assert.match(mappingProblem('expense', 'p1.1a')!, /does not take an expense account/);
  assert.match(mappingProblem('balance', 'p1.26')!, /does not take a balance-sheet account/);
  assert.match(mappingProblem('revenue', 'p1.11')!, /computed by the form/);
  assert.match(mappingProblem('balance', 'L.99')!, /There is no line L.99/);
});

// ------------------------------------------------------------------------------------------------ Harbor Lane

const harbor = () => {
  const read = readTrialBalance(parseCsv(readFileSync(new URL('../../../test-files/Harbor-Lane-Supply-TB-2025.csv', import.meta.url), 'utf8')));
  if (!read.ok) assert.fail(read.problems[0]!.message);
  const bridge = { 'book-dep': 15_218_233n, 'tax-dep': 21_980_637n, 'non-deduct': 1_177_119n };
  const input = toBook(read.trialBalance, new Map(), bridge);
  const figures = createBook({ ...input, rateBps: 2100 }).current().figures;
  const accounts: FormAccount[] = read.trialBalance.accounts.map((a) => {
    const cents = input.rows.filter((r) => r.account === a.id).reduce((t, r) => t + r.cents, 0n);
    return { id: a.id, name: a.name, kind: a.kind!, typeText: a.typeText, cents };
  });
  const adjustments: FormAdjustment[] = input.adjustments.map((a) => ({ id: a.id, label: a.id, cents: a.cents }));
  return { accounts, adjustments, figures };
};

// Written from the account names by hand, not from the suggestion rules.
const HARBOR_LINES: Readonly<Record<string, string>> = {
  1000: 'L.1', 1010: 'L.1', 1100: 'L.2a', 1110: 'L.2b', 1200: 'L.3', 1300: 'L.6', 1500: 'L.10a', 1510: 'L.10a', 1590: 'L.10b',
  1700: 'L.13a', 1710: 'L.13b', 2000: 'L.16', 2050: 'L.18', 2100: 'L.18', 2110: 'L.18', 2500: 'L.20', 3000: 'L.22b',
  3100: 'M2.1', 3200: 'M2.5a', 4000: 'p1.1a', 4010: 'p1.1b', 4020: 'p1.1b', 4100: 'p1.1a', 5000: 'p1.2', 5010: 'p1.2',
  5020: 'p1.2', 5030: 'p1.2', 6000: 'p1.13', 6010: 'p1.17', 6020: 'p1.24', 6100: 'p1.16', 6110: 'p1.26', 6120: 'p1.14',
  6200: 'p1.26', 6300: 'p1.20', 6310: 'p1.26', 6400: 'p1.22', 6410: 'p1.26', 6420: 'p1.26', 6500: 'p1.26', 6510: 'p1.26',
  6600: 'p1.26', 6700: 'p1.26', 6800: 'p1.15', 6900: 'p1.26', 7000: 'p1.5', 7100: 'p1.9', 8000: 'p1.18',
};

test('suggestions for the Harbor Lane sample: every account gets the line a preparer would choose', () => {
  const { accounts } = harbor();
  assert.equal(accounts.length, 48);
  for (const a of accounts) assert.equal(suggestLine(a), HARBOR_LINES[a.id], `${a.id} ${a.name} (${a.typeText})`);
});

test('suggestions: loans are not equipment, federal income tax is left to the preparer, names work without types', () => {
  const s = (name: string, kind: AccountKind, typeText = '') => suggestLine({ id: 'x', name, kind, typeText });
  assert.equal(s('Equipment loan', 'balance', 'Long Term Liability'), 'L.20');
  assert.equal(s('Equipment loan payable', 'balance'), 'L.17');
  assert.equal(s('Warehouse equipment', 'balance'), 'L.10a');
  assert.equal(s('Land', 'balance'), 'L.12');
  assert.equal(s('Loan to shareholder', 'balance'), 'L.19');
  assert.equal(s('Due from officer', 'balance'), 'L.7');
  assert.equal(s('Federal income tax expense', 'expense'), null);
  assert.equal(s('State income tax', 'expense'), 'p1.17');
  assert.equal(s('401(k) contributions', 'expense'), 'p1.23');
  assert.equal(s('Officer salaries', 'expense'), 'p1.12');
  assert.equal(s('Rental income', 'revenue'), 'p1.6');
  assert.equal(s('Owner equity', 'balance', 'Equity'), null);
  assert.equal(s('Suspense', 'balance'), null);
});

const value = (form: FormResult, id: string) => form.lines.find((l) => l.line.id === id)!.cents;

test('Harbor Lane, mapped: every line equals the hand computation', () => {
  const { accounts, adjustments, figures } = harbor();
  const form = buildForm({ accounts, adjustments, mapping: new Map(Object.entries(HARBOR_LINES)), bookIncome: figures.bookIncome, taxableIncome: figures.taxableIncome });
  assert.ok(form.complete && form.ready, JSON.stringify(form.checks));
  assert.deepEqual(form.warnings, []);
  const expected: Record<string, bigint> = {
    // Page 1. Line 20: book depreciation 143,782.33 − add-back 152,182.33 + tax depreciation 219,806.37.
    // Line 26: ten accounts 286,773.84 − nondeductible add-back 11,771.19.
    'p1.1a': 847_661_663n, 'p1.1b': 13_762_620n, 'p1.1c': 833_899_043n, 'p1.2': 540_372_941n, 'p1.3': 293_526_102n,
    'p1.4': 0n, 'p1.5': 431_266n, 'p1.9': 1_250_000n, 'p1.11': 295_207_368n,
    'p1.13': 118_462_055n, 'p1.14': 2_738_406n, 'p1.15': 1_578_210n, 'p1.16': 21_600_000n, 'p1.17': 9_286_612n,
    'p1.18': 4_731_864n, 'p1.20': 21_140_637n, 'p1.22': 4_471_892n, 'p1.24': 13_840_477n, 'p1.26': 27_500_265n,
    'p1.27': 225_350_418n, 'p1.28': 69_856_950n,
    // Schedule L, end of year.
    'L.1': 45_135_618n, 'L.2a': 112_638_452n, 'L.2b': 3_379_154n, 'L.3': 187_261_507n, 'L.6': 4_621_250n,
    'L.10a': 98_305_000n, 'L.10b': 40_211_866n, 'L.13a': 8_400_000n, 'L.13b': 2_520_000n, 'L.15': 410_250_807n,
    'L.16': 94_820_739n, 'L.18': 10_298_544n, 'L.20': 54_000_000n, 'L.22b': 25_000_000n, 'L.25': 226_131_524n, 'L.28': 410_250_807n,
    // Schedule M-2.
    'M2.1': 165_689_289n, 'M2.2': 75_442_235n, 'M2.4': 241_131_524n, 'M2.5a': 15_000_000n, 'M2.7': 15_000_000n, 'M2.8': 226_131_524n,
  };
  for (const [id, cents] of Object.entries(expected)) assert.equal(value(form, id), cents, id);
  assert.equal(figures.taxableIncome, 69_856_950n);
  assert.deepEqual(form.checks.map((c) => [c.id, c.ok]), [['book-income', true], ['taxable-income', true], ['balance-sheet', true]]);
  // The trace: line 20 shows the account and both adjustments.
  const line20 = form.lines.find((l) => l.line.id === 'p1.20')!;
  assert.deepEqual(line20.sources.map((s) => [s.kind, s.id, s.cents]), [['account', '6300', 14_378_233n], ['adjustment', 'book-dep', -15_218_233n], ['adjustment', 'tax-dep', 21_980_637n]]);
});

test('unmapped and wrongly mapped accounts block the form: no amounts are shown', () => {
  const { accounts, adjustments, figures } = harbor();
  const mapping = new Map(Object.entries(HARBOR_LINES));
  mapping.delete('6410');
  mapping.set('4000', 'p1.26');
  const form = buildForm({ accounts, adjustments, mapping, bookIncome: figures.bookIncome, taxableIncome: figures.taxableIncome });
  assert.equal(form.complete, false);
  assert.equal(form.ready, false);
  assert.deepEqual(form.unmapped, ['6410']);
  assert.deepEqual(form.problems.map((p) => p.account), ['4000']);
  assert.ok(form.lines.every((l) => l.cents === null));
  assert.deepEqual(form.checks, []);
});

test('a mapping kept from another period ignores accounts this trial balance does not have', () => {
  const { accounts, adjustments, figures } = harbor();
  const mapping = new Map([...Object.entries(HARBOR_LINES), ['9999', 'p1.26']]);
  assert.ok(buildForm({ accounts, adjustments, mapping, bookIncome: figures.bookIncome, taxableIncome: figures.taxableIncome }).ready);
});

test('a check that fails withholds the form', () => {
  const { accounts, adjustments, figures } = harbor();
  const form = buildForm({ accounts, adjustments, mapping: new Map(Object.entries(HARBOR_LINES)), bookIncome: figures.bookIncome, taxableIncome: figures.taxableIncome + 1n });
  assert.equal(form.complete, true);
  assert.equal(form.ready, false);
  assert.deepEqual(form.checks.filter((c) => !c.ok).map((c) => c.id), ['taxable-income']);
  assert.ok(form.lines.every((l) => l.cents === null));
});

test('a net capital loss on line 8 is flagged for review', () => {
  const accounts: FormAccount[] = [
    { id: '4000', name: 'Sales', kind: 'revenue', cents: 100_000n },
    { id: '4900', name: 'Capital loss', kind: 'revenue', cents: -5_000n },
    { id: '1000', name: 'Cash', kind: 'balance', cents: 95_000n },
  ];
  const form = buildForm({ accounts, adjustments: [], mapping: new Map([['4000', 'p1.1a'], ['4900', 'p1.8'], ['1000', 'L.1']]), bookIncome: 95_000n, taxableIncome: 95_000n });
  assert.ok(form.ready);
  assert.equal(form.warnings.length, 1);
  assert.match(form.warnings[0]!, /^Line 8 is negative \(−\$50\)/);
});

// ------------------------------------------------------------------------------------------------ invariants

function mulberry32(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

test('1,000 random books, randomly mapped: line 28 equals the engine’s taxable income and Schedule L balances', () => {
  const kinds: AccountKind[] = ['revenue', 'expense', 'balance'];
  for (let seed = 1; seed <= 1_000; seed += 1) {
    const random = mulberry32(seed);
    const int = (n: number) => Math.floor(random() * n);
    const cents = () => BigInt(int(2_000_000_000)) * (random() < 0.15 ? -1n : 1n);
    const accounts: { id: string; kind: AccountKind }[] = [];
    const rows: { account: string; cents: bigint }[] = [];
    const count = 3 + int(40);
    for (let i = 0; i < count; i += 1) {
      const kind = kinds[int(3)]!;
      const id = `A${i}`;
      accounts.push({ id, kind });
      for (let r = 1 + int(3); r > 0; r -= 1) rows.push({ account: id, cents: cents() });
    }
    // A balancing account, so debits equal credits as in a real trial balance.
    let debitMinusCredit = 0n;
    for (const row of rows) debitMinusCredit += accounts.find((a) => a.id === row.account)!.kind === 'revenue' ? -row.cents : row.cents;
    accounts.push({ id: 'PLUG', kind: 'balance' });
    rows.push({ account: 'PLUG', cents: -debitMinusCredit });
    const adjustments = ['book-dep', 'tax-dep', 'non-deduct', 'other'].filter(() => random() < 0.7).map((id) => ({ id, cents: cents() }));
    const figures = createBook({ accounts, rows, adjustments, rateBps: 2100 }).current().figures;

    const mapping = new Map(accounts.map((a) => {
      const options = linesFor(a.kind);
      return [a.id, options[int(options.length)]!.id];
    }));
    const formAccounts = accounts.map((a) => ({ ...a, name: a.id, cents: rows.filter((r) => r.account === a.id).reduce((t, r) => t + r.cents, 0n) }));
    const form = buildForm({ accounts: formAccounts, adjustments: adjustments.map((a) => ({ ...a, label: a.id })), mapping, bookIncome: figures.bookIncome, taxableIncome: figures.taxableIncome });
    assert.ok(form.ready, `seed ${seed}: ${JSON.stringify(form.checks)}`);
    assert.equal(value(form, 'p1.28'), figures.taxableIncome, `seed ${seed}`);
    assert.equal(value(form, 'L.15'), value(form, 'L.28'), `seed ${seed}`);
    // Every account and adjustment appears exactly once in the trace.
    const traced = form.lines.flatMap((l) => l.sources);
    assert.equal(traced.filter((s) => s.kind === 'account').length, accounts.length);
    assert.equal(traced.filter((s) => s.kind === 'adjustment').length, adjustments.filter((a) => a.cents !== 0n).length);
  }
});
