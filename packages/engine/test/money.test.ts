/* Parser and formatter, ported from ledgerfast/test.cjs and paths-test.cjs. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { EngineError, formatUSD, MAX_INPUT_CENTS, parseUSD, taxAtRate } from '../src/index.ts';

test('parser accepts precise USD notation and rejects anything that would round silently', () => {
  for (const [text, cents] of [
    ['0', 0n], ['-0', 0n], ['-0.01', -1n], ['2.1', 210n], ['+$1,001.09', 100_109n], ['-$1,001.09', -100_109n],
    ['.50', 50n], ['\u2212$1,900,000', -190_000_000n], ['  2200  ', 220_000n], ['1,700,000.50', 170_000_050n], ['10,000,000,000,000', MAX_INPUT_CENTS],
  ] as const) {
    assert.equal(parseUSD(text), cents, text);
  }
  for (const text of ['1.001', '3e8', '$', '1,00', '1.', '10 USD', '', '1 000', '$-5']) {
    assert.throws(() => parseUSD(text), (e: unknown) => e instanceof EngineError && e.code === 'invalid-amount-text', text);
  }
  assert.throws(() => parseUSD('10,000,000,000,000.01'), (e: unknown) => e instanceof EngineError && e.code === 'amount-out-of-range');
  assert.throws(() => parseUSD(2 as unknown as string), (e: unknown) => e instanceof EngineError && e.code === 'invalid-amount-text');
});

test('money shows whole dollars or exactly two decimals, with one true minus sign', () => {
  for (const [cents, text] of [
    [0n, '$0'], [5n, '$0.05'], [150n, '$1.50'], [236_249_990n, '$2,362,499.90'], [-170_000_000n, '−$1,700,000'],
    [100_000n, '$1,000'], [-8_705_000_000n, '−$87,050,000'], [MAX_INPUT_CENTS, '$10,000,000,000,000'],
  ] as const) {
    assert.equal(formatUSD(cents), text);
  }
  for (const bad of [1.5, 150, '150']) assert.throws(() => formatUSD(bad as unknown as bigint), EngineError);
});

test('tax rounds half up to the cent after a $0 floor', () => {
  assert.equal(taxAtRate(50n, 2100), 11n);
  assert.equal(taxAtRate(-100n, 2100), 0n);
  assert.equal(taxAtRate(1_124_999_950n, 2100), 236_249_990n); // 2,362,499.895 → 2,362,499.90
  assert.equal(taxAtRate(1_124_999_949n, 2100), 236_249_989n); // 2,362,499.8893 → 2,362,499.89
  assert.throws(() => taxAtRate(100n, 21.5), EngineError);
});

test('every formatted amount parses back to the same cents', () => {
  for (const cents of [0n, 1n, -1n, 99n, -100n, 190_000_000n, -190_000_050n, MAX_INPUT_CENTS, -MAX_INPUT_CENTS]) {
    assert.equal(parseUSD(formatUSD(cents)), cents, formatUSD(cents));
  }
});
