/* The local test firm: one local user, who can edit and run the audit replay, and the Atlas sample, loaded from
   ledgerfast/Atlas-Trial-Balance.csv through the same trial-balance reader the import screen uses.
   Used by the dev runner (dev.ts) and the browser tests. Development only: the token is a development token.
   Logins and roles for several people come after the test. */
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createCompany, createSnapshot, createTenant, withTenant, type Sql } from '@zivward/db';
import { parseCsv, readTrialBalance, toBook } from '@zivward/engine';
import { devTokenAuth, type Authenticate, type Identity } from './src/index.ts';

const ATLAS_CSV = new URL('../../ledgerfast/Atlas-Trial-Balance.csv', import.meta.url);
/** The Atlas book-to-tax amounts (docs/PILOT-TEST.md): book depreciation, tax depreciation, nondeductible expenses. */
const ATLAS_BRIDGE = { 'book-dep': 140_000_000n, 'tax-dep': 170_000_000n, 'non-deduct': 15_000_000n };

/** Bump when the seed changes, so the dev runner seeds again instead of reusing saved tokens. */
export const SEED_VERSION = 2;

export interface DemoSeed {
  readonly version: number;
  readonly snapshotId: string;
  /** Token → identity. One entry: the local user. */
  readonly tokens: Record<string, Identity & { readonly role: 'admin' }>;
}

export async function seedDemo(sql: Sql): Promise<DemoSeed> {
  const { tenantId, adminUserId } = await createTenant(
    sql,
    { name: 'Local test', admin: { email: 'local@ledgerfast.test', displayName: 'Local user' } },
    { role: 'ledgerfast_owner' },
  );
  return withTenant(sql, tenantId, async (tx) => {
    const read = readTrialBalance(parseCsv(readFileSync(ATLAS_CSV, 'utf8')));
    if (!read.ok) throw new Error(`The Atlas sample could not be read: ${read.problems[0]?.message}`);
    const companyId = await createCompany(tx, { name: 'Atlas Auto Parts (fictional)' });
    const snapshot = await createSnapshot(tx, {
      companyId, createdBy: adminUserId, periodEnd: '2025-12-31', basis: 'accrual', label: 'Atlas sample', rateBps: 2100,
      ...toBook(read.trialBalance, new Map(), ATLAS_BRIDGE),
    });
    const token = `dev-${randomBytes(24).toString('base64url')}`;
    return {
      version: SEED_VERSION,
      snapshotId: snapshot.id,
      tokens: { [token]: { tenantId, userId: adminUserId, role: 'admin', actorKind: 'user' } },
    };
  }, { role: 'ledgerfast_app' });
}

/** Authenticates the seed's development token. devTokenAuth still requires LEDGERFAST_DEV_AUTH=1 outside production. */
export function demoAuthenticate(seed: DemoSeed): Authenticate {
  return devTokenAuth(new Map(Object.entries(seed.tokens).map(([token, { role: _role, ...identity }]) => [token, identity])));
}
