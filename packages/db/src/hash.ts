import { createHash } from 'node:crypto';

const sha256 = (text: string) => createHash('sha256').update(text, 'utf8').digest('hex');
/** JSON with bigints as decimal strings; arrays keep their order, so callers sort where order is not meaningful. */
const canonical = (value: unknown) => JSON.stringify(value, (_key, v: unknown) => (typeof v === 'bigint' ? v.toString() : v));

export interface SourceForHash {
  readonly rateBps: number;
  readonly accounts: readonly { readonly id: string; readonly name: string; readonly kind: string }[];
  readonly rows: readonly { readonly account: string; readonly region: string; readonly cents: bigint }[];
  readonly adjustments: readonly { readonly id: string; readonly label: string; readonly cents: bigint }[];
}

/** Fingerprint of a snapshot's source books: accounts and adjustments by ID, ledger rows in line order. */
export function sourceHash(source: SourceForHash): string {
  return sha256(
    canonical({
      v: 1,
      rateBps: source.rateBps,
      accounts: [...source.accounts].sort((a, b) => (a.id < b.id ? -1 : 1)).map((a) => [a.id, a.kind, a.name]),
      rows: source.rows.map((r) => [r.account, r.region, r.cents]),
      adjustments: [...source.adjustments].sort((a, b) => (a.id < b.id ? -1 : 1)).map((a) => [a.id, a.label, a.cents]),
    }),
  );
}

/** Fingerprint of everything a result depends on: the source, the adjustment values, the engine and the rules. */
export function inputHash(parts: {
  readonly sourceHash: string;
  readonly adjustments: ReadonlyMap<string, bigint>;
  readonly engineVersion: string;
  readonly rulesVersion: string;
}): string {
  return sha256(
    canonical({
      v: 1,
      source: parts.sourceHash,
      adjustments: [...parts.adjustments].sort(([a], [b]) => (a < b ? -1 : 1)),
      engine: parts.engineVersion,
      rules: parts.rulesVersion,
    }),
  );
}
