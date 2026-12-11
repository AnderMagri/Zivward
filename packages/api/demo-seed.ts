/* The local demo firm: an admin, a preparer, a reviewer, an AI agent acting for the preparer, and the Atlas sample.
   Used by the dev runner (dev.ts) and the browser tests. Development only: the tokens are development tokens. */
import { randomBytes } from 'node:crypto';
import { addUser, createCompany, createSnapshot, createTenant, withTenant, type Sql } from '@zivward/db';
import * as atlas from '../engine/test/fixtures/atlas.ts';
import { devTokenAuth, type Authenticate, type Identity } from './src/index.ts';

export type DemoRole = 'admin' | 'preparer' | 'reviewer' | 'preparer (agent)';
export interface DemoSeed {
  readonly snapshotId: string;
  /** Token → identity, plus the role label the sign-in screen shows. */
  readonly tokens: Record<string, Identity & { readonly role: DemoRole }>;
}

export async function seedDemo(sql: Sql): Promise<DemoSeed> {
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
    const identity = (userId: string, role: DemoRole, agentName?: string) => ({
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

/** Authenticates the seed's development tokens. devTokenAuth still requires LEDGERFAST_DEV_AUTH=1 outside production. */
export function demoAuthenticate(seed: DemoSeed): Authenticate {
  return devTokenAuth(new Map(Object.entries(seed.tokens).map(([token, { role: _role, ...identity }]) => [token, identity])));
}
