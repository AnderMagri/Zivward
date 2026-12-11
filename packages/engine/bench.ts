/* Engine benchmark: node bench.ts [rows] [edits]
   Reports the edit (constant time), the independent recheck (linear in rows) and setup separately.
   Core engine only: no browser, server, database or network. Not a comparison with any other product. */
import { performance } from 'node:perf_hooks';
import { createBook, type LedgerRow } from './src/index.ts';

const rowCount = Number(process.argv[2] ?? 250_000);
const edits = Number(process.argv[3] ?? 2_000);
if (!Number.isInteger(rowCount) || rowCount < 100 || rowCount > 2_000_000 || !Number.isInteger(edits) || edits < 100) {
  throw new RangeError('Usage: node bench.ts [100–2000000 rows] [100+ edits]');
}

const accounts = [
  { id: 'sales', kind: 'revenue' }, { id: 'cogs', kind: 'expense' },
  { id: 'depr', kind: 'expense' }, { id: 'inventory', kind: 'balance' },
] as const;
const rows: LedgerRow[] = Array.from({ length: rowCount }, (_, i) => ({
  account: accounts[i % 4]!.id,
  cents: BigInt((i % 4 === 0 ? 180_000 : 2_000) + ((i * 7919) % 100_000)),
}));
const adjustments = Array.from({ length: 10 }, (_, i) => ({ id: `adj-${i + 1}`, cents: -10_000n }));

const stats = (samples: number[]) => {
  samples.sort((a, b) => a - b);
  const at = (p: number) => +samples[Math.ceil(samples.length * p) - 1]!.toFixed(5);
  return { p50: at(0.5), p95: at(0.95), samples: samples.length };
};

const t0 = performance.now();
const book = createBook({ accounts, rows, adjustments, rateBps: 2100 });
const constructMs = performance.now() - t0;

for (let i = 0; i < 1_000; i += 1) book.setAdjustment('adj-1', BigInt(i)); // warm-up
const editTimes: number[] = [];
for (let i = 0; i < edits; i += 1) {
  const start = performance.now();
  book.setAdjustment(`adj-${(i % 10) + 1}`, BigInt(-20_000 + i));
  editTimes.push(performance.now() - start);
}
const recheckTimes: number[] = [];
let mismatches = 0;
for (let i = 0; i < 50; i += 1) {
  book.setAdjustment('adj-1', BigInt(-50_000 + i));
  const start = performance.now();
  if (book.verify().status !== 'matched') mismatches += 1;
  recheckTimes.push(performance.now() - start);
}

console.log(JSON.stringify({
  node: process.version, rowCount,
  constructMs: +constructMs.toFixed(3),
  editMs: { ...stats(editTimes), note: 'One edit. Independent of rowCount.' },
  recheckMs: { ...stats(recheckTimes), note: 'Independent recheck over every source row.' },
  allRechecksMatched: mismatches === 0,
  scope: 'Core engine only. No browser, server, database or network.',
}, null, 2));
if (mismatches) process.exitCode = 1;
