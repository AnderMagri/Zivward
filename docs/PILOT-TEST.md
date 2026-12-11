# Pilot walkthrough: compare a rule change and verify the numbers

1. Open `ledgerfast/index.html`, then **Open Atlas sample**.
2. In **Tax rules & sources**, select **Compare a proposed rule**. Use the desktop viewport to create and edit a test copy.
3. Confirm the same $11,250,000 illustrative taxable income appears in both columns. On a calculator, multiply by 0.21, then by 0.23. The results should be $2,362,500 and $2,587,500, a $225,000 increase. Nothing on the original workbench should change while previewing.
4. Choose **Apply to a test copy**. The copy should show 23% and $2,587,500. Then select **Return to original review** and verify 21% and $2,362,500.
5. Try a second case: on the original, apply the $1,900,000 depreciation deduction. The comparison should show $11,050,000 of illustrative taxable income, $2,320,500 at 21%, $2,541,500 at 23%, and a $221,000 increase. The same compare action can be used after opening a valid local CSV snapshot.

The 23% rate is fictional. The 21% baseline input references the [IRS Form 1120 instructions](https://www.irs.gov/instructions/i1120), but the demo is intentionally not a statutory calculation or return. The difference is calculated from current review data, not a hardcoded display. Test copies and local imports remain in this browser session. The source-check report is separate and cannot apply a change.
