'use strict';
// Core-engine benchmark in Node. It times three different things; do not quote one as another.
//  1. fastPathEdit: one adjustment edit. O(1): it never reads the source rows, so its cost does not grow with rowCount.
//  2. independentRecheck: the separately written recalculation over every source row. Grows linearly with rowCount.
//  3. construct: building the model from the rows (setup).
// No paint, browser, file I/O, server, database, network or tax-law execution. Not a comparison with any other product.
const { performance } = require('node:perf_hooks');
const { createBook } = require('./engine.js');

const rowCount = Number(process.argv[2] ?? 250_000);
const iterations = Number(process.argv[3] ?? 2_000);
if (!Number.isInteger(rowCount) || rowCount < 100 || rowCount > 2_000_000 ||
    !Number.isInteger(iterations) || iterations < 100 || iterations > 50_000) {
  throw new RangeError('Usage: node benchmark.cjs [100–2000000 rows] [100–50000 edits]');
}

const distributors = Array.from({ length: 10 }, (_, index) => ({ id: 'DC-' + (index + 1) }));
const accounts = [
  { id: 'sales', kind: 'revenue' }, { id: 'cogs', kind: 'expense' },
  { id: 'depr', kind: 'expense' }, { id: 'inventory', kind: 'balance' }
];
const rows = Array.from({ length: rowCount }, (_, index) => ({
  distributor: distributors[index % 10].id,
  account: accounts[index % 4].id,
  cents: (index % 4 === 0 ? 180_000 : 2_000) + (index * 7919) % 100_000
}));
const adjustments = distributors.map(({ id }) => ({ id, distributor: id, cents: -10_000 }));
const constructStart = performance.now();
const book = createBook({ distributors, accounts, rows, adjustments, rateBps: 2100 });
const constructMs = performance.now() - constructStart;

function stats(durations) {
  durations.sort((a, b) => a - b);
  const at = p => +durations[Math.ceil(durations.length * p) - 1].toFixed(5);
  return { p50: at(0.5), p95: at(0.95), samples: durations.length };
}
let parityChecks = 0;
let parityFailures = 0;
function checkParity() { parityChecks += 1; if (!book.verify()) parityFailures += 1; }

for (let index = 0; index < 1_000; index += 1) book.setAdjustment('DC-1', index); // warm-up
checkParity();
const editTimes = [];
for (let i = 0; i < iterations; i += 1) {
  const id = 'DC-' + (i % 10 + 1);
  const start = performance.now();
  book.setAdjustment(id, -20_000 + i);
  editTimes.push(performance.now() - start);
}
checkParity();
const recheckTimes = [];
for (let i = 0; i < 100; i += 1) {
  book.setAdjustment('DC-1', -50_000 + i);
  const start = performance.now();
  const ok = book.verify();
  recheckTimes.push(performance.now() - start);
  parityChecks += 1;
  if (!ok) parityFailures += 1;
}
console.log(JSON.stringify({
  node: process.version, platform: process.platform, rowCount, distributors: distributors.length,
  constructMs: +constructMs.toFixed(3),
  fastPathEditMs: { ...stats(editTimes), note: 'Warm engine, one edit. Independent of rowCount: the edit never reads the rows.' },
  independentRecheckMs: { ...stats(recheckTimes), note: 'Full pass over every source row by the separately written recalculation.' },
  exactParity: parityFailures === 0, parityChecks,
  scope: 'Core JavaScript only. No paint, browser, file I/O, server, database, network or tax-law execution. Not a comparison with ONESOURCE.'
}, null, 2));
if (parityFailures) process.exitCode = 1;
