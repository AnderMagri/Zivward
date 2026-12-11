# Form 1120 mapping (Phase 1)

This step answers one question: **does every account in a trial balance land on the right line of the federal Form 1120, and do the lines add up?** Each account is mapped to one form line. The mapping is saved for the company, and the form shows each line's total with the accounts and adjustments behind it.

It is the first part of Phase 1 in [the roadmap](ROADMAP.md). It is not a return: the form stops at line 28, and the tax on the review screen is still the illustrative flat 21%.

## Source and scope

The line numbers and labels come from the official IRS form:
- **Form:** Form 1120, U.S. Corporation Income Tax Return, tax year 2025, Cat. No. 11450Q, printed "Created 9/26/25".
- **File:** https://www.irs.gov/pub/irs-pdf/f1120.pdf, SHA-256 `016c7fb4042a565c23a98014b17019af7ddc89e3260dd3f926b84d6688b7be6e`.
- **Code:** the transcription is in `packages/engine/src/form1120.ts`. The labels are as printed.

| Covered | Not covered yet |
| --- | --- |
| Page 1, lines 1a–28 | Lines 29–37: net operating loss, special deductions, tax, payments |
| Schedule L, end of year, net amounts | Schedule L beginning of year, and its separate columns |
| Schedule M-2, lines 1–8 | Schedules C, J, K, M-1 and M-3; Form 1125-A and the other attached forms |

## How it works

1. **Each account goes to one line, of the right kind.**
   - Revenue accounts go to the income lines on page 1 (1a, 1b, 4–10).
   - Expense accounts go to line 2 or the deductions (12–26).
   - Balance-sheet accounts go to Schedule L, or to Schedule M-2 lines 1, 3, 5a–5c and 6.
   - Lines the form computes take no accounts: page 1 lines 1c, 3, 11, 27 and 28; Schedule L lines 15, 25 and 28; Schedule M-2 lines 2, 4, 7 and 8.

   An account's amount counts in the line's own direction. A contra balance, such as sales returns on 1b or purchase discounts on line 2, reduces its line.
2. **Suggestions.**
   - Each account gets a suggested line from its name and, when the file has one, its account type (for example QuickBooks "Other Current Asset").
   - Some accounts get no suggestion, on purpose:
     - federal income tax expense, because it is not deductible and belongs on Schedule M-1;
     - equity accounts other than stock, paid-in capital, retained earnings, distributions and treasury stock.
   - A preparer chooses those. Suggestions are a starting point, and a CPA should review every line.
3. **The mapping is kept for the company.**
   - Saves are numbered revisions. Each records who saved it, and the agent if there was one.
   - The history is append-only in the database.
   - The next period of the same company starts with the same mapping. To use it, choose the company on the import screen.
   - Lines kept for accounts that a later trial balance no longer has are ignored.
4. **An unmapped account blocks the form.** Until every account has a line, the form shows no amounts.
5. **Book-to-tax adjustments go to the deductions.** Schedule M-1 is not built yet, so page 1 shows deductions on a tax basis:
   - book depreciation added back and tax depreciation deducted both go to line 20;
   - nondeductible expenses added back are subtracted from line 26.
6. **Three checks must pass before anything is shown:**
   - Schedule M-2 line 2 (net income per books) equals book income on the review;
   - line 28 equals taxable income on the review;
   - Schedule L balances: line 15 equals line 28.
7. **Lines for review.** A negative amount on a line that should not be negative is listed for review. For example, a net capital loss on line 8 belongs on Schedule M-1, which is not computed yet.

**Retained earnings.** The trial balance is assumed to be before closing entries: its retained earnings account holds the balance at the beginning of the year. That account goes to Schedule M-2 line 1. M-2 line 2 is this year's book income, and M-2 line 8 carries to Schedule L line 25. With a trial balance after closing, Schedule L would not balance, and the check says so.

## Try it with Harbor Lane

Import `test-files/Harbor-Lane-Supply-TB-2025.csv` as described in [its README](../test-files/README.md). Then:

1. On the review screen, **Federal form mapping** says "0 of 48 accounts have a line". Choose **Map accounts**.
2. The status says **Form blocked**. Choose **Use suggestions (48)**, check the lines, then choose **Save mapping (48 changes)**.
3. The status says **Ready to review**, and all three checks pass. The form shows:

| Line | Expected |
| --- | --- |
| Page 1, line 1c (gross receipts less returns) | $8,338,990.43 |
| Line 2 (cost of goods sold) | $5,403,729.41 |
| Line 11 (total income) | $2,952,073.68 |
| Line 20 (depreciation): $143,782.33 − $152,182.33 + $219,806.37 | $211,406.37 |
| Line 26 (other deductions): $286,773.84 − $11,771.19 | $275,002.65 |
| Line 27 (total deductions) | $2,253,504.18 |
| **Line 28 (taxable income before NOL and special deductions)** | **$698,569.50**, the same as taxable income on the review |
| Schedule L, line 15 (total assets) and line 28 (total liabilities and equity) | $4,102,508.07 each |
| Schedule M-2, line 2 (net income per books) | $754,422.35 |
| Schedule M-2, line 8, and Schedule L, line 25 | $2,261,315.24 |

Open any line to see its sources. Line 20, for example, lists account 6300 and the two depreciation adjustments.

## Check every line in Excel

Once the form is ready, **Download reconciliation (Excel)** (beside the form, or in **Trial balance** on the review screen) adds the form to the reconciliation workbook:

- Each account shows its form line in column G, beside its debit and credit.
- A third table lists all 73 form lines. Excel computes each one itself and puts it beside LedgeFast's value with MATCH or DIFFERENT:
  - **a line that takes accounts:** `SUMIF` adds the debits or credits of the accounts whose column G names that line. Expense and asset lines count debit − credit; revenue, liability and equity lines count credit − debit; "Less" lines count the other way. Lines 20 and 26 then subtract the bridge adjustments entered above them;
  - **a line the form computes:** a formula written from the printed form, for example line 28 = line 11 − line 27, and Schedule L line 25 = Schedule M-2 line 8. These formulas are written in the workbook code, separately from the app's form code.
- Two more rows check the whole form: line 28 equals taxable income, and Schedule L balances.
- The last line, **ALL MATCH**, covers the six figures, the balance of the books and every form line.

The form is included only when it is ready and was built from the same revision of the snapshot. Otherwise the workbook says "Not included" in row 8 and checks the six figures only. The file name ends in `-map` and the mapping revision, for example `…-rev0-map1.xlsx`.

For Harbor Lane, Excel shows line 28 as 69,856,950 cents and Schedule L lines 15 and 28 as 410,250,807 cents.

To check carry-forward, import the same file again. Choose **Harbor Lane Supply Co. (test)** in the Company list and a later period end. The new snapshot opens with all 48 accounts already mapped.

## The tests behind it

Run them with `npm test` and `npm run test:e2e`.

- **Engine** (`packages/engine/test/form1120.test.ts`):
  - the catalogue against the printed form: every line in order, with key labels;
  - the suggestion for each of Harbor Lane's 48 accounts;
  - every Harbor Lane line against a mapping and figures worked out separately by hand;
  - blocking for unmapped accounts, wrong-kind accounts and failed checks;
  - 1,000 random books with random mappings: line 28 always equals the engine's taxable income, and Schedule L always balances.
- **Database** (`packages/db/test/mapping.test.ts`):
  - revisions, idempotent retries and conflicts;
  - validation against the catalogue;
  - carry-forward;
  - the history is append-only and in order, even for the schema owner;
  - tenant isolation.
- **API:** roles, `If-Match` and `Idempotency-Key`, conflicts, agent attribution, the form and its trace, and cross-tenant 404s.
- **Reconciliation workbook** (`packages/web/test/reconcile.test.ts`), calculated by a small evaluator that does what Excel does (including `SUMIF`):
  - Harbor Lane: all 73 form lines MATCH, with line 28 and both Schedule L totals checked;
  - a line one cent off shows DIFFERENT, and the verdict asks for a check;
  - the form is left out when it is incomplete, unverified or from another revision;
  - 300 random books with random mappings: every form line matches the engine;
  - each line counts debits or credits the way the engine does.
- **Browser** (`packages/web/e2e/form.test.ts`):
  - Harbor Lane from file to form, with every key line checked, then the downloaded workbook calculated to ALL MATCH;
  - a conflict between two tabs;
  - carry-forward to the next period;
  - contrast in light and dark;
  - phones at 375 and 320 px.

## Still to do in Phase 1

- Adjustments as workpapers with attachments, and real Schedule M-1 lines in place of the three fixed bridge lines.
- Many entities and periods per company in one view, and a year-over-year comparison of the mapping.
- A real, anonymized trial balance mapped completely: the Phase 1 "done when".
