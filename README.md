# Zivward / LedgeFast

LedgeFast is the working name for Zivward’s U.S. corporate tax review prototype.

Zivward is a standalone, synthetic design and performance prototype, **not tax or filing software**. Atlas Auto Parts is fictional: one U.S. C corporation with a Florida headquarters and ten distributor markets in other states (11 reporting regions), 18 accounts and $72 million in annual revenue. The regions are not separate legal entities. The state sandbox uses them for a hypothetical receipts example only; it is not a nexus, apportionment or filing determination.

## Status: what this prototype is and is not

- **Is:** an exact integer-cent book-to-tax bridge (three adjustments, one flat demo rate), an independent recheck of every displayed federal figure, trial-balance import from CSV/XLSX, in-session snapshots, a rule-change comparison and an illustrative 11-state sandbox.
- **Is not:** a tax return, a provision, a rules engine, a multi-user system or an audit record. There are no real tax rules, forms, e-filing, entity hierarchy, consolidation, NOLs, credits, apportionment, persistence, sign-off or access control. Do not use its figures for filing or advice.

## Test with your own books

The accuracy test runs on the production stack (`packages/`), on one computer, with one local user and no login. Run `npm install`, then `npm run dev`, and open http://127.0.0.1:5173. Choose **Import a trial balance** to import a CSV or Excel trial balance. Every amount is read exactly to the cent; anything that cannot be read exactly is refused with its row. On the saved snapshot, **Download reconciliation (Excel)** gives a workbook in which Excel recomputes every figure and marks each one MATCH or DIFFERENT. See [the accuracy test guide](docs/ACCURACY-TEST.md) for the steps, the checks and the tests behind them.

Phase 1 adds the federal Form 1120 (2025). On a saved snapshot, **Map accounts** opens the mapping:
- each account goes to a line of page 1 (lines 1a–28), Schedule L or Schedule M-2;
- the form shows each line's total and the accounts behind it once every account is mapped and three checks pass;
- the mapping is kept for the company and carries to its next period.

See [the Form 1120 mapping guide](docs/FORM-1120-MAPPING.md). [`test-files/`](test-files/README.md) has a sample trial balance with every expected figure worked out by hand.

## Try the demo in a browser

The same app also runs as a static website, for example on Vercel. The API and PostgreSQL run inside the visitor's browser, and the data stays in that browser. There is no login. A **Use the Harbor Lane sample** button imports the sample in one click, and a plain-language guide page at `/guide` explains what the test does and what each production wave adds. Run `npm run build:demo` to build it. See [the demo guide](docs/DEMO.md) for the limits and how to publish it.

## Open the prototype

Open [ledgerfast/index.html](ledgerfast/index.html) in a modern browser. No server, npm install, internet or sign-in is needed.

- **Open Atlas sample** goes straight to the reviewed example. The field shows the applied deduction ($1,700,000). Enter **1,900,000** and choose **Apply change** to see the edited scenario.
- **Choose Excel or CSV** accepts an `.xlsx` workbook or an exported CSV. Use **Excel sample** to try the bundled multi-sheet Atlas workbook. Select the worksheet, confirm the header/end row and four mapped columns, and preview your account rows. Direct accounting connections are not included. Use de-identified or synthetic data only.
- **Workbook values:** imported formula cells use Excel’s saved values and need explicit acknowledgment before opening the snapshot. A missing saved result or an Excel error blocks the import. No formulas, macros or external data connections are executed.
- Confirm the company, period end and basis, label the books preliminary/closed/adjusted, and check the account categories. **Enter the three book-to-tax inputs** (book depreciation added back, tax depreciation deducted, nondeductible expenses added back; use 0 if none). They are required, because book depreciation is already deducted in book income: without the add-back, depreciation would be deducted twice. The app points out expense accounts named depreciation as a hint. Importing the Atlas CSV or workbook with $1,400,000 / $1,700,000 / $150,000 gives exactly the sample’s figures.
- A later export for the same company, period and basis keeps a separate snapshot, counts accounts added, removed or changed (and changed bridge inputs), and leaves the previous snapshot in the session. This is an in-memory prototype, not a durable audit record or sign-off system.
- Switch Light/Dark in the header. The narrow phone layout is read-only and shows the figures first; for an imported review use desktop. Nothing synchronizes across devices, so a phone opened separately shows the bundled baseline, not edits made elsewhere. Export report produces a local deterministic Markdown summary, not an AI-written narrative.

## How figures are checked

Every federal figure on screen is produced by a fast incremental path and reproduced by a **separately written recalculation** (`engine.js`, `recheck`) that shares no arithmetic helpers with it. For books up to 50,000 source rows the recheck finishes before anything is painted. Larger books show the figures dimmed as “Rechecking…” until it completes, and a newer edit cancels an older recheck. If the recheck ever disagrees, the figures, the trail, the state sandbox and the exported report are **withheld**, not shown. The recheck proves the two implementations agree; hand-computed fixtures in the tests check that the agreed answer is the intended one. The state sandbox formulas are not covered by the recheck.

## Tax rules and sources

Open **Atlas sample → Tax rules & sources**. The panel separates the installed demo calculation, whether a practitioner reviewed those rules, and the last source check. The bundled example JSON is explicitly simulated. Loading a checker report never updates the rate, the calculation or an earlier review. No notifications or recurring jobs are active.

See [the tax rules notes](docs/TAX-RULES.md) for the monitoring workflow and official sources. The app runs offline; hosted deployment and server-side workbook storage are not enabled.

## Test a proposed rule change

Open the Atlas sample and choose **Compare a proposed rule** under **Tax rules & sources**. Compare 21% with a fictional 23% rate on identical inputs. Previewing has no effect on the original. Apply to a test copy from desktop and return to the original to confirm it was not changed. See [the pilot walkthrough](docs/PILOT-TEST.md) for the expected outcome and a second test case.

## Multi-state Atlas example

Atlas has its headquarters in Florida and ten distributor markets outside Florida. Open the Atlas sample → **State tax sandbox** → **See the 11 state calculations**. It shows how receipts, an apportioned-income proxy and a margin proxy can produce different bases. The official source links are references; the workbook and UI are synthetic and the state rates, allowances and margins are hypothetical. The “sum of modeled amounts” adds different tax types together and is not tax due. See [the 50-state reference](docs/STATE-TAX-REFERENCE.md) and [the Atlas walkthrough](docs/MULTISTATE-ATLAS.md). The Excel sample has a separate **State Receipts** reference tab; it does not import automatically or create state exposure for uploaded books.

## Expected numbers

| USD | Baseline | Edited |
| --- | ---: | ---: |
| Trial balance, each side | 101,100,000 | 101,100,000 |
| Book pretax income | 11,400,000 | 11,400,000 |
| Assumed tax depreciation deduction | 1,700,000 | 1,900,000 |
| Demonstration taxable income | 11,250,000 | 11,050,000 |
| Illustrative tax at an assumed 21% | 2,362,500 | 2,320,500 |
| Sum of modeled state amounts (not tax due) | 604,718 | 595,238 |

Assumed inputs also include a $1.4M book depreciation add-back and $150,000 of nondeductible expenses. Tax is rounded half up to the cent after a $0 floor: a $1,700,000.50 deduction gives $11,249,999.50 taxable and $2,362,499.90 tax; a $100,000,000 deduction gives −$87,050,000 taxable and $0 tax (no NOL is modeled). This is a simple book-to-tax bridge with a 21% demonstration rate, not a U.S. tax-law model.

## Repository layout

- `docs/`: pilot, product, multistate and review notes, and [the roadmap](docs/ROADMAP.md) to a professional tool.
- `ledgerfast/`: the browser prototype, synthetic data and tests. Dependency-free; it stays as the reference demo.
- `packages/engine/`: the production calculation engine in TypeScript, with `bigint` cents, the independent recheck, revisions, the exact trial-balance reader, the Form 1120 lines and mapping, and the accuracy tests. See [its README](packages/engine/README.md).
- `packages/db/`: PostgreSQL schema, migrations and tenant-scoped data access. Tenant isolation is enforced by the database (forced row-level security); history is append-only; an audit replay rebuilds every revision. See [its README](packages/db/README.md).
- `packages/api/`: the HTTP API over the engine and database, with revision checks, idempotent edits and roles. The request handler does not depend on Node, so the in-browser demo uses it too. See [its README](packages/api/README.md).
- `packages/web/`: the review interface (Vite and React 19) over the API: trial-balance import, snapshot list, bridge, calculation trail, audit log, replay, trial balance, the reconciliation workbook, and the Form 1120 mapping and form. See [its README](packages/web/README.md).
- `test-files/`: the Harbor Lane sample trial balance (CSV and Excel), files that must be refused, and the expected figures and form lines.

Production work (Phase 0) needs Node.js 22.18 or later. From the repository root:

```bash
npm install
```

```bash
npm test
```

```bash
npm run typecheck
```

To try the production stack locally:

```bash
npm run dev
```

This starts the API on PGlite with the Atlas sample and the review interface. Open http://127.0.0.1:5173: there is no login, just one local user. Ctrl+C stops both.

The browser tests need Chromium. Install it with `npx playwright install chromium`, or set `CHROMIUM_PATH` to an installed Chrome. Then run:

```bash
npm run test:e2e
```

CI ([`.github/workflows/ci.yml`](.github/workflows/ci.yml)) runs on every push to `main` and every pull request:
- the type check, all unit tests, the prototype tests, the build and the demo build, on Node 22.18 and 24;
- the database and API tests on PostgreSQL 18 and 19, only when started by hand (Actions → CI → Run workflow) until multi-company use is needed;
- both sets of browser tests.

The engine benchmark is reported in the run summary.

The engine, database layer and API have no third-party runtime dependencies. The review interface depends on React and React DOM. Everything else `npm install` adds is a development tool:
- TypeScript, Vite, and Node and React type definitions;
- PGlite (PostgreSQL in WebAssembly, for tests and local development). The in-browser demo also ships it to the browser;
- node-postgres (for the tests on a real server);
- Playwright (for the browser tests). `npm run build` builds the interface into `packages/web/dist`; `npm run test:prototype` runs the prototype suite.

## Source files (`ledgerfast/`)

- `index.html`: interface markup and layout structure.
- `styles.css`: all source CSS, including themes, responsive and read-only presentation. No inline styles.
- `app.js`: UI actions, recheck status and withholding, trace and report.
- `engine.js`: integer-cent calculations, the incremental edit path, the independent recheck and the shared money formatter.
- `data.js`: synthetic accounts, region allocations and expanded detail generator.
- `state-model.js`: the hypothetical Atlas 11-state sandbox.
- `intake.js`, `workbook.js`, `importer.js`: intake (including the required book-to-tax inputs), native workbook mapping and CSV parsing.
- `scenario.js`, `rule-status.js`, `rules-check.cjs`: rule-change comparison, source-check status and the optional source checker.
- `Atlas-Sample.xlsx` (built by `workbook-fixture.cjs`) and `Atlas-Trial-Balance.csv`: sample workbook and CSV template.
- `vendor/`: offline SheetJS Community Edition 0.20.3 (Apache 2.0); pinned script and license are included.
- Tests: `test.cjs` (engine units), `data-test.cjs` (exact fixtures), `ui-test.cjs`, `intake-test.cjs`, `scenario-test.cjs`, `state-ui-test.cjs` (real scripts on a stub DOM), `import-test.cjs`, `workbook-test.cjs`, `rule-status-test.cjs`, `rules-check-test.cjs`, `state-model-test.cjs`, plus:
  - `paths-test.cjs`: the same books and inputs give identical figures from the sample, CSV, XLSX and a CSV with a contra-revenue account, including half-cent rounding and a loss.
  - `verifier-test.cjs`: six injected engine defects must each be caught by the in-app recheck; stale rechecks are dropped; a failed recheck withholds every figure.
- `benchmark.cjs`: core-engine benchmark that reports the edit, the independent recheck and setup separately.
- `browser-test.cjs`: optional real-browser checks: desktop flows, imports, WCAG contrast in light and dark, phone layout at 390/360/320 px (figures on the first screen, 44 px touch targets, 12 px minimum text) and keystroke-to-next-frame latency.

Docs: [AGENT-BOUNDARY.md](docs/AGENT-BOUNDARY.md) (AI and MCP proposal, not a live integration), [REVIEW.md](docs/REVIEW.md) (architecture, review findings, production plan), [PILOT-TEST.md](docs/PILOT-TEST.md), [EXCEL-IMPORT.md](docs/EXCEL-IMPORT.md), [NEXT-PILOT.md](docs/NEXT-PILOT.md), [TAX-RULES.md](docs/TAX-RULES.md), [MULTISTATE-ATLAS.md](docs/MULTISTATE-ATLAS.md), [STATE-TAX-REFERENCE.md](docs/STATE-TAX-REFERENCE.md).

## Run verification

With Node.js 20 or later, from the `ledgerfast` directory:

```bash
node --test test.cjs data-test.cjs ui-test.cjs import-test.cjs intake-test.cjs rule-status-test.cjs rules-check-test.cjs scenario-test.cjs workbook-test.cjs state-model-test.cjs state-ui-test.cjs paths-test.cjs verifier-test.cjs
```

```bash
node benchmark.cjs
```

Optional real-browser validation (requires Playwright and Chromium; install only in a disposable review copy):

```bash
npm install --no-save playwright
```

```bash
npx playwright install chromium
```

```bash
node browser-test.cjs
```

Set `CHROMIUM_PATH` to use an installed Chrome or Chromium instead. The prototype itself is dependency-free. The latency figure is measured from a real keystroke to the next frame in headless Chromium: a proxy, not a paint timestamp, a real device or a networked system.
