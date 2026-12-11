/* Local development server. Not for production.
   PostgreSQL runs in-process (PGlite) and persists to .data/pglite at the repository root (git-ignored).
   On first run it creates the local test firm (one local user, the Atlas sample) and writes its token to .data/dev-tokens.json.
   Usage: npm run dev --workspace @zivward/api     (or: node dev.ts --smoke  to start, self-check and exit) */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { bootstrapRoles, getSnapshot, migrate, withTenant } from '@zivward/db';
import { fromPGlite } from '@zivward/db/pglite';
import { demoAuthenticate, SEED_VERSION, seedDemo, type DemoSeed } from './demo-seed.ts';
import { createApi } from './src/index.ts';

const smoke = process.argv.includes('--smoke');
process.env.LEDGERFAST_DEV_AUTH = '1'; // this runner is local-only by design; devTokenAuth still refuses NODE_ENV=production
const dataDir = fileURLToPath(new URL('../../.data/', import.meta.url));
const tokensFile = `${dataDir}dev-tokens.json`;

if (!smoke) mkdirSync(dataDir, { recursive: true });
const pg = smoke ? new PGlite() : new PGlite(`${dataDir}pglite`);
const sql = fromPGlite(pg);
await bootstrapRoles(sql);
await migrate(sql, { role: 'ledgerfast_owner' });

/** Saved tokens are reused only if they come from this seed version and their snapshot still exists (the database may have been reset). */
async function savedTokens(): Promise<DemoSeed | null> {
  if (smoke || !existsSync(tokensFile)) return null;
  const saved = JSON.parse(readFileSync(tokensFile, 'utf8')) as DemoSeed;
  if (saved.version !== SEED_VERSION) return null;
  const first = Object.values(saved.tokens)[0];
  if (!first) return null;
  const found = await withTenant(sql, first.tenantId, (tx) => getSnapshot(tx, saved.snapshotId), { role: 'ledgerfast_app' });
  return found ? saved : null;
}

let dev = await savedTokens();
if (!dev) {
  dev = await seedDemo(sql);
  if (!smoke) writeFileSync(tokensFile, JSON.stringify(dev, null, 2), { mode: 0o600 });
}

const authenticate = demoAuthenticate(dev);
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
