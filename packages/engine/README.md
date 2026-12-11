# @zivward/engine

The production calculation engine for LedgeFast, ported from the prototype in `ledgerfast/engine.js`. Pure TypeScript: no I/O and no Node or browser APIs, so the API server and the browser run the same code.

**Status:** Phase 0 (see [the roadmap](../../docs/ROADMAP.md)). The tax model is still the prototype’s placeholder: three book-to-tax adjustments and one flat rate. It is not for filing.

## Design rules

- **Money is `bigint` cents** (`type Cents = bigint`). TypeScript will not accept a `number` where cents are expected, so floating-point dollars cannot enter. Text input goes through `parseUSD`; display goes through `formatUSD` (whole dollars or exactly two decimals, true minus sign).
- **Bounds.** One input or row: up to ±$10 trillion. Every computed figure must fit in a PostgreSQL `bigint`; otherwise the edit is refused (`result-out-of-range`), never wrapped.
- **Fast edit, full recheck.** `setAdjustment` updates the figures in constant time. `verify()` runs `recheck`, a separately written recalculation over every source row. `recheck.ts` imports no runtime code from the engine (a test enforces it), so a bug in the fast path shows up as a mismatch. The limit: a mistake written identically into both paths, or a wrong rule, is invisible to the recheck. The hand-computed fixtures cover that.
- **Revisions.** Every result carries the book revision it belongs to. `isVerified(result, verification)` is true only when a recheck matched for that same revision, so an older recheck never vouches for a newer figure. Setting an adjustment to the value it already has is not a new revision.
- **Refusals carry codes** (`EngineError.code`), so an API can map them to messages without parsing text.

## Use

```ts
import { createBook, formatUSD, isVerified, parseUSD } from '@zivward/engine';

const book = createBook({ accounts, rows, adjustments, rateBps: 2100 });
const result = book.setAdjustment('tax-dep', -parseUSD('1,900,000'));
const check = book.verify();
const tax = isVerified(result, check) ? formatUSD(result.figures.illustrativeTax) : 'Withheld';
```

## Commands

Requires Node.js 22.18 or later (runs TypeScript directly). From the repository root, after `npm install`:

```bash
npm test
```

```bash
npm run typecheck
```

```bash
npm run bench --workspace @zivward/engine
```

Tests: `engine.test.ts` (book behaviour, refusals, 2,000 edits against fresh books), `money.test.ts` (parser, formatter, rounding), `atlas.test.ts` (Atlas fixtures, including 237,600 detail rows), `verifier.test.ts` (six injected defects caught by the recheck, independence and revision checks) and `parity.test.ts` (same figures and display text as the prototype engine over 2,000 edits).
