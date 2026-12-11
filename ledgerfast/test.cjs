'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const vm = require('node:vm');
const fs = require('node:fs');
const { createBook, normalizeCents } = require('./engine.js');

const accounts = [
  { id: 'sales', name: 'Sales', kind: 'revenue' },
  { id: 'pay', name: 'Payroll', kind: 'expense' },
  { id: 'cash', name: 'Cash', kind: 'balance' }
];
const fixture = () => ({
  distributors: [{ id: 'ATL' }, { id: 'DEN' }],
  accounts,
  rows: [
    { distributor: 'ATL', account: 'sales', cents: 50_000_00 },
    { distributor: 'DEN', account: 'sales', cents: 60_000_00 },
    { distributor: 'DEN', account: 'pay', cents: 70_000_00 },
    { distributor: 'DEN', account: 'cash', cents: 500_000_00 }
  ],
  adjustments: [
    { id: 'dep', distributor: 'ATL', cents: -2_500_00 },
    { id: 'other', distributor: 'DEN', cents: 1_000_00 }
  ],
  rateBps: 2100
});

test('baseline excludes balance sheet and uses signed adjustments', () => {
  const book = createBook(fixture());
  assert.deepEqual(book.summary(), {
    revenue: 110_000_00, expenses: 70_000_00, bookIncome: 40_000_00,
    netAdjustments: -1_500_00, taxableIncome: 38_500_00, illustrativeTax: 8_085_00
  });
  assert.equal(book.verify(), true);
});

test('edit, repeat same value, then edit a second input; verify exact full recompute', () => {
  const book = createBook(fixture());
  assert.equal(book.setAdjustment('dep', -1_500_00).illustrativeTax, 8_295_00);
  assert.equal(book.setAdjustment('dep', -1_500_00).illustrativeTax, 8_295_00);
  assert.equal(book.setAdjustment('other', -500_00).netAdjustments, -2_000_00);
  assert.equal(book.summary().taxableIncome, 38_000_00);
  assert.equal(book.summary().illustrativeTax, 7_980_00);
  assert.equal(book.verify(), true);
});

test('tax is rounded half up to the cent with a zero floor', () => {
  const config = fixture();
  config.rows = [];
  config.adjustments = [{ id: 'test', cents: 50 }];
  const book = createBook(config);
  assert.equal(book.summary().illustrativeTax, 11);
  assert.equal(book.setAdjustment('test', -100).illustrativeTax, 0);
  assert.equal(book.summary().taxableIncome, -100);
  assert.equal(book.verify(), true);
});

test('invalid edits do not mutate the result, and snapshots are isolated', () => {
  const input = fixture();
  const book = createBook(input);
  const expected = book.summary();
  const snapshot = book.summary();
  snapshot.revenue = 0;
  input.rows[0].cents = 0;
  input.adjustments[0].cents = 0;
  for (const invalid of [1.9, NaN, Infinity, '100', Number.MAX_SAFE_INTEGER + 1]) {
    assert.throws(() => book.setAdjustment('dep', invalid));
  }
  assert.throws(() => book.setAdjustment('missing', 0));
  assert.throws(() => book.setAdjustment('dep', Number.MAX_SAFE_INTEGER));
  assert.deepEqual(book.summary(), expected);
  assert.equal(book.verify(), true);
});

test('parser accepts precise USD notation and rejects silent rounding', () => {
  for (const [input, cents] of [
    ['0', 0], ['-0.01', -1], ['2.1', 210], ['+$1,001.09', 100109],
    ['-$1,001.09', -100109], ['.50', 50], ['  2200  ', 220000]
  ]) assert.equal(normalizeCents(input), cents);
  for (const input of ['1.001', '3e8', '$', '1,00', '1.', '10 USD', '', 2, '90071992547409.92']) {
    assert.throws(() => normalizeCents(input));
  }
});

test('2,000 deterministic edits match a separately constructed book each time', () => {
  const original = fixture();
  const book = createBook(original);
  for (let index = 0; index < 2_000; index += 1) {
    const adjustment = original.adjustments[index % 2];
    adjustment.cents = (index * 1871) % 2_000_000 - 1_000_000;
    const result = book.setAdjustment(adjustment.id, adjustment.cents);
    assert.deepEqual(result, createBook(original).summary());
    assert.equal(book.verify(), true);
  }
});

test('classic script exports TaxEngine without require or a module server', () => {
  const context = {};
  vm.runInNewContext(fs.readFileSync(require.resolve('./engine.js'), 'utf8'), context);
  assert.equal(context.TaxEngine.normalizeCents('$12.34'), 1234);
});
