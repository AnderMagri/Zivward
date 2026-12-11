import assert from 'node:assert/strict';
import { test } from 'node:test';
import { canAudit, canEdit, checkState, formatPeriod, rateLabel, readAmount, usd } from '../src/format.ts';
import { matchRoute } from '../src/routes.ts';

test('amounts typed by a person are read exactly, including the minus sign the app displays', () => {
  for (const [text, cents] of [['-1,900,000', -190_000_000n], ['−$1,900,000', -190_000_000n], ['1900000.5', 190_000_050n], ['$0', 0n]] as const) {
    const read = readAmount(text);
    assert.equal(read.ok && read.cents, cents, text);
  }
  for (const text of ['', '  ', '1.999', 'abc', '1e6', '10,000,000,000,000.01']) {
    const read = readAmount(text);
    assert.equal(read.ok, false, text);
    assert.ok(!read.ok && read.message.length > 0);
  }
  assert.equal(usd('-190000000'), '−$1,900,000');
  const back = readAmount(usd('-190000050'));
  assert.equal(back.ok && back.cents, -190_000_050n, 'what the app shows can be typed back');
});

test('rates and period ends display without floating-point or time-zone drift', () => {
  assert.deepEqual([2100, 2150, 2125, 0, 10_000, 5].map(rateLabel), ['21%', '21.5%', '21.25%', '0%', '100%', '0.05%']);
  assert.equal(formatPeriod('2025-12-31'), 'Dec 31, 2025');
  assert.equal(formatPeriod('2026-01-01'), 'Jan 1, 2026');
});

test('roles map to what the API allows', () => {
  assert.deepEqual(['admin', 'preparer', 'reviewer', 'viewer'].map((r) => canEdit(r as never)), [true, true, false, false]);
  assert.deepEqual(['admin', 'preparer', 'reviewer', 'viewer'].map((r) => canAudit(r as never)), [true, false, true, false]);
});

test('figures are described as final only when the recheck matched for the revision on screen', () => {
  const check = (status: 'matched' | 'mismatch' | 'invalid-source', revision: number, fields: string[] = []) =>
    ({ revision, status, fields, engineVersion: '0.1.0', checkedAt: '' });
  assert.equal(checkState({ revision: 2, verified: true, check: check('matched', 2) }).tone, 'matched');
  assert.equal(checkState({ revision: 3, verified: false, check: check('matched', 2) }).tone, 'pending');
  assert.equal(checkState({ revision: 3, verified: false, check: null }).tone, 'pending');
  const failed = checkState({ revision: 3, verified: false, check: check('mismatch', 3, ['illustrativeTax']) });
  assert.equal(failed.tone, 'failed');
  assert.match(failed.detail, /illustrative tax/);
  assert.equal(checkState({ revision: 0, verified: false, check: check('invalid-source', 0) }).label, 'Recheck could not run');
});

test('routes', () => {
  assert.deepEqual(matchRoute('/'), { screen: 'list' });
  assert.deepEqual(matchRoute('/snapshots/abc'), { screen: 'review', snapshotId: 'abc' });
  assert.deepEqual(matchRoute('/snapshots/abc/form'), { screen: 'form', snapshotId: 'abc' });
  assert.deepEqual(matchRoute('/snapshots/abc/other'), { screen: 'missing' });
  assert.deepEqual(matchRoute('/snapshots/abc/'), { screen: 'review', snapshotId: 'abc' });
  assert.deepEqual(matchRoute('/elsewhere'), { screen: 'missing' });
  assert.deepEqual(matchRoute('/snapshots/%E0%A4%A'), { screen: 'missing' }, 'a malformed address does not crash the app');
});
