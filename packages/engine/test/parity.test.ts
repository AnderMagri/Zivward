/* Port parity: the TypeScript engine must agree with the prototype engine (ledgerfast/engine.js) on the same
   books and the same edits, figure for figure and character for character. Remove when the prototype retires. */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { createBook, EngineError, FIGURE_NAMES, formatUSD, parseUSD } from '../src/index.ts';
import * as atlas from './fixtures/atlas.ts';

interface ProtoBook {
  summary(): Record<string, number>;
  setAdjustment(id: string, cents: number): Record<string, number>;
  verify(): boolean;
}
interface ProtoEngine {
  createBook(input: unknown): ProtoBook;
  normalizeCents(text: string): number;
  formatUSD(cents: number): string;
}
interface ProtoData {
  accounts: { id: string; kind: string; side: string; cents: number }[];
  rows: { account: string; distributor: string; cents: number }[];
  adjustments: { id: string; label: string; cents: number }[];
  rateBps: number;
}
const require = createRequire(import.meta.url);
const proto = require('../../../ledgerfast/engine.js') as ProtoEngine;
const data = require('../../../ledgerfast/data.js') as ProtoData;

test('the TypeScript Atlas fixture is identical to the prototype sample data', () => {
  assert.deepEqual(
    atlas.accounts.map(({ id, kind, side, cents }) => ({ id, kind, side, cents })),
    data.accounts.map(({ id, kind, side, cents }) => ({ id, kind, side, cents: BigInt(cents) })),
  );
  assert.deepEqual(
    atlas.rows,
    data.rows.map(({ account, distributor, cents }) => ({ account, region: distributor, cents: BigInt(cents) })),
  );
  assert.deepEqual(
    atlas.adjustments,
    data.adjustments.map(({ id, label, cents }) => ({ id, label, cents: BigInt(cents) })),
  );
  assert.equal(atlas.atlasInput().rateBps, data.rateBps);
});

test('2,000 edits across all three adjustments: same figures and same display text as the prototype', () => {
  const ts = createBook(atlas.atlasInput());
  const js = proto.createBook(data);
  const compare = (figures: Record<string, bigint>, legacy: Record<string, number>) => {
    for (const name of FIGURE_NAMES) {
      assert.equal(figures[name], BigInt(legacy[name]!), name);
      assert.equal(formatUSD(figures[name]!), proto.formatUSD(legacy[name]!), name);
    }
  };
  compare(ts.current().figures, js.summary());
  const ids = atlas.adjustments.map((a) => a.id);
  for (let index = 0; index < 2_000; index += 1) {
    const id = ids[index % ids.length]!;
    const cents = ((index * 7919 + 13) % 400_000_001) - 200_000_000;
    compare(ts.setAdjustment(id, BigInt(cents)).figures, js.setAdjustment(id, cents));
    if (index % 100 === 0) {
      assert.equal(ts.verify().status, 'matched');
      assert.equal(js.verify(), true);
    }
  }
});

test('typed amounts parse identically, and both reject the same malformed text', () => {
  for (const text of ['0', '-0.01', '2.1', '+$1,001.09', '-$1,001.09', '.50', '  2200  ', '1,700,000.50', '$100,000,000']) {
    assert.equal(parseUSD(text), BigInt(proto.normalizeCents(text)), text);
  }
  for (const text of ['1.001', '3e8', '$', '1,00', '1.', '10 USD', '']) {
    assert.throws(() => parseUSD(text), EngineError);
    assert.throws(() => proto.normalizeCents(text));
  }
});
