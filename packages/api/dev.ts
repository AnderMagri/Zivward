/* Local development server. Not for production.
   PostgreSQL runs in-process (PGlite) and persists to .data/pglite at the repository root (git-ignored).
   On first run it creates a demo tenant with the Atlas sample and writes dev tokens to .data/dev-tokens.json.
   Usage: npm run dev --workspace @zivward/api     (or: node dev.ts --smoke  to start, self-check and exit) */
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { addUser, bootstrapRoles, createCompany, createSnapshot, createTenant, getSnapshot, migrate, withTenant } from '@zivward/db';
import { fromPGlite } from '@zivward/db/pglite';
import * as atlas from '../engine/test/fixtures/atlas.ts';
import { createApi, devTokenAuth, type Identity } from './src/index.ts';

const smoke = process.argv.includes('--smoke');
process.env.LEDGERFAST_DEV_AUTH = '1'; // this runner is local-only by design; devTokenAuth still refuses NODE_ENV=production
const dataDir = fileURLToPath(new URL('../../.data/', import.meta.url));
const tokensFile = `${dataDir}dev-tokens.json`;

interface DevTokens { readonly snapshotId: string; readonly tokens: Record<string, Identity & { role: string }> }

if (!smoke) mkdirSync(dataDir, { recursive: true });
const pg = smoke ? new PGlite() : new PGlite(`${dataDir}pglite`);
const sql = fromPGlite(pg);
await bootstrapRoles(sql);
await migrate(sql, { role: 'ledgerfast_owner' });

async function seed(): Promise<DevTokens> {
  const { tenantId, adminUserId } = await createTenant(sql, { name: 'Demo firm', admin: { email: 'admin@demo.test', displayName: 'Demo admin' } }, { role: 'ledgerfast_owner' });
  return withTenant(sql, tenantId, async (tx) => {
    const preparer = await addUser(tx, { email: 'preparer@demo.test', displayName: 'Demo preparer', role: 'preparer' });
    const reviewer = await addUser(tx, { email: 'reviewer@demo.test', displayName: 'Demo reviewer', role: 'reviewer' });
    const companyId = await createCompany(tx, { name: 'Atlas Auto Parts (fictional)' });
    const snapshot = await createSnapshot(tx, {
      companyId, createdBy: preparer, periodEnd: '2025-12-31', basis: 'accrual', label: 'Atlas sample', rateBps: 2100,
      accounts: atlas.accounts.map(({ id, name, kind }) => ({ id, name, kind })),
      rows: atlas.rows.map(({ account, region, cents }) => ({ account, region, cents })),
      adjustments: atlas.adjustments.map(({ id, label, cents }) => ({ id, label, cents })),
    });
    const token = () => `dev-${randomBytes(24).toString('base64url')}`;
    const identity = (userId: string, role: string, agentName?: string) => ({
      tenantId, userId, role, actorKind: agentName ? ('agent' as const) : ('user' as const), ...(agentName ? { agentName } : {}),
    });
    return {
      snapshotId: snapshot.id,
      tokens: {
        [token()]: identity(adminUserId, 'admin'),
        [token()]: identity(preparer, 'preparer'),
        [token()]: identity(reviewer, 'reviewer'),
        [token()]: identity(preparer, 'preparer (agent)', 'ledgerfast-mcp'),
      },
    };
  }, { role: 'ledgerfast_app' });
}

/** Saved tokens are reused only if their demo tenant and snapshot still exist (the database may have been reset). */
async function savedTokens(): Promise<DevTokens | null> {
  if (smoke || !existsSync(tokensFile)) return null;
  const saved = JSON.parse(readFileSync(tokensFile, 'utf8')) as DevTokens;
  const first = Object.values(saved.tokens)[0];
  if (!first) return null;
  const found = await withTenant(sql, first.tenantId, (tx) => getSnapshot(tx, saved.snapshotId), { role: 'ledgerfast_app' });
  return found ? saved : null;
}

let dev = await savedTokens();
if (!dev) {
  dev = await seed();
  if (!smoke) writeFileSync(tokensFile, JSON.stringify(dev, null, 2), { mode: 0o600 });
}

const authenticate = devTokenAuth(new Map(Object.entries(dev.tokens).map(([token, { role: _role, ...identity }]) => [token, identity])));
const server = createApi({ sql, authenticate, dbRole: 'ledgerfast_app' });
const port = smoke ? 0 : Number(process.env.LEDGERFAST_API_PORT ?? 8787);
await new Promise<void>((resolve) => server.listen(port, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

if (smoke) {
  const [token] = Object.keys(dev.tokens);
  const health = await (await fetch(`${base}/v1/health`)).json();
  const snapshot = (await (await fetch(`${base}/v1/snapshots/${dev.snapshotId}`, { headers: { authorization: `Bearer ${token}` } })).json()) as {
    verified: boolean; result: { figures: { display: Record<string, string> } };
  };
  console.log(JSON.stringify({ health, verified: snapshot.verified, tax: snapshot.result.figures.display.illustrativeTax }));
  await new Promise((resolve) => server.close(resolve));
  await pg.close();
} else {
  console.log(`LedgeFast dev API on ${base} (local only, PGlite in .data/pglite)`);
  console.log(`Atlas snapshot: ${base}/v1/snapshots/${dev.snapshotId}`);
  console.log(`Dev tokens (send as "Authorization: Bearer <token>") are in ${tokensFile}`);
}
