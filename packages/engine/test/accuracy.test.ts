/*
 * Randomised accuracy checks. Thousands of generated trial balances, written out as CSV text the way accounting
 * software and people write amounts ($, commas, parentheses, blank sides), are read back and computed by the app's
 * code. Each result is compared with an oracle that works from the generated integer cents directly and rounds with
 * its own quotient-and-remainder rule. A second comparison runs the prototype's separately written import path
 * (importer.js and intake.js's sign rule) and engine (ledgerfast/) on the books it can read. Seeds are fixed, so a failure reproduces exactly.
 */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { createBook, MAX_INPUT_CENTS, parseCsv, readTrialBalance, toBook, type AccountKind, type Cents, type Figures } from '../src/index.ts';

/** Small deterministic generator (mulberry32). */
function generator(seed: number) {
  let s = seed >>> 0;
  const next = () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const int = (n: number) => Math.floor(next() * n);
  const pick = <T,>(items: readonly T[]): T => items[int(items.length)]!;
  /** Cents across every scale that matters: zero, pennies, everyday amounts, large, and the per-line limit. */
  const cents = (): Cents => {
    const scale = int(10);
    if (scale === 0) return 0n;
    if (scale <= 2) return BigInt(int(1000));
    if (scale <= 6) return BigInt(int(1e9));
    if (scale <= 8) return BigInt(int(1e9)) * 100_000n + BigInt(int(100_000));
    return MAX_INPUT_CENTS - BigInt(int(1000));
  };
  return { next, int, pick, cents };
}

/** Dollars text for nonnegative cents, in one of the ways accounting exports write it. */
function dollars(c: Cents, style: number): string {
  const whole = (c / 100n).toString();
  const minor = (c % 100n).toString().padStart(2, '0');
  const grouped = style & 1 ? whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',') : whole;
  const fraction = style & 2 ? (minor === '00' ? '' : minor.endsWith('0') ? `.${minor[0]}` : `.${minor}`) : `.${minor}`;
  const text = `${style & 4 ? '$' : ''}${grouped === '0' && fraction !== '' && style & 8 ? '' : grouped}${fraction}`;
  return text === '' || text === '$' ? `${text}0` : text;
}
const csvField = (text: string) => (/[,"\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text);

interface Line { account: string; name: string; kind: AccountKind; debit: Cents; credit: Cents }

function generate(seed: number, options: { contra: boolean; repeats: boolean; maxCents?: Cents }) {
  const g = generator(seed);
  const lines: Line[] = [];
  const count = 1 + g.int(25);
  const used = new Set<string>();
  for (let i = 0; i < count; i += 1) {
    let id: string;
    do id = String(g.int(10_000)).padStart(g.next() < 0.3 ? 5 : 4, '0');
    while (used.has(id) || id === '99999');
    used.add(id);
    const kind = g.pick<AccountKind>(['revenue', 'expense', 'balance']);
    const normal = kind === 'revenue' ? 'credit' : 'debit';
    for (let n = options.repeats ? 1 + g.int(3) : 1; n > 0; n -= 1) {
      let amount = g.cents();
      if (options.maxCents !== undefined) amount %= options.maxCents;
      const side = options.contra && g.next() < 0.2 ? (normal === 'credit' ? 'debit' : 'credit') : g.next() < 0.5 && kind === 'balance' ? 'credit' : normal;
      lines.push({ account: id, name: `Account ${id}, "${kind}"`, kind, debit: side === 'debit' ? amount : 0n, credit: side === 'credit' ? amount : 0n });
    }
  }
  // Balance the books on one balance-sheet account, in lines no larger than the per-line limit.
  let difference = lines.reduce((sum, l) => sum + l.debit - l.credit, 0n);
  while (difference !== 0n) {
    const step = difference > 0n ? (difference > MAX_INPUT_CENTS ? MAX_INPUT_CENTS : difference) : difference < -MAX_INPUT_CENTS ? -MAX_INPUT_CENTS : difference;
    lines.push({ account: '99999', name: 'Balancing equity', kind: 'balance', debit: step < 0n ? -step : 0n, credit: step > 0n ? step : 0n });
    difference -= step;
  }
  for (let i = lines.length - 1; i > 0; i -= 1) {
    const j = g.int(i + 1);
    [lines[i], lines[j]] = [lines[j]!, lines[i]!];
  }
  const bridge = { 'book-dep': g.cents() % 10n ** 13n, 'tax-dep': g.cents() % 10n ** 13n, 'non-deduct': g.cents() % 10n ** 13n };
  const rateBps = g.next() < 0.5 ? 2100 : g.int(10_001);
  return { g, lines, bridge, rateBps };
}

function render(g: ReturnType<typeof generator>, lines: readonly Line[], signed: boolean, bare = true): string {
  const header = signed ? 'Account,Account Name,Balance,Type' : 'Account,Account Name,Debit,Credit,Type';
  const body = lines.map((l) => {
    const style = g.int(16) & (bare ? 15 : 7); // style 8: ".05" without the leading zero
    const blank = () => (g.next() < 0.5 ? '' : dollars(0n, style));
    let amounts: string[];
    if (signed) {
      const net = l.debit - l.credit;
      const text = dollars(net < 0n ? -net : net, style);
      amounts = [net < 0n ? g.pick([`-${text}`, `(${text})`, `−${text}`]) : text];
    } else {
      amounts = [l.debit === 0n && l.credit !== 0n ? blank() : dollars(l.debit, style), l.debit === 0n && l.credit !== 0n ? dollars(l.credit, style) : blank()];
    }
    return [l.account, l.name, ...amounts, l.kind].map(csvField).join(',');
  });
  return [header, ...body].join(g.next() < 0.5 ? '\n' : '\r\n');
}

/** The oracle: sums straight from the generated cents, half-up rounding by quotient and remainder. */
function expected(lines: readonly Line[], bridge: Record<string, Cents>, rateBps: number): Figures {
  let revenue = 0n;
  let expenses = 0n;
  for (const l of lines) {
    if (l.kind === 'revenue') revenue += l.credit - l.debit;
    if (l.kind === 'expense') expenses += l.debit - l.credit;
  }
  const netAdjustments = bridge['book-dep']! - bridge['tax-dep']! + bridge['non-deduct']!;
  const taxableIncome = revenue - expenses + netAdjustments;
  let illustrativeTax = 0n;
  if (taxableIncome > 0n) {
    const product = taxableIncome * BigInt(rateBps);
    const quotient = product / 10_000n;
    illustrativeTax = (product % 10_000n) * 2n >= 10_000n ? quotient + 1n : quotient;
  }
  return { revenue, expenses, bookIncome: revenue - expenses, netAdjustments, taxableIncome, illustrativeTax };
}

test('3,000 generated trial balances, written as CSV in mixed styles, give the oracle figures to the cent', () => {
  for (let seed = 1; seed <= 3000; seed += 1) {
    const { g, lines, bridge, rateBps } = generate(seed, { contra: true, repeats: true });
    const signed = seed % 3 === 0;
    const csv = render(g, lines, signed);
    const read = readTrialBalance(parseCsv(csv));
    if (!read.ok) assert.fail(`seed ${seed}: ${read.problems.map((p) => p.message).join(' | ')}\n${csv}`);
    const tb = read.trialBalance;
    assert.equal(tb.layout, signed ? 'signed' : 'debit-credit');
    const debits = lines.reduce((sum, l) => sum + l.debit, 0n);
    assert.equal(tb.totalDebit, signed ? lines.reduce((sum, l) => sum + (l.debit > l.credit ? l.debit - l.credit : 0n), 0n) : debits, `seed ${seed} debits`);
    assert.equal(tb.totalDebit, tb.totalCredit);
    const book = createBook({ ...toBook(tb, new Map(), bridge), rateBps });
    assert.deepEqual(book.current().figures, expected(lines, bridge, rateBps), `seed ${seed}\n${csv}`);
    assert.equal(book.verify().status, 'matched', `seed ${seed}`);
  }
});

test('every amount up to the $10 trillion limit survives an Excel number cell exactly', () => {
  const g = generator(7);
  const values: Cents[] = [0n, 1n, 7n, 10n, 99n, 101n, 123_456n, MAX_INPUT_CENTS, MAX_INPUT_CENTS - 1n, 999_999_999_999_999n, 2n ** 50n];
  for (let i = 0; i < 20_000; i += 1) values.push(g.cents(), BigInt(g.int(1e9)) * 1_000_000n + BigInt(g.int(1e6)) % (MAX_INPUT_CENTS + 1n));
  for (const value of values) {
    const c = value % (MAX_INPUT_CENTS + 1n);
    // What Excel stores for a typed amount: the nearest double to dollars-and-cents.
    const stored = Number(c) / 100;
    const read = readTrialBalance([['account', 'debit', 'credit'], ['1', { text: '', number: stored }, null], ['2', null, { text: '', number: stored }]]);
    if (!read.ok) assert.fail(`${c} cents: ${read.problems[0]!.message}`);
    assert.equal(read.trialBalance.totalDebit, c, `${c} cents stored as ${stored}`);
  }
});

interface ProtoBook { summary(): Record<string, number> }
interface ProtoRead { accounts: { id: string; kind: string; side: string; cents: number }[]; rows: { account: string; distributor: string; cents: number }[] }
const require = createRequire(import.meta.url);
const proto = {
  ...(require('../../../ledgerfast/importer.js') as { parseTrialBalance(text: string): ProtoRead }),
  ...(require('../../../ledgerfast/engine.js') as { createBook(input: unknown): ProtoBook }),
};
/** The prototype's full import path: importer.js, then intake.js's sign rule (lines 194-195) for contra accounts. */
function protoFigures(csv: string, bridge: Record<string, Cents>) {
  const read = proto.parseTrialBalance(csv);
  const byId = new Map(read.accounts.map((a) => [a.id, a]));
  const rows = read.rows.map((row) => {
    const a = byId.get(row.account)!;
    const reverse = (a.kind === 'revenue' && a.side === 'debit') || (a.kind === 'expense' && a.side === 'credit');
    return { ...row, cents: reverse ? -row.cents : row.cents };
  });
  const adjustments = Object.entries(bridge).map(([id, cents]) => ({ id, label: id, cents: Number(id === 'tax-dep' ? -cents : cents) }));
  return proto.createBook({ accounts: read.accounts, rows, adjustments, rateBps: 2100 }).summary();
}

test('the prototype’s separately written import path and engine agree on 1,000 books it can read', () => {
  // The prototype takes one line per account and amounts within JavaScript's safe integers. Contra accounts included.
  for (let seed = 10_001; seed <= 11_000; seed += 1) {
    const { g, lines, bridge } = generate(seed, { contra: true, repeats: false, maxCents: 10n ** 12n });
    const merged = new Map<string, Line>();
    for (const l of lines) {
      const prior = merged.get(l.account);
      merged.set(l.account, prior ? { ...prior, debit: prior.debit + l.debit, credit: prior.credit + l.credit } : l);
    }
    const single = [...merged.values()].map((l) => (l.debit >= l.credit ? { ...l, debit: l.debit - l.credit, credit: 0n } : { ...l, debit: 0n, credit: l.credit - l.debit }));
    const csv = render(g, single, false, false).replace('Account,Account Name,Debit,Credit,Type', 'account,name,debit,credit,kind');
    const read = readTrialBalance(parseCsv(csv));
    if (!read.ok) assert.fail(`seed ${seed}: ${read.problems[0]!.message}`);
    const ours = createBook({ ...toBook(read.trialBalance, new Map(), bridge), rateBps: 2100 }).current().figures;
    assert.deepEqual(Object.fromEntries(Object.entries(ours).map(([k, v]) => [k, Number(v)])), protoFigures(csv, bridge), `seed ${seed}\n${csv}`);
  }
});

test('contra accounts: sales returns and purchase discounts net the same way in both implementations', () => {
  const csv = 'account,name,debit,credit,kind\n1000,Cash,3720.00,,balance\n4000,Sales,,10000.00,revenue\n4010,Sales returns,400.00,,revenue\n5000,COGS,6000.00,,expense\n5010,Purchase discounts,,120.00,expense';
  const zero = { 'book-dep': 0n, 'tax-dep': 0n, 'non-deduct': 0n };
  const read = readTrialBalance(parseCsv(csv));
  assert.ok(read.ok);
  const ours = createBook({ ...toBook(read.trialBalance, new Map(), zero), rateBps: 2100 }).current().figures;
  assert.equal(ours.revenue, 960_000n);
  assert.equal(ours.expenses, 588_000n);
  assert.equal(ours.illustrativeTax, 78_120n);
  assert.equal(protoFigures(csv, zero).illustrativeTax, 78_120);
});
