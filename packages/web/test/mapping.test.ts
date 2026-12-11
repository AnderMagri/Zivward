/* The mapping screen's logic: unsaved choices, suggestions, and the line lists offered per kind of account. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FORM_LINES } from '@zivward/engine';
import type { FormLineInfo, MappedAccount } from '../src/api.ts';
import { lineName, optionGroups, pendingChanges, shownLine, withSuggestions } from '../src/mapping.ts';

const account = (id: string, kind: MappedAccount['kind'], line: string | null, suggestion: string | null): MappedAccount => ({
  id, name: id, kind, typeText: '', rows: 1, cents: '0', display: '$0', line, suggestion, setBy: null, agentName: null, setAt: null,
});
const LINES: FormLineInfo[] = FORM_LINES.filter((l) => l.accepts !== null).map(({ id, schedule, line, label, part, accepts, less }) => ({ id, schedule, line, label, part, accepts, less }));

test('unsaved choices: only real differences are sent, and clearing a line is a change', () => {
  const accounts = [account('4000', 'revenue', 'p1.1a', 'p1.1a'), account('6100', 'expense', null, 'p1.16'), account('1000', 'balance', 'L.1', 'L.1')];
  const draft = new Map<string, string | null>([['4000', 'p1.1a'], ['6100', 'p1.16'], ['1000', null]]);
  assert.deepEqual(pendingChanges(accounts, draft), [{ account: '6100', line: 'p1.16' }, { account: '1000', line: null }]);
  assert.equal(shownLine(accounts[2]!, draft), null);
  assert.equal(shownLine(accounts[0]!, new Map()), 'p1.1a');
});

test('suggestions fill only accounts without a line, never a line already chosen or saved', () => {
  const accounts = [account('4000', 'revenue', 'p1.4', 'p1.1a'), account('6100', 'expense', null, 'p1.16'), account('6200', 'expense', null, 'p1.26'), account('9000', 'expense', null, null)];
  const filled = withSuggestions(accounts, new Map([['6200', 'p1.24']]));
  assert.deepEqual([...filled], [['6200', 'p1.24'], ['6100', 'p1.16']]);
  assert.deepEqual(pendingChanges(accounts, filled), [{ account: '6100', line: 'p1.16' }, { account: '6200', line: 'p1.24' }]);
});

test('each kind of account is offered only the lines that take it, grouped in form order', () => {
  assert.deepEqual(optionGroups(LINES, 'revenue').map((g) => [g.label, g.options.length]), [['Page 1 · Income', 9]]);
  assert.deepEqual(optionGroups(LINES, 'expense').map((g) => [g.label, g.options.length]), [['Page 1 · Income', 1], ['Page 1 · Deductions', 15]]);
  assert.deepEqual(optionGroups(LINES, 'balance').map((g) => [g.label, g.options.length]),
    [['Schedule L · Assets', 18], ['Schedule L · Liabilities and equity', 12], ['Schedule M-2 · Retained earnings', 6]]);
  assert.deepEqual([lineName({ schedule: 'Page 1', line: '16' }), lineName({ schedule: 'Schedule L', line: '10b' }), lineName({ schedule: 'Schedule M-2', line: '5a' })],
    ['Line 16', 'Sch. L line 10b', 'Sch. M-2 line 5a']);
});
