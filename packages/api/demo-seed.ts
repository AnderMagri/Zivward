/* The local test firm (local-firm.ts) for Node: the dev runner (dev.ts) and the browser tests. Development only:
   the token is a development token. */
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { Sql } from '@zivward/db';
import { seedLocalFirm, type DemoSeed } from './local-firm.ts';
import { devTokenAuth, type Authenticate } from './src/index.ts';

export { SEED_VERSION, type DemoSeed } from './local-firm.ts';

const ATLAS_CSV = new URL('../../ledgerfast/Atlas-Trial-Balance.csv', import.meta.url);

export function seedDemo(sql: Sql): Promise<DemoSeed> {
  return seedLocalFirm(sql, { atlasCsv: readFileSync(ATLAS_CSV, 'utf8'), token: `dev-${randomBytes(24).toString('base64url')}` });
}

/** Authenticates the seed's development token. devTokenAuth still requires LEDGERFAST_DEV_AUTH=1 outside production. */
export function demoAuthenticate(seed: DemoSeed): Authenticate {
  return devTokenAuth(new Map(Object.entries(seed.tokens).map(([token, { role: _role, ...identity }]) => [token, identity])));
}
