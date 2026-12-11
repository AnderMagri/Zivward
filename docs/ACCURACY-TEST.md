# Accuracy test: your own trial balance

This test answers one question: **does LedgeFast turn a trial balance into exactly the right figures, to the cent?** Testers import their own books and check every number three ways: against their file, against a workbook Excel calculates itself, and against hand-computed cases.

What it does not test: tax law. The model is still a placeholder:
- book income = revenue − expenses;
- three book-to-tax lines;
- a flat 21% rate.

The figures are not a return, a provision or advice. There is one local user and no login; access control comes after this test.

## Run it

Needs Node.js 22.18 or later. From the repository folder:

```bash
npm install
```

```bash
npm run dev
```

Open http://127.0.0.1:5173. The app opens straight to the snapshot list; the Atlas sample is already there. Everything stays on this computer: the database is in `.data/` in the repository folder. Do not expose this port to a network: there is no login.

## Import your books

1. Choose **Import a trial balance** and pick a `.csv` or `.xlsx` file.
2. The file needs:
   - an **Account** column;
   - either **Debit** and **Credit** columns, or one **Balance** column (debits positive, credits negative or in parentheses).

   Optional columns:
   - **Name**;
   - **Type**: revenue, expense, asset, liability or equity, including QuickBooks types such as Income, Cost of Goods Sold or Other Current Asset;
   - **Region**.

   Title rows above the header, subtotal rows and a final Total row are handled.
3. **Check against your file.** The screen shows:
   - total debits and credits;
   - every account with its debit or credit;
   - whether the file's own total row agrees to the cent.

   Tick these against your trial balance.
4. Choose a type for any account the file left untyped, or correct a wrong one. Revenue and expense accounts make up book income. Balance-sheet accounts never enter it.
5. Enter:
   - the company name;
   - the period end;
   - the three book-to-tax amounts (0 if none): book depreciation added back, tax depreciation deducted, nondeductible expenses added back.

   The screen points out expense accounts named depreciation or amortization.
6. The preview shows the six figures, computed by the same engine the server uses and confirmed by the independent recheck. **Create snapshot** saves the books; the server computes the figures again.

## Check the figures in Excel

On the snapshot, in **Trial balance**, choose **Download reconciliation (Excel)**. Open it in Excel. Its first part lists every account with its debit or credit, for ticking against your file. Its second part recomputes every figure with Excel formulas and puts each one beside LedgeFast's value:

| Figure | How Excel computes it |
| --- | --- |
| Revenue | Credits minus debits of revenue accounts, in whole cents |
| Expenses | Debits minus credits of expense accounts |
| Book income | Revenue − expenses |
| Net adjustments | Sum of the three lines as entered |
| Taxable income | Book income + net adjustments |
| Illustrative tax | 0 if taxable income is not positive; otherwise taxable cents × rate ÷ 10,000, rounded to the cent (half up) |

Each row says **MATCH** or **DIFFERENT**. Cell B7 says **YES** once your spreadsheet has calculated the file. Until then every formula cell shows "NOT CALCULATED", so a file that was never calculated cannot pass as checked. The last line says **ALL MATCH** only when:
- every figure matches;
- debits equal credits;
- the spreadsheet calculated.

The formulas work in whole cents, so Excel's own arithmetic is exact for taxable income up to about $40 billion.

Once the company's accounts are mapped to Form 1120, the same file has a third part: every form line, recomputed by Excel from the accounts. See [the Form 1120 mapping guide](FORM-1120-MAPPING.md#check-every-line-in-excel).

## What makes the figures exact

- **No floating point on money.** Amounts are read from text into integer cents (`bigint`). An Excel number is read from its exact stored value, never from the rounded display. An amount with more than two decimals, such as `1234.5600000000002` from a formula, is refused with its cell. It is never rounded silently.
- **Nothing is guessed.** These are refused with the row and column, and nothing is saved:
  - an unbalanced trial balance, with the difference;
  - a total row that disagrees with the accounts above it;
  - Excel errors, and formulas saved without a result;
  - activity reports with opening balances;
  - one account number with two names or two types;
  - text that is not an amount.

  Formula cells are listed so a reviewer knows which amounts Excel computed.
- **Contra accounts are netted.** A debit on a revenue account (sales returns) reduces revenue. A credit on an expense account (purchase discounts) reduces expenses.
- **Every figure is computed twice.** The fast path and a separately written recheck must agree before a figure is shown. The browser preview, the server on save and the reconciliation workbook each compute independently.

## Next: Form 1120

Once the figures are right, map each account to a line of Form 1120 (2025): see [the Form 1120 mapping guide](FORM-1120-MAPPING.md).

## The tests behind it

Run them with `npm test` (and `npm run test:e2e` for the browser tests).

| Test | What it proves |
| --- | --- |
| `packages/engine/test/golden.test.ts` | Seven cases with the arithmetic written out by hand, from file text to tax. They cover cents in every line and all three adjustments; half-cent rounding (taxable $0.50 → tax $0.11); a loss → $0; contra accounts; large balance-sheet accounts; sums that floating point gets wrong (1,000 × $0.01 = $10.00); and amounts near the $10 trillion line limit. |
| `packages/engine/test/accuracy.test.ts` | 3,000 generated trial balances, written as CSV the way exports and people write amounts ($, commas, parentheses, blanks, CRLF), give exactly the figures of an independent oracle. 20,000 amounts survive an Excel number cell exactly up to $10 trillion. 1,000 books give the same figures through the prototype's separately written import path and engine. |
| `packages/engine/test/trial-balance.test.ts` | The reader: CSV quoting, header detection and aliases, exact amounts, Excel cells, total and subtotal rows, every refusal and its message. |
| `packages/web/test/reconcile.test.ts` | The reconciliation workbook, calculated by a small evaluator that does what Excel does, says ALL MATCH for Atlas and 500 random books, and DIFFERENT when a figure is off by one cent. The Atlas workbook and the Atlas CSV read to the same trial balance. |
| `packages/web/e2e/import.test.ts` | In a real browser on the production build: <ul><li>a CSV with cents in every line is imported, typed, previewed and saved;</li><li>every figure on screen equals the hand-computed value;</li><li>the downloaded workbook says ALL MATCH;</li><li>the Atlas `.xlsx` gives $2,362,500;</li><li>bad files are refused with their row, and nothing is saved;</li><li>the phone layout works.</li></ul> |

**Mutation check.** On 11 December 2026 these defects were each planted in turn, and the tests failed every time:
- contra accounts ignored;
- half a cent rounded down;
- three decimals accepted;
- Excel amounts rounded to two decimals;
- the balance check removed.

## Limits of this evidence

- **Excel itself was not run.** No spreadsheet app was available on the machine that built this. The workbook was read back with SheetJS and its formulas computed by the test evaluator. Opening the file in Excel is part of the tester's check: B7 must say YES and the last line ALL MATCH.
- The database runs on PGlite (PostgreSQL in WebAssembly), locally and in CI on every push. The tests on real PostgreSQL 18 and 19 passed on GitHub on 11 December 2026 and now run only when started by hand.
- The tax model is a placeholder (see above). Accurate arithmetic on a placeholder rule is still a placeholder result.
