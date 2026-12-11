import { EngineError } from './errors.ts';
import type { Cents } from './money.ts';

/**
 * Placeholder tax model carried over from the prototype: one flat rate in basis points.
 * Phase 2 replaces this with versioned, CPA-reviewed rules. Do not use for filing.
 */
export function assertRateBps(rateBps: unknown): number {
  if (typeof rateBps !== 'number' || !Number.isInteger(rateBps) || rateBps < 0 || rateBps > 10_000) {
    throw new EngineError('invalid-rate', 'Provide a rate in basis points between 0 and 10000.');
  }
  return rateBps;
}

/** Tax on taxable income: $0 floor, then rounded half up to the cent. */
export function taxAtRate(taxableIncome: Cents, rateBps: number): Cents {
  assertRateBps(rateBps);
  const base = taxableIncome > 0n ? taxableIncome : 0n;
  return (base * BigInt(rateBps) + 5_000n) / 10_000n;
}
