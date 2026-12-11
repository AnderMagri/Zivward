# Test files: Harbor Lane Supply Co. (test)

These files are made up for testing. Harbor Lane Supply Co. is a fictional distributor, and its trial balance as of 31 December 2025 has 48 accounts. Every expected figure below was worked out in whole cents, separately from LedgeFast's own code. The arithmetic is shown so you can check it by hand.

| File | What it is | Expected result |
| --- | --- | --- |
| `Harbor-Lane-Supply-TB-2025.csv` | The trial balance as an accounting-software CSV export. It has title rows, a header on row 5 and a TOTAL row. | 48 accounts read |
| `Harbor-Lane-Supply-TB-2025.xlsx` | The same books as an Excel workbook. Amounts are stored as numbers, and the TOTAL row uses SUM formulas. | Same figures as the CSV |
| `refuse-1-unbalanced.csv` | Rent is one cent too high, and there is no total row. | Refused |
| `refuse-2-three-decimals.csv` | Utilities is written as 38,915.425. | Refused |
| `refuse-3-wrong-total.csv` | The TOTAL row is $1.00 higher than the accounts add up to. | Refused |

## 1. Import the CSV

Start the app with `npm run dev`, open http://127.0.0.1:5173, choose **Import a trial balance** and pick `Harbor-Lane-Supply-TB-2025.csv`.

**Check against the file:**
- **Accounts:** the screen says "48 accounts read".
- **Totals:** total debits $12,505,494.25, total credits $12,505,494.25, difference $0.
- **Note:** "The file's own total row (row 54) agrees with the account rows to the cent."
- **Types:** every account already has a type from the file's Type column, so there is nothing to choose.

**Spot-check these accounts in the table.** They are contra accounts, recorded on the opposite side to the usual one:

| Account | Type | Debit | Credit |
| --- | --- | --- | --- |
| 4010 Sales returns and allowances | Revenue | $96,418.27 | |
| 4020 Sales discounts | Revenue | $41,207.93 | |
| 5010 Purchase discounts | Expense | | $52,869.04 |
| 1590 Accumulated depreciation | Balance sheet | | $402,118.66 |

## 2. Enter the details

| Field | Enter | Why |
| --- | --- | --- |
| Company name | Harbor Lane Supply Co. (test) | |
| Period end | 2025-12-31 | |
| Book depreciation added back | 152,182.33 | 6300 depreciation $143,782.33 + 6310 amortization $8,400.00. The screen lists both accounts. |
| Tax depreciation deducted | 219,806.37 | Tax depreciation $211,406.37 + tax amortization $8,400.00 (assumed for this test) |
| Nondeductible expenses added back | 11,771.19 | Half of 6410 meals ($18,642.38 ÷ 2 = $9,321.19) + 6900 penalties $2,450.00 |

## 3. Expected figures

| Figure | Expected |
| --- | --- |
| Revenue | **$8,355,803.09** |
| Expenses | **$7,601,380.74** |
| Book income | **$754,422.35** |
| Net adjustments | **−$55,852.85** |
| Taxable income | **$698,569.50** |
| Illustrative federal tax (21%) | **$146,699.60** |

The preview also says "The independent recheck matched these figures." Choose **Create snapshot**: the saved snapshot must show the same six figures.

### The arithmetic

**Revenue:** income accounts net to the credit side, other income added.
- Income credits: $8,412,736.48 product sales + $63,880.15 freight billed = $8,476,616.63.
- Income debits (contra): $96,418.27 returns + $41,207.93 discounts = $137,626.20.
- Other income: $4,312.66 interest + $12,500.00 gain on sale = $16,812.66.
- Revenue = $8,476,616.63 − $137,626.20 + $16,812.66 = **$8,355,803.09**.

**Expenses:** debit side net.
- Cost of goods sold: $5,456,598.45 debits − $52,869.04 purchase discounts = $5,403,729.41.
- Operating expenses: 18 accounts, 6000 to 6900, total $2,150,332.69.
- Interest expense: $47,318.64.
- Expenses = $5,403,729.41 + $2,150,332.69 + $47,318.64 = **$7,601,380.74**.

**Book income:** $8,355,803.09 − $7,601,380.74 = **$754,422.35**.

**Net adjustments:** $152,182.33 − $219,806.37 + $11,771.19 = **−$55,852.85**.

**Taxable income:** $754,422.35 − $55,852.85 = **$698,569.50**.

**Tax:** $698,569.50 × 21% = $146,699.595. That is exactly half a cent, so it rounds up to **$146,699.60**. This case checks the rounding rule: a tool that drops the half cent shows $146,699.59.

Balance-sheet accounts never enter book income. Retained earnings ($1,656,892.89 credit) is the figure that makes the books balance.

## 4. Check in Excel

On the saved snapshot, in **Trial balance**, choose **Download reconciliation (Excel)** and open the file in Excel.
- Cell B7 says **YES**: Excel calculated the file.
- Every figure row says **MATCH**.
- "Debits minus credits" says **BALANCED**.
- The last line says **ALL MATCH**.

If any row says DIFFERENT, or B7 still says NOT CALCULATED after Excel has calculated, send that file back.

## 5. Import the Excel file

Import `Harbor-Lane-Supply-TB-2025.xlsx` and enter the same details. You should see exactly the same totals and figures, plus one more note: "Amounts in these rows are Excel formulas; the results saved in the file were used: 54." Row 54 is the TOTAL row.

## 6. Map to Form 1120

On the saved snapshot, **Federal form mapping** says "0 of 48 accounts have a line". Choose **Map accounts**, then **Use suggestions (48)**, then **Save mapping (48 changes)**. The status changes to **Ready to review** with three passing checks, and the form shows:

| Line | Expected |
| --- | --- |
| Page 1, line 1a | $8,476,616.63 (product sales and freight billed) |
| Line 1b | $137,626.20 (returns and discounts) |
| Line 2 | $5,403,729.41 |
| Line 11 | $2,952,073.68 |
| Line 20 | $211,406.37 ($143,782.33 book depreciation − $152,182.33 added back + $219,806.37 tax depreciation) |
| Line 26 | $275,002.65 (ten accounts, $286,773.84, less $11,771.19 nondeductible) |
| Line 27 | $2,253,504.18 |
| **Line 28** | **$698,569.50**, equal to taxable income |
| Schedule L, lines 15 and 28 | $4,102,508.07 each |
| Schedule M-2, line 2 | $754,422.35 (book income) |
| Schedule M-2, line 8, and Schedule L, line 25 | $2,261,315.24 ($1,656,892.89 + $754,422.35 − $150,000 dividends) |

Choose **Download reconciliation (Excel)** beside the form and open the file in Excel. Column G shows each account's form line. The third table recomputes all 73 form lines: every row says **MATCH**, "Line 28 equals taxable income" says **MATCH**, "Schedule L balances" says **BALANCED**, and the last line says **ALL MATCH**.

Then import the CSV again, choose **Harbor Lane Supply Co. (test)** in the Company list and a later period end. Its Form 1120 mapping opens with all 48 accounts already mapped. See [the Form 1120 mapping guide](../docs/FORM-1120-MAPPING.md).

## 7. Files that must be refused

Each one must stop at "The file cannot be imported yet", and no snapshot may be created.

| File | Expected message |
| --- | --- |
| `refuse-1-unbalanced.csv` | The trial balance does not balance: debits $12,505,494.26, credits $12,505,494.25, a difference of $0.01. |
| `refuse-2-three-decimals.csv` | Row 37, column D (38,915.425) has more than two decimal places. |
| `refuse-3-wrong-total.csv` | The file's total row (row 54) shows debits $12,505,495.25 and credits $12,505,495.25, but the account rows add up to $12,505,494.25 and $12,505,494.25. |
