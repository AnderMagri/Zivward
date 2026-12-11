import { EngineError } from './errors.ts';

/**
 * Money is always an integer number of U.S. cents held as a bigint.
 * The type system keeps floating-point dollars out: a `number` cannot be passed where `Cents` is expected.
 */
export type Cents = bigint;

/** Largest amount accepted for one input or ledger row: $10 trillion. */
export const MAX_INPUT_CENTS: Cents = 10n ** 15n;

/** PostgreSQL `bigint` range. Every computed figure must fit so it can be stored without loss. */
export const MAX_STORABLE_CENTS: Cents = 2n ** 63n - 1n;

/** Runtime guard for values arriving from JSON, files or other untyped callers. */
export function assertCents(value: unknown, what: string): Cents {
  if (typeof value !== 'bigint') {
    throw new EngineError('invalid-amount', `${what} must be an integer number of cents (bigint).`);
  }
  if (value > MAX_INPUT_CENTS || value < -MAX_INPUT_CENTS) {
    throw new EngineError('amount-out-of-range', `${what} must be within ±$10 trillion.`);
  }
  return value;
}

export function isStorable(cents: Cents): boolean {
  return cents <= MAX_STORABLE_CENTS && cents >= -MAX_STORABLE_CENTS;
}

const USD_TEXT = /^([+\-\u2212]?)\$?(?:(\d+|\d{1,3}(?:,\d{3})+)(?:\.(\d{1,2}))?|\.(\d{1,2}))$/;

/**
 * Parse a USD amount typed by a person. Text in, cents out: never via a floating-point number.
 * Accepts the true minus sign (U+2212) that formatUSD prints, so a displayed amount can be pasted back.
 */
export function parseUSD(text: string): Cents {
  if (typeof text !== 'string') {
    throw new EngineError('invalid-amount-text', 'Enter a USD amount as text.');
  }
  const match = USD_TEXT.exec(text.trim());
  if (!match) {
    throw new EngineError('invalid-amount-text', 'Enter a USD amount with at most two decimal places.');
  }
  const dollars = (match[2] ?? '0').replaceAll(',', '');
  const minor = (match[3] ?? match[4] ?? '').padEnd(2, '0');
  const magnitude = BigInt(dollars) * 100n + BigInt(minor);
  return assertCents(match[1] === '-' || match[1] === '\u2212' ? -magnitude : magnitude, 'Amount');
}

/**
 * One display format for every screen: whole dollars when there are no cents, otherwise exactly two decimals.
 * Negative amounts use a true minus sign (U+2212). There is no negative zero for bigint.
 */
export function formatUSD(cents: Cents): string {
  if (typeof cents !== 'bigint') {
    throw new EngineError('invalid-amount', 'Format an integer number of cents (bigint).');
  }
  const negative = cents < 0n;
  const magnitude = negative ? -cents : cents;
  const dollars = (magnitude / 100n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const minor = magnitude % 100n;
  return (negative ? '−' : '') + '$' + dollars + (minor === 0n ? '' : '.' + minor.toString().padStart(2, '0'));
}
