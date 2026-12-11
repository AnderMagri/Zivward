# @zivward/engine

The production calculation engine for LedgeFast, ported from the prototype in `ledgerfast/engine.js`. Pure TypeScript: no I/O and no Node or browser APIs, so the API server and the browser run the same code.

**Status:** Phase 0, and the first part of Phase 1: the Form 1120 lines and mapping (see [the roadmap](../../docs/ROADMAP.md)). The tax model is still the prototype’s placeholder: three book-to-tax adjustments and one flat rate. It is not for filing.

## Design rules

- **Money is `bigint` cents** (`type Cents = bigint`). TypeScript will not accept a `number` where cents are expected, so floating-point dollars cannot enter. Text input goes through `parseUSD`; display goes through `formatUSD` (whole dollars or exactly two decimals, true minus sign).
- **Bounds.** One input or row: up to ±$10 trillion. Every computed figure must fit in a PostgreSQL `bigint`; otherwise the edit is refused (`result-out-of-range`), never wrapped.
- **Fast edit, full recheck.** `setAdjustment` updates the figures in constant time. `verify()` runs `recheck`, a separately written recalculation over every source row. `recheck.ts` imports no runtime code from the engine (a test enforces it), so a bug in the fast path shows up as a mismatch. The limit: a mistake written identically into both paths, or a wrong rule, is invisible to the recheck. The hand-computed fixtures cover that.
- **Revisions.** Every result carries the book revision it belongs to. `isVerified(result, verification)` is true only when a recheck matched for that same revision, so an older recheck never vouches for a newer figure. Setting an adjustment to the value it already has is not a new revision.
- **Refusals carry codes** (`EngineError.code`), so an API can map them to messages without parsing text.

## Trial balances

`src/trial-balance.ts` reads a trial balance into exact cents.
- **Input.** CSV text (`parseCsv`) or the cells of an Excel sheet (`SheetCell`: display text for codes and names, the stored number for amounts).
- **Columns.** It finds the header row (title rows above it are fine) and the columns: Account, Name, Type, Debit and Credit or one signed Balance, Region.
- **Output.** `readTrialBalance` returns the accounts, lines and totals with notes, or every problem with its row and column. Nothing is guessed:
  - an amount with more than two decimals is refused, not rounded;
  - an Excel number is read from its exact stored value, not its display text;
  - an unbalanced file, or a total row that disagrees with the accounts above it, is refused.
- **Book input.** `toBook` builds the book: revenue lines count credit − debit, expense and balance-sheet lines debit − credit, so contra accounts net correctly. It adds the three bridge lines (`BRIDGE_LINES`) and keeps each account's type text from the file (at most 64 characters) as a hint for form-line suggestions.

See [the accuracy test guide](../../docs/ACCURACY-TEST.md).

## Form 1120

`src/form1120.ts` holds the lines of Form 1120 (2025) in scope: page 1 lines 1a–28, Schedule L at the end of the year and Schedule M-2. They come from the IRS form, whose catalogue number and SHA-256 are in `FORM_1120_2025`.
- **Lines.** Each line in `FORM_LINES` says which kind of account it takes (revenue, expense or balance sheet). A line the form computes takes none. `mappingProblem(kind, lineId)` explains why a line does not fit an account.
- **Suggestions.** `suggestLine(account)` suggests a line from the account's name and the file's type text, or nothing when a person should choose. Federal income tax expense is one such account.
- **The form.** `buildForm` takes the accounts in the engine's sign convention, the adjustments, the mapping, book income and taxable income. It returns every line with its sources and three checks: book income, taxable income (line 28) and the Schedule L balance. The adjustments go to lines 20 and 26 (`ADJUSTMENT_LINES`). Amounts are null unless every account is mapped and every check passes.

See [the Form 1120 mapping guide](../../docs/FORM-1120-MAPPING.md).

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

Tests:
- `engine.test.ts`: book behaviour, refusals, 2,000 edits against fresh books.
- `money.test.ts`: parser, formatter, rounding.
- `atlas.test.ts`: Atlas fixtures, including 237,600 detail rows.
- `verifier.test.ts`: six injected defects caught by the recheck, independence and revision checks.
- `parity.test.ts`: same figures and display text as the prototype engine over 2,000 edits.
- `trial-balance.test.ts`: the reader, its refusals and messages.
- `golden.test.ts`: seven hand-computed cases from file text to tax.
- `accuracy.test.ts`:
  - 3,000 generated trial balances against an independent oracle;
  - 20,000 amounts through Excel number cells;
  - 1,000 books against the prototype's separate import path and engine.
