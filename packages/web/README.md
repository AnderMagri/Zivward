# @zivward/web

The LedgeFast interface: Vite and React 19 over the HTTP API in `packages/api`. It imports trial balances and reviews them, keeping the prototype's one-screen layout with a trace behind every number.

## Run it

From the repository root:

```bash
npm run dev
```

This starts the API (http://127.0.0.1:8787) and this interface (http://127.0.0.1:5173). Open the interface: it starts as the one local user, with no login. Vite sends `/v1` requests to the API, so the browser talks to one origin. `PORT` changes the interface's port and `LEDGERFAST_API_PORT` the API's.

`npm run build` writes a static build to `dist/`. `npm run preview` serves that build and also forwards `/v1` to the API.

## The in-browser demo

`npm run build:demo` writes the demo to `dist-demo/`. It is a static site in which the API and PostgreSQL (PGlite) run in the page and keep their data in the browser. `npm run preview:demo` serves it and `npm run dev:demo` runs it with the dev server. In demo mode the app also shows:
- a notice under the header, with **Reset demo data**;
- **Use the Harbor Lane sample** on the import screen, and links to the files in `test-files/`.

The normal build leaves all of this out. See [the demo guide](../../docs/DEMO.md).

## Screens

- **Start.** No login during the accuracy test. The app takes the local user's token from `/dev/identities`, which only the Vite dev server answers: it reads `.data/dev-tokens.json`, written by the API's dev runner from `packages/api/demo-seed.ts`. Without the dev runner, the screen says how to start it. Single sign-on (OIDC/SAML) comes after the test.
- **Snapshots.** The firm's snapshots, newest period first, with their revision and whether the figures are verified.
- **Import** (`/import`). Choose a CSV or `.xlsx` trial balance; it is read in the browser by the engine's trial-balance reader (Excel files through the vendored SheetJS build, loaded only when needed). Then:
  - the screen lists every problem with its row, or every account with its debit or credit, the totals and the reader's notes;
  - the tester gives each untyped account a type, chooses a company already here or names a new one, and enters the period end and the three book-to-tax amounts. Choosing an existing company carries its Form 1120 mapping forward;
  - a preview runs the engine and its recheck;
  - **Create snapshot** sends the book to the API, which computes the figures again.
- **Review** (`/snapshots/:id`):
  - headline figures: book income, taxable income and the illustrative tax;
  - the book-to-tax bridge, where preparers and admins edit adjustments;
  - the calculation trail: recheck status, each step and the latest edit;
  - the append-only audit log, with the editor's name and any agent;
  - the audit replay (reviewers and admins);
  - the trial balance from the source rows, with each account's debit or credit;
  - **Download reconciliation (Excel)**: a workbook in which Excel recomputes every figure from the accounts and marks it MATCH or DIFFERENT. Once the Form 1120 is ready, every form line too. See [the accuracy test guide](../../docs/ACCURACY-TEST.md).
  - the Form 1120 mapping status, with a link to the mapping.
- **Form 1120** (`/snapshots/:id/form`):
  - the status: blocked, with what blocks it, or ready, with the three checks and any lines for review;
  - the mapping: a form line for each account, offering only the lines that take its kind, with the suggested line. **Use suggestions** fills the accounts without a line. **Save mapping** sends the changes with the mapping revision and an idempotency key. A conflict keeps the unsaved choices and offers to load the latest mapping. Viewers and reviewers read it only;
  - the form, once ready: page 1, Schedule L and Schedule M-2, each line with its accounts and adjustments, and the reconciliation workbook with every line. See [the Form 1120 mapping guide](../../docs/FORM-1120-MAPPING.md).

## How it behaves

- **Figures are withheld** unless the server reports them verified (an independent recheck of the same revision). The screen then shows "Withheld" instead of a number.
- **Edits need the current revision.** Each edit sends `If-Match` with the revision on screen and an `Idempotency-Key`. A retry of the same amount at the same revision reuses the key, so a dropped connection never applies a change twice. If someone else changed the snapshot first, the edit is refused (409) and the screen offers to load the latest figures. The typed amount is kept.
- **Amounts** are parsed by the engine's own `parseUSD`: commas, `$`, a minus or `−` sign, and at most two decimals. The server receives integer-cent strings.
- **Reset data.** If the server stops accepting the saved token (the local data was reset), the app says so and continues as the local user after one click.
- **Unsaved amounts.** Closing or reloading the tab with a typed, unsaved amount asks first.
- **Accessibility.**
  - Every text element meets WCAG AA contrast, checked in the browser in light and dark.
  - On phones the tax figure comes first; text is at least 12 px and touch targets at least 44 px.
  - Saves are announced in a live region.
  - Focus moves to the page heading after navigation and back to the Edit button after an edit.
  - Motion is reduced when the system asks for it.

## Files

- `src/api.ts`: response types and `request()` (bearer token, no caching, the server's error message on failure).
- `src/session.tsx`: the local session and `useApi`, a small fetch hook that cancels stale requests.
- `src/routes.ts` and `src/router.tsx`: path matching and links (no router library).
- `src/format.ts`: amounts, rates, dates and the check state. It is pure, so Node tests it directly.
- `src/mapping.ts`: unsaved mapping choices, suggestions and the line lists per kind of account. Also pure.
- `src/sheet.ts`: from a chosen file to the reader's cell grid; checks an `.xlsx` container (no macros, no encryption, size limits) before SheetJS opens it.
- `src/reconcile.ts`: the reconciliation workbook (cells and formulas), with the Form 1120 lines when the form is ready; pure apart from the SheetJS writer passed in.
- `src/Download.tsx`: the download button on the review and form screens.
- `src/mode.ts`: `DEMO`, true only in the demo build.
- `src/demo/`: the demo only.
  - `backend.ts`: PGlite in IndexedDB, the migrations, the seed and the in-page API.
  - `DemoBoot.tsx`: the start screen while the database starts, or while another tab has it.
  - `DemoNote.tsx`: the notice and the reset.
  - `store.ts`: deleting the demo data.
  - `sample.ts`: the Harbor Lane sample and its details.
- `src/App.tsx`, `src/Start.tsx`, `src/SnapshotList.tsx`, `src/Import.tsx`, `src/Review.tsx`, `src/Bridge.tsx`, `src/Form1120.tsx`: the screens.
- `src/styles.css`: the prototype's design tokens and layout, ported.

## Tests

`npm test` runs in Node:
- the formatting, role, check-state and route tests;
- the mapping helpers;
- the reconciliation tests: the workbook calculated as Excel would, for Atlas and 500 random books; the Form 1120 lines for Harbor Lane and 300 random books with random mappings;
- the Excel reader on the Atlas workbook.

`npm run test:e2e` runs the browser tests (`e2e/`) in headless Chromium through Playwright. They test the production build (`vite build`, then `vite preview`) against an in-process API on an in-memory database seeded with the local test firm (`e2e/harness.ts`).

`review.test.ts` covers:
- opening without a login, and the start screen when the dev runner is missing (the build itself serves no token);
- an edit: figures, recheck, audit log, announcement and focus;
- invalid and unchanged amounts;
- an edit made in another tab, then loading the latest figures and saving;
- the audit replay;
- a reset of the local data, and an unknown snapshot;
- WCAG AA contrast in light and dark;
- the phone layout at 375 and 320 px.

`form.test.ts` covers, with the Harbor Lane sample:
- an unmapped company blocked, then all 48 accounts mapped with the suggestions, and every key line of the form equal to the hand-computed value, with the trace of line 20;
- the downloaded workbook with all 73 form lines calculated to MATCH and ALL MATCH;
- a stale save in a second tab: the conflict, the choices kept, and the save after loading the latest mapping;
- the next period of the same company starting fully mapped;
- contrast in light and dark, and phones at 375 and 320 px.

`demo.test.ts` builds the demo (`vite build --mode demo`) and covers:
- no API request leaving the page;
- the Harbor Lane sample from one click to the form and an ALL MATCH workbook;
- the data kept across a reload;
- a second tab waiting for the first;
- the reset;
- contrast, and the notice on a phone.

`import.test.ts` covers:
- a CSV with cents in every line, from file to saved snapshot, every figure equal to the hand-computed value;
- the downloaded reconciliation workbook calculated to ALL MATCH;
- the Atlas `.xlsx` workbook;
- refused files (unbalanced, three decimals, activity report, wrong total row, `.xls`, not a workbook), with nothing saved;
- the import screen on phones.

Install Chromium once with `npx playwright install chromium`, or set `CHROMIUM_PATH` to an installed Chrome. CI runs these tests on every change. They are headless only: not a real phone, screen reader or network.

## Not yet

- Single sign-on (after the accuracy test).
- A Content Security Policy for the static builds. The demo's `vercel.json` sets the other security headers.
- Paging past 200 snapshots: the list says when it is truncated.
