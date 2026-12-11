/* The local test firm: one local user, who can edit and run the audit replay, and the Atlas sample, read through the
   same trial-balance reader the import screen uses. No Node-only modules: the dev runner and the browser tests call it
   through demo-seed.ts, and the in-browser demo calls it directly. Logins and roles for several people come after the test. */
import { createCompany, createSnapshot, createTenant, withTenant, type Sql } from '@zivward/db';
import { parseCsv, readTrialBalance, toBook } from '@zivward/engine';
import type { Identity } from './src/identity.ts';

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

/** Creates the firm, its user and the Atlas snapshot from ledgerfast/Atlas-Trial-Balance.csv, and gives the user `token`. */
export async function seedLocalFirm(sql: Sql, { atlasCsv, token }: { readonly atlasCsv: string; readonly token: string }): Promise<DemoSeed> {
  const { tenantId, adminUserId } = await createTenant(
    sql,
    { name: 'Local test', admin: { email: 'local@ledgerfast.test', displayName: 'Local user' } },
    { role: 'ledgerfast_owner' },
  );
  return withTenant(sql, tenantId, async (tx) => {
    const read = readTrialBalance(parseCsv(atlasCsv));
    if (!read.ok) throw new Error(`The Atlas sample could not be read: ${read.problems[0]?.message}`);
    const companyId = await createCompany(tx, { name: 'Atlas Auto Parts (fictional)' });
    const snapshot = await createSnapshot(tx, {
      companyId, createdBy: adminUserId, periodEnd: '2025-12-31', basis: 'accrual', label: 'Atlas sample', rateBps: 2100,
      ...toBook(read.trialBalance, new Map(), ATLAS_BRIDGE),
    });
    return {
      version: SEED_VERSION,
      snapshotId: snapshot.id,
      tokens: { [token]: { tenantId, userId: adminUserId, role: 'admin', actorKind: 'user' } },
    };
  }, { role: 'ledgerfast_app' });
}
