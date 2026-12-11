/* The in-browser demo's back end. PostgreSQL (PGlite, compiled to WebAssembly) keeps its data in this browser's
   IndexedDB; the same migrations, the same test-firm seed and the same API request handler as the server answer the
   app's /v1 requests inside the page, so the app's own code is unchanged. Nothing is sent to a server.
   One tab at a time: two tabs writing the same IndexedDB copy would overwrite each other's changes. */
import { PGlite } from '@electric-sql/pglite';
import { bearerToken, handleRequest, type ApiOptions, type Authenticate, type Identity } from '@zivward/api/browser';
import { seedLocalFirm, type DemoSeed } from '@zivward/api/local-firm';
import { bootstrapRoles, migrate, type Sql } from '@zivward/db';
import { fromPGlite } from '@zivward/db/pglite';
import atlasCsv from '../../../../ledgerfast/Atlas-Trial-Balance.csv?raw';
import { onReset, STORE } from './store.ts';

export type BootState =
  | { readonly kind: 'starting'; readonly message: string }
  /** The demo is open in another tab of this browser; this one starts when that tab closes. */
  | { readonly kind: 'busy' };

/** The local user's identity, kept next to the data, so both survive a reload and both go with a reset. */
const SEED_TABLE = 'public.ledgerfast_demo_seed';

/** Holds the demo's lock for as long as this tab is open. With `wait` false, gives up at once if another tab has it. */
function holdLock(wait: boolean): Promise<boolean> {
  if (!('locks' in navigator)) return Promise.resolve(true); // very old browsers: no guard
  return new Promise((resolve) => {
    void navigator.locks.request(STORE, { ifAvailable: !wait }, (lock) => {
      resolve(lock !== null);
      return lock === null ? undefined : new Promise<void>(() => {});
    });
  });
}

function newToken(): string {
  return `demo-${Array.from(crypto.getRandomValues(new Uint8Array(24)), (b) => b.toString(16).padStart(2, '0')).join('')}`;
}

async function localFirm(sql: Sql, report: (state: BootState) => void): Promise<DemoSeed> {
  await sql.exec(`CREATE TABLE IF NOT EXISTS ${SEED_TABLE} (id int PRIMARY KEY CHECK (id = 1), seed text NOT NULL)`);
  const saved = (await sql.query<{ seed: string }>(`SELECT seed FROM ${SEED_TABLE}`)).rows[0];
  if (saved !== undefined) return JSON.parse(saved.seed) as DemoSeed;
  report({ kind: 'starting', message: 'Adding the Atlas sample…' });
  const seed = await seedLocalFirm(sql, { atlasCsv, token: newToken() });
  await sql.query(`INSERT INTO ${SEED_TABLE} (id, seed) VALUES (1, $1)`, [JSON.stringify(seed)]);
  return seed;
}

/** The demo's only identity: the local user. A plain lookup is enough, since the "server" is this page. */
function authenticator(seed: DemoSeed): Authenticate {
  const identities = new Map<string, Identity>(Object.entries(seed.tokens).map(([token, { role: _role, ...identity }]) => [token, identity]));
  return async (request) => {
    const token = bearerToken(request);
    return token === null ? null : (identities.get(token) ?? null);
  };
}

const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });

/** Answers the app's /v1 requests, and /dev/identities as the dev server would, in this page. Everything else goes to the network. */
function answerInPage(options: ApiOptions, token: string): void {
  const network = window.fetch.bind(window);
  window.fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input), location.href);
    const local = url.origin === location.origin && (url.pathname === '/dev/identities' || url.pathname.startsWith('/v1/'));
    if (!local) return network(input, init);
    const request = new Request(input, init);
    request.signal.throwIfAborted();
    if (url.pathname === '/dev/identities') return json({ identities: [{ token, role: 'admin', agentName: null }] });
    const headers: Record<string, string> = {};
    request.headers.forEach((value, name) => {
      headers[name] = value;
    });
    const reply = await handleRequest(options, {
      method: request.method,
      url: url.pathname + url.search,
      headers,
      readBody: async (limit) => {
        const bytes = await request.arrayBuffer();
        return bytes.byteLength > limit ? null : new TextDecoder().decode(bytes);
      },
    });
    request.signal.throwIfAborted();
    return new Response(reply.body, { status: reply.status, headers: reply.headers });
  };
}

async function start(report: (state: BootState) => void): Promise<void> {
  if (typeof indexedDB === 'undefined') throw new Error('this browser does not let pages keep data (IndexedDB is off)');
  if (!(await holdLock(false))) {
    report({ kind: 'busy' });
    await holdLock(true);
  }
  report({ kind: 'starting', message: 'Starting the database in this browser…' });
  const db = await PGlite.create(`idb://${STORE}`);
  onReset(() => db.close());
  const sql = fromPGlite(db);
  report({ kind: 'starting', message: 'Preparing the tables…' });
  await bootstrapRoles(sql);
  await migrate(sql, { role: 'ledgerfast_owner' });
  const seed = await localFirm(sql, report);
  answerInPage({ sql, authenticate: authenticator(seed), dbRole: 'ledgerfast_app' }, Object.keys(seed.tokens)[0]!);
}

let started: Promise<void> | null = null;

/** Starts the demo once per page; later calls get the same start. */
export function startDemo(report: (state: BootState) => void): Promise<void> {
  started ??= start(report);
  return started;
}
