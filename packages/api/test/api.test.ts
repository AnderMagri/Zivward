/* HTTP API over a real PostgreSQL (PGlite): auth, roles, tenant isolation, concurrency and idempotency headers,
   money as strings, and the verified flag. Each test talks to the server with fetch, as a client would. */
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import { addUser, createTenant, withTenant } from '@zivward/db';
import * as atlas from '../../engine/test/fixtures/atlas.ts';
import { APP, freshDb, OWNER } from '../../db/test/helpers.ts';
import { createApi, devTokenAuth, type Identity } from '../src/index.ts';

const TOKENS = {
  alphaAdmin: 'dev-alpha-admin-token-0001',
  alphaPreparer: 'dev-alpha-preparer-token-01',
  alphaViewer: 'dev-alpha-viewer-token-0001',
  alphaReviewer: 'dev-alpha-reviewer-token-01',
  alphaAgent: 'dev-alpha-agent-token-00001',
  bravoAdmin: 'dev-bravo-admin-token-0001',
  stale: 'dev-deleted-user-token-0001',
} as const;

process.env.LEDGERFAST_DEV_AUTH = '1';
let base = '';
let close: () => Promise<void>;
before(async () => {
  const { sql } = await freshDb();
  const alpha = await createTenant(sql, { name: 'Alpha', admin: { email: 'admin@alpha.test', displayName: 'Alpha admin' } }, OWNER);
  const bravo = await createTenant(sql, { name: 'Bravo', admin: { email: 'admin@bravo.test', displayName: 'Bravo admin' } }, OWNER);
  const [preparer, viewer, reviewer] = await withTenant(sql, alpha.tenantId, async (tx) => [
    await addUser(tx, { email: 'preparer@alpha.test', displayName: 'Preparer', role: 'preparer' }),
    await addUser(tx, { email: 'viewer@alpha.test', displayName: 'Viewer', role: 'viewer' }),
    await addUser(tx, { email: 'reviewer@alpha.test', displayName: 'Reviewer', role: 'reviewer' }),
  ], APP);
  const user = (tenantId: string, userId: string): Identity => ({ tenantId, userId, actorKind: 'user' });
  const authenticate = devTokenAuth(new Map<string, Identity>([
    [TOKENS.alphaAdmin, user(alpha.tenantId, alpha.adminUserId)],
    [TOKENS.alphaPreparer, user(alpha.tenantId, preparer!)],
    [TOKENS.alphaViewer, user(alpha.tenantId, viewer!)],
    [TOKENS.alphaReviewer, user(alpha.tenantId, reviewer!)],
    [TOKENS.alphaAgent, { tenantId: alpha.tenantId, userId: preparer!, actorKind: 'agent', agentName: 'ledgerfast-mcp' }],
    [TOKENS.bravoAdmin, user(bravo.tenantId, bravo.adminUserId)],
    [TOKENS.stale, user(alpha.tenantId, crypto.randomUUID())],
  ]));
  const server = createApi({ sql, authenticate, dbRole: 'ledgerfast_app' });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  close = () => new Promise((resolve) => server.close(() => resolve()));
});
after(() => close());

async function call(method: string, path: string, token: string | null, body?: unknown, headers: Record<string, string> = {}) {
  const response = await fetch(base + path, {
    method,
    headers: {
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      ...headers,
    },
    ...(body === undefined ? {} : { body: typeof body === 'string' ? body : JSON.stringify(body) }),
  });
  return { status: response.status, etag: response.headers.get('etag'), headers: response.headers, json: (await response.json()) as any };
}

const atlasBody = (companyId: string) => ({
  companyId,
  periodEnd: '2025-12-31',
  basis: 'accrual',
  label: 'Atlas Auto Parts',
  rateBps: 2100,
  accounts: atlas.accounts.map(({ id, name, kind }) => ({ id, name, kind })),
  rows: atlas.signedRows().map(({ account, region, cents }) => ({ account, region, cents: cents.toString() })),
  adjustments: atlas.adjustments.map(({ id, label, cents }) => ({ id, label, cents: cents.toString() })),
});

async function newAtlas(token: string = TOKENS.alphaPreparer) {
  const company = await call('POST', '/v1/companies', token, { name: 'Atlas Auto Parts' });
  assert.equal(company.status, 201);
  const snapshot = await call('POST', '/v1/snapshots', token, atlasBody(company.json.id));
  assert.equal(snapshot.status, 201, JSON.stringify(snapshot.json));
  return snapshot.json.id as string;
}

const edit = (id: string, token: string, revision: number | null, key: string | null, body: unknown = { adjustmentId: 'tax-dep', cents: '-190000000' }) =>
  call('POST', `/v1/snapshots/${id}/edits`, token, body, {
    ...(revision === null ? {} : { 'if-match': `"${revision}"` }),
    ...(key === null ? {} : { 'idempotency-key': key }),
  });

test('health needs no token and reports the engine and rules versions', async () => {
  const { status, json, headers } = await call('GET', '/v1/health', null);
  assert.equal(status, 200);
  assert.deepEqual(json, { ok: true, engineVersion: '0.1.0', rulesVersion: 'demo-flat-rate-1' });
  assert.equal(headers.get('cache-control'), 'no-store');
});

test('requests without a valid token, or for a user who no longer exists, are refused', async () => {
  assert.equal((await call('GET', `/v1/snapshots/${crypto.randomUUID()}`, null)).status, 401);
  assert.equal((await call('GET', `/v1/snapshots/${crypto.randomUUID()}`, 'not-a-real-token-at-all')).status, 401);
  assert.equal((await call('POST', '/v1/companies', TOKENS.stale, { name: 'X' })).status, 401);
});

test('Atlas through the API: figures as exact strings, verified, and the $1.9M edit', async () => {
  const id = await newAtlas();
  const read = await call('GET', `/v1/snapshots/${id}`, TOKENS.alphaViewer);
  assert.equal(read.status, 200);
  assert.equal(read.etag, '"0"');
  assert.equal(read.json.verified, true);
  assert.equal(read.json.companyName, 'Atlas Auto Parts');
  assert.equal(read.json.result.figures.cents.illustrativeTax, '236250000');
  assert.equal(read.json.result.figures.display.illustrativeTax, '$2,362,500');

  const changed = await edit(id, TOKENS.alphaPreparer, 0, 'api-edit-0001');
  assert.equal(changed.status, 201);
  assert.equal(changed.etag, '"1"');
  assert.equal(changed.json.outcome, 'applied');
  assert.equal(changed.json.verified, true);
  assert.equal(changed.json.result.figures.display.taxableIncome, '$11,050,000');
  assert.equal(changed.json.result.figures.display.illustrativeTax, '$2,320,500');

  const retry = await edit(id, TOKENS.alphaPreparer, 0, 'api-edit-0001');
  assert.equal(retry.status, 200);
  assert.equal(retry.json.outcome, 'replayed');
  assert.equal(retry.json.revision, 1);
  assert.equal(retry.json.currentRevision, 1);
  assert.equal(retry.etag, '"1"');

  const stale = await edit(id, TOKENS.alphaAdmin, 0, 'api-edit-0002', { adjustmentId: 'tax-dep', cents: '-100000000' });
  assert.equal(stale.status, 409);
  assert.deepEqual(stale.json.error, { code: 'conflict', message: stale.json.error.message, currentRevision: 1 });

  const events = await call('GET', `/v1/snapshots/${id}/events`, TOKENS.alphaViewer);
  assert.deepEqual(events.json.events.map((e: any) => [e.revision, e.oldCents, e.newCents, e.actorKind]), [[1, '-170000000', '-190000000', 'user']]);

  const replay = await call('GET', `/v1/snapshots/${id}/replay`, TOKENS.alphaReviewer);
  assert.equal(replay.status, 200);
  assert.deepEqual(replay.json.mismatches, []);
  assert.equal(replay.json.sourceHashMatches, true);
});

test('edits must name the revision being edited and carry an idempotency key', async () => {
  const id = await newAtlas();
  assert.equal((await edit(id, TOKENS.alphaPreparer, null, 'api-edit-0003')).status, 428);
  assert.equal((await edit(id, TOKENS.alphaPreparer, 0, null)).status, 400);
  assert.equal((await edit(id, TOKENS.alphaPreparer, 0, 'bad key!')).status, 400);
  assert.equal((await call('POST', `/v1/snapshots/${id}/edits`, TOKENS.alphaPreparer, { adjustmentId: 'tax-dep', cents: '1' },
    { 'if-match': '0', 'idempotency-key': 'api-edit-0004' })).status, 400, 'If-Match must be quoted');
});

test('money must be integer cents in a string; floats, numbers and huge values are refused', async () => {
  const id = await newAtlas();
  for (const [cents, code] of [[-190000000, 'invalid-amount'], ['-1900000.5', 'invalid-amount'], ['1e9', 'invalid-amount'],
    ['007', 'invalid-amount'], ['10000000000000001', 'amount-out-of-range']] as const) {
    const response = await edit(id, TOKENS.alphaPreparer, 0, `api-money-${String(cents).replace(/[^0-9a-z]/gi, '')}x`, { adjustmentId: 'tax-dep', cents });
    assert.equal(response.status, 422, String(cents));
    assert.equal(response.json.error.code, code);
  }
  assert.equal((await edit(id, TOKENS.alphaPreparer, 0, 'api-money-unknown-adj', { adjustmentId: 'nope', cents: '1' })).status, 422);
  assert.equal((await call('GET', `/v1/snapshots/${id}`, TOKENS.alphaViewer)).json.revision, 0);
});

test('roles: viewers read only, reviewers audit, preparers and admins edit', async () => {
  const id = await newAtlas();
  assert.equal((await edit(id, TOKENS.alphaViewer, 0, 'api-role-0001')).status, 403);
  assert.equal((await edit(id, TOKENS.alphaReviewer, 0, 'api-role-0002')).status, 403);
  assert.equal((await call('POST', '/v1/companies', TOKENS.alphaViewer, { name: 'X' })).status, 403);
  assert.equal((await call('GET', `/v1/snapshots/${id}/replay`, TOKENS.alphaPreparer)).status, 403);
  assert.equal((await call('GET', `/v1/snapshots/${id}/replay`, TOKENS.alphaReviewer)).status, 200);
  assert.equal((await edit(id, TOKENS.alphaAdmin, 0, 'api-role-0003')).status, 201);
});

test('another tenant sees a 404 for every snapshot route, and cannot use their own company in our tenant', async () => {
  const id = await newAtlas();
  for (const path of [`/v1/snapshots/${id}`, `/v1/snapshots/${id}/events`, `/v1/snapshots/${id}/replay`]) {
    assert.equal((await call('GET', path, TOKENS.bravoAdmin)).status, 404, path);
  }
  assert.equal((await edit(id, TOKENS.bravoAdmin, 0, 'api-cross-0001')).status, 404);
  const bravoCompany = (await call('POST', '/v1/companies', TOKENS.bravoAdmin, { name: 'Bravo Co' })).json.id;
  assert.equal((await call('POST', '/v1/snapshots', TOKENS.alphaPreparer, atlasBody(bravoCompany))).status, 404);
  assert.equal((await call('GET', `/v1/snapshots/${id}`, TOKENS.alphaViewer)).json.revision, 0);
});

test('an agent token edits as the named agent acting for its user', async () => {
  const id = await newAtlas();
  assert.equal((await edit(id, TOKENS.alphaAgent, 0, 'api-agent-0001')).status, 201);
  const events = await call('GET', `/v1/snapshots/${id}/events`, TOKENS.alphaViewer);
  assert.deepEqual([events.json.events[0].actorKind, events.json.events[0].agentName], ['agent', 'ledgerfast-mcp']);
});

test('malformed requests get clear 4xx errors and never leak internals', async () => {
  const bad = await call('POST', '/v1/companies', TOKENS.alphaPreparer, '{not json');
  assert.equal(bad.status, 400);
  assert.equal(bad.json.error.code, 'invalid-json');
  const notJson = await fetch(`${base}/v1/companies`, { method: 'POST', headers: { authorization: `Bearer ${TOKENS.alphaPreparer}`, 'content-type': 'text/plain' }, body: 'x' });
  assert.equal(notJson.status, 415);
  assert.equal((await call('GET', '/v1/nowhere', TOKENS.alphaViewer)).status, 404);
  const unknownPost = await fetch(`${base}/v1/nowhere`, { method: 'POST', headers: { authorization: `Bearer ${TOKENS.alphaPreparer}`, 'content-type': 'text/plain' }, body: 'x' });
  assert.equal(unknownPost.status, 404, 'an unknown POST path is a 404 before the body is read');
  const nul = await call('POST', '/v1/companies', TOKENS.alphaPreparer, { name: 'Bad\u0000Co' });
  assert.equal(nul.status, 422);
  assert.equal(nul.json.error.code, 'invalid-field');
  assert.equal((await call('GET', '/v1/snapshots/not-a-uuid', TOKENS.alphaViewer)).status, 404);
  const tooBig = await call('POST', '/v1/companies', TOKENS.alphaPreparer, { name: 'x'.repeat(40 * 1024 * 1024) });
  assert.equal(tooBig.status, 413);
  const invalid = await call('POST', '/v1/snapshots', TOKENS.alphaPreparer, { ...atlasBody(crypto.randomUUID()), periodEnd: '2025-13-45' });
  assert.equal(invalid.status, 422);
  assert.doesNotMatch(JSON.stringify(invalid.json), /ledgerfast\.|SELECT|INSERT|stack/i);
});

test('the snapshot list and account totals are tenant-scoped', async () => {
  const id = await newAtlas();
  const list = await call('GET', '/v1/snapshots', TOKENS.alphaViewer);
  assert.equal(list.status, 200);
  assert.ok(list.json.snapshots.some((x: any) => x.id === id && x.verified === true && x.companyName === 'Atlas Auto Parts'));
  assert.equal(list.json.truncated, false);
  const bravo = await call('GET', '/v1/snapshots', TOKENS.bravoAdmin);
  assert.ok(!bravo.json.snapshots.some((x: any) => x.id === id));
  const accounts = await call('GET', `/v1/snapshots/${id}/accounts`, TOKENS.alphaViewer);
  assert.deepEqual(accounts.json.accounts.find((a: any) => a.id === '5400'),
    { id: '5400', name: 'Book depreciation', kind: 'expense', typeText: '', rows: 11, cents: '140000000', display: '$1,400,000' });
  assert.equal((await call('GET', `/v1/snapshots/${id}/accounts`, TOKENS.bravoAdmin)).status, 404);
});

test('development tokens need an explicit opt-in and never run in production', () => {
  const saved = { dev: process.env.LEDGERFAST_DEV_AUTH, env: process.env.NODE_ENV };
  try {
    delete process.env.LEDGERFAST_DEV_AUTH;
    assert.throws(() => devTokenAuth(new Map()), /LEDGERFAST_DEV_AUTH/);
    process.env.LEDGERFAST_DEV_AUTH = '1';
    process.env.NODE_ENV = 'production';
    assert.throws(() => devTokenAuth(new Map()), /production/);
  } finally {
    process.env.LEDGERFAST_DEV_AUTH = saved.dev;
    if (saved.env === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = saved.env;
  }
});

test('who am I: the signed-in user, role and firm, never another tenant', async () => {
  const me = await call('GET', '/v1/me', TOKENS.alphaReviewer);
  assert.equal(me.status, 200);
  assert.deepEqual([me.json.displayName, me.json.role, me.json.tenantName, me.json.actorKind, me.json.agentName], ['Reviewer', 'reviewer', 'Alpha', 'user', null]);
  const agent = await call('GET', '/v1/me', TOKENS.alphaAgent);
  assert.deepEqual([agent.json.role, agent.json.actorKind, agent.json.agentName], ['preparer', 'agent', 'ledgerfast-mcp']);
  assert.equal((await call('GET', '/v1/me', TOKENS.bravoAdmin)).json.tenantName, 'Bravo');
  assert.equal((await call('GET', '/v1/me', null)).status, 401);
});

test('form mapping: suggestions, save with If-Match and a key, conflicts, roles, the form and its trace', async () => {
  const id = await newAtlas();
  const mapping = await call('GET', `/v1/snapshots/${id}/mapping`, TOKENS.alphaViewer);
  assert.equal(mapping.status, 200);
  assert.equal(mapping.etag, '"0"');
  assert.equal(mapping.json.catalog.id, '1120-2025');
  assert.equal(mapping.json.accounts.length, 18);
  assert.deepEqual(mapping.json.accounts.find((a: any) => a.id === '5300'),
    { id: '5300', name: 'Rent', kind: 'expense', typeText: '', rows: 11, cents: '120000000', display: '$1,200,000', line: null, suggestion: 'p1.16', setBy: null, agentName: null, setAt: null });
  assert.ok(mapping.json.lines.every((l: any) => l.accepts !== null));

  // Before mapping, the form is blocked and shows no amounts.
  const blocked = await call('GET', `/v1/snapshots/${id}/form`, TOKENS.alphaViewer);
  assert.deepEqual([blocked.json.verified, blocked.json.complete, blocked.json.ready, blocked.json.unmapped.length], [true, false, false, 18]);
  assert.ok(blocked.json.lines.every((l: any) => l.cents === null && l.display === null));

  const changes = mapping.json.accounts.map((a: any) => ({ account: a.id, line: a.suggestion ?? ({ 2200: 'L.20', 3000: 'M2.1' } as Record<string, string>)[a.id] }));
  const save = (token: string, body: unknown, revision: string | null, key: string | null) =>
    call('POST', `/v1/snapshots/${id}/mapping`, token, body, { ...(revision ? { 'if-match': revision } : {}), ...(key ? { 'idempotency-key': key } : {}) });
  assert.equal((await save(TOKENS.alphaViewer, { changes }, '"0"', 'map-viewer-0001')).status, 403);
  assert.equal((await save(TOKENS.alphaReviewer, { changes }, '"0"', 'map-reviewer-001')).status, 403);
  assert.equal((await save(TOKENS.alphaPreparer, { changes }, null, 'map-no-revision-1')).status, 428);
  assert.equal((await save(TOKENS.alphaPreparer, { changes }, '"0"', null)).status, 400);
  const bad = await save(TOKENS.alphaPreparer, { changes: [{ account: '4000', line: 'p1.26' }] }, '"0"', 'map-wrong-kind-1');
  assert.equal(bad.status, 422);
  assert.match(bad.json.error.message, /does not take a revenue account/);

  const saved = await save(TOKENS.alphaPreparer, { changes }, '"0"', 'map-first-save-1');
  assert.equal(saved.status, 201, JSON.stringify(saved.json));
  assert.deepEqual([saved.json.outcome, saved.json.savedRevision, saved.json.revision, saved.etag], ['applied', 1, 1, '"1"']);
  assert.equal(saved.json.accounts.find((a: any) => a.id === '5300').setBy, 'Preparer');
  const reused = await save(TOKENS.alphaPreparer, { changes: changes.slice(1) }, '"1"', 'map-first-save-1');
  assert.deepEqual([reused.status, reused.json.error.code], [422, 'idempotency-key-reused']);
  const stale = await save(TOKENS.alphaAdmin, { changes: [{ account: '5300', line: 'p1.26' }] }, '"0"', 'map-stale-0001');
  assert.deepEqual([stale.status, stale.json.error.code, stale.json.error.currentRevision], [409, 'conflict', 1]);

  // An agent's change is attributed to the agent.
  const agent = await save(TOKENS.alphaAgent, { changes: [{ account: '5500', line: 'p1.22' }] }, '"1"', 'map-agent-00001');
  assert.equal(agent.status, 201);
  // A retry of the first save after the agent's: it replays revision 1 and reports the current revision, 2.
  const retried = await save(TOKENS.alphaPreparer, { changes }, '"0"', 'map-first-save-1');
  assert.deepEqual([retried.status, retried.json.outcome, retried.json.savedRevision, retried.json.revision, retried.etag], [200, 'replayed', 1, 2, '"2"']);
  assert.deepEqual(['setBy', 'agentName'].map((k) => agent.json.accounts.find((a: any) => a.id === '5500')[k]), ['Preparer', 'ledgerfast-mcp']);

  const form = await call('GET', `/v1/snapshots/${id}/form`, TOKENS.alphaViewer);
  assert.deepEqual([form.json.ready, form.json.mappingRevision, form.json.checks.every((c: any) => c.ok)], [true, 2, true]);
  const line = (lineId: string) => form.json.lines.find((l: any) => l.id === lineId);
  assert.deepEqual([line('p1.28').cents, line('p1.28').display], ['1125000000', '$11,250,000']);
  assert.deepEqual(line('p1.20').sources.map((s: any) => [s.kind, s.id, s.cents]),
    [['account', '5400', '140000000'], ['adjustment', 'book-dep', '-140000000'], ['adjustment', 'tax-dep', '170000000']]);
  assert.equal(line('L.15').cents, line('L.28').cents);

  // Another tenant sees neither the mapping nor the form, and cannot save.
  assert.equal((await call('GET', `/v1/snapshots/${id}/mapping`, TOKENS.bravoAdmin)).status, 404);
  assert.equal((await call('GET', `/v1/snapshots/${id}/form`, TOKENS.bravoAdmin)).status, 404);
  assert.equal((await save(TOKENS.bravoAdmin, { changes }, '"2"', 'map-bravo-00001')).status, 404);

  const companies = await call('GET', '/v1/companies', TOKENS.alphaViewer);
  assert.ok(companies.json.companies.some((c: any) => c.id === mapping.json.companyId && c.name === 'Atlas Auto Parts'));
  assert.ok(!(await call('GET', '/v1/companies', TOKENS.bravoAdmin)).json.companies.some((c: any) => c.id === mapping.json.companyId));
});
