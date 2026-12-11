# Import a trial balance from a full Excel workbook

1. Open LedgeFast on desktop, then **Choose Excel or CSV** and select `ledgerfast/Atlas-Sample.xlsx` (also downloadable from the app).
2. Confirm **Trial Balance**, header row **4**, and the four mapped columns. Set the last account row before any aggregate totals or footnotes.
3. Click **Preview selected rows**. The included sample has 18 accounts, with **$101,100,000** each in debits and credits. Account lines display their worksheet row.
4. Confirm the company, period end and accounting basis, and enter the three required book-to-tax inputs: book depreciation added back, tax depreciation deducted and nondeductible expenses added back (Atlas: **$1,400,000**, **$1,700,000** and **$150,000**; use 0 if none). Open the reviewed snapshot. Book pretax income should be **$11,400,000** and illustrative tax **$2,362,500**, the same as the bundled sample. Without the add-back, book depreciation would be deducted twice, so the snapshot will not open until all three inputs are entered.

The app accepts non-macro .xlsx files up to 8 MiB with at most 1,000 summarized account rows per import. Each import selects one trial-balance sheet; supporting worksheets are available to select, not silently combined. Formula cells use a saved value, if present, and will be flagged; the app does not evaluate formulas, follow external data connections, or verify whether formula logic is correct. An unsaved formula result or Excel error stops the import, and unbalanced/unmapped data cannot be accepted. Data remains in the browser session; no remote storage or AI is connected.

The pinned, locally bundled SheetJS Community Edition parser is version 0.20.3. See the [official standalone release docs](https://docs.sheetjs.com/docs/getting-started/installation/standalone/) and vendor license. The script hash (SHA-256) is `0cb353f830d7288385492c83d277b058ddeac664ca51cf1393aa1fd3e2b70939`.
