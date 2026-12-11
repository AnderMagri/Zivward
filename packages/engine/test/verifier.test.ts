/* Verifier power, ported from ledgerfast/verifier-test.cjs.
   1. Inject known defects into a copy of the fast path; the independent recheck must report a mismatch for each.
   2. The recheck must stay independent: no runtime imports, no Node or browser APIs in the engine.
   3. A recheck vouches only for the revision it checked. */
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as engine from '../src/index.ts';
import { recheck } from '../src/index.ts';
import { atlasInput } from './fixtures/atlas.ts';

const SRC = fileURLToPath(new URL('../src/', import.meta.url));
const FILES = readdirSync(SRC).filter((name) => name.endsWith('.ts'));
const read = (name: string) => readFileSync(join(SRC, name), 'utf8');
const scratch: string[] = [];
after(() => {
  for (const dir of scratch) rmSync(dir, { recursive: true, force: true });
});

// A normal edit, a second edit of the same input, a half-cent rounding case and a loss.
const EDITS = [-190_000_000n, -170_000_050n, -10_000_000_000n, -190_000_000n];
function caught(api: typeof engine): boolean {
  const book = api.createBook(atlasInput());
  if (book.verify().status !== 'matched') return true;
  for (const cents of EDITS) {
    book.setAdjustment('tax-dep', cents);
    if (book.verify().status !== 'matched') return true;
  }
  return false;
}

const MUTATIONS: readonly (readonly [name: string, from: string, to: string])[] = [
  ['fast path forgets to remove the old value', 'figures.netAdjustments - previous + cents', 'figures.netAdjustments + cents'],
  ['fast path does not store the new input', 'live.set(id, cents);', ''],
  ['tax truncates instead of rounding half up', '+ 5_000n) / 10_000n', ') / 10_000n'],
  ['adjustment sign flipped', 'bookIncome + netAdjustments', 'bookIncome - netAdjustments'],
  ['zero floor removed', 'taxableIncome > 0n ? taxableIncome : 0n', 'taxableIncome'],
  ['balance-sheet rows counted as expenses', "else if (kind === 'expense')", "else if (kind !== 'revenue')"],
];

async function loadMutant(from: string, to: string): Promise<typeof engine> {
  const owners = FILES.filter((name) => read(name).includes(from));
  const hits = owners.reduce((count, name) => count + read(name).split(from).length - 1, 0);
  assert.equal(hits, 1, `mutation target must appear exactly once in src/; update this test if the engine changed: ${from}`);
  const dir = mkdtempSync(join(tmpdir(), 'engine-mutant-'));
  scratch.push(dir);
  cpSync(SRC, dir, { recursive: true });
  writeFileSync(join(dir, 'package.json'), '{"type":"module"}');
  const target = join(dir, owners[0]!);
  writeFileSync(target, readFileSync(target, 'utf8').replace(from, to));
  return (await import(pathToFileURL(join(dir, 'index.ts')).href)) as typeof engine;
}

test('the unmodified engine passes the recheck through every edit', () => {
  assert.equal(caught(engine), false);
});

for (const [name, from, to] of MUTATIONS) {
  test(`recheck catches injected defect: ${name}`, async () => {
    assert.equal(caught(await loadMutant(from, to)), true);
  });
}

test('the recheck imports no runtime code, and the engine uses no Node or browser APIs', () => {
  const runtimeImport = /^\s*(import|export)\s+(?!type\b)[^;]*\bfrom\s+['"]/m;
  assert.doesNotMatch(read('recheck.ts'), runtimeImport);
  assert.doesNotMatch(read('recheck.ts'), /taxAtRate|figuresFor/);
  for (const name of FILES) {
    assert.doesNotMatch(read(name), /from\s+['"]node:|\b(require|process|window|document|localStorage|fetch)\s*[.(]/, name);
  }
});

test('the recheck reports a source row whose account kind it cannot resolve', () => {
  const kinds = new Map([['4000', 'revenue']]);
  assert.equal(recheck([{ account: '9999', cents: 1n }], kinds, [], 2100), null);
});

test('a recheck vouches only for the revision it checked', () => {
  const book = engine.createBook(atlasInput());
  const first = book.setAdjustment('tax-dep', -190_000_000n);
  const firstCheck = book.verify();
  assert.equal(engine.isVerified(first, firstCheck), true);
  const second = book.setAdjustment('tax-dep', -200_000_000n);
  assert.equal(engine.isVerified(second, firstCheck), false, 'an older recheck must not mark a newer result verified');
  assert.equal(engine.isVerified(second, book.verify()), true);
  assert.equal(engine.isVerified(second, { revision: second.revision, status: 'mismatch', fields: ['illustrativeTax'] }), false);
});
