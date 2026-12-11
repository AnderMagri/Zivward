import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { sha256Hex } from '../src/sha256.ts';

const node = (text: string) => createHash('sha256').update(text, 'utf8').digest('hex');

test('the browser SHA-256 matches node:crypto on known and random text', () => {
  assert.equal(sha256Hex(''), 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
  assert.equal(sha256Hex('abc'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  // Every length around the 64-byte block and 56-byte padding boundaries, and non-ASCII text.
  for (let n = 0; n < 200; n += 1) assert.equal(sha256Hex('x'.repeat(n)), node('x'.repeat(n)), `length ${n}`);
  for (const text of ['Café — 12¢', '税务 2025', '😀'.repeat(40), JSON.stringify({ a: [1, '2'], b: null })]) assert.equal(sha256Hex(text), node(text));
  let seed = 7;
  const random = () => (seed = (seed * 1_103_515_245 + 12_345) % 2 ** 31);
  for (let i = 0; i < 300; i += 1) {
    const text = Array.from({ length: random() % 300 }, () => String.fromCodePoint(32 + (random() % 2000))).join('');
    assert.equal(sha256Hex(text), node(text));
  }
  assert.equal(sha256Hex('a'.repeat(1_000_000)), node('a'.repeat(1_000_000)));
});
