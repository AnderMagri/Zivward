# @zivward/web

The LedgeFast review interface: Vite and React 19 over the HTTP API in `packages/api`. It keeps the prototype's one-screen layout, with a trace behind every number.

## Run it

From the repository root:

```bash
npm run dev
```

This starts the API (http://127.0.0.1:8787) and this interface (http://127.0.0.1:5173). Open the interface and choose a demo login. Vite sends `/v1` requests to the API, so the browser talks to one origin. `PORT` changes the interface's port and `LEDGERFAST_API_PORT` the API's.

`npm run build` writes a static build to `dist/`. `npm run preview` serves that build and also forwards `/v1` to the API.

## Screens

- **Sign in.** Development identities only: admin, preparer, reviewer and the `ledgerfast-mcp` agent. They come from `/dev/identities`, which only the Vite dev server answers (it reads `.data/dev-tokens.json`, written by the API's dev runner from `packages/api/demo-seed.ts`). A production build has no sign-in yet; single sign-on (OIDC/SAML) replaces this screen.
- **Snapshots.** The firm's snapshots, newest period first, with their revision and whether the figures are verified.
- **Review** (`/snapshots/:id`):
  - headline figures: book income, taxable income and the illustrative tax;
  - the book-to-tax bridge, where preparers and admins edit adjustments;
  - the calculation trail: recheck status, each step and the latest edit;
  - the append-only audit log, with the editor's name and any agent;
  - the audit replay (reviewers and admins);
  - the trial balance from the source rows.

## How it behaves

- **Figures are withheld** unless the server reports them verified (an independent recheck of the same revision). The screen then shows "Withheld" instead of a number.
- **Edits need the current revision.** Each edit sends `If-Match` with the revision on screen and an `Idempotency-Key`. A retry of the same amount at the same revision reuses the key, so a dropped connection never applies a change twice. If someone else changed the snapshot first, the edit is refused (409) and the screen offers to load the latest figures. The typed amount is kept.
- **Amounts** are parsed by the engine's own `parseUSD`: commas, `$`, a minus or `−` sign, and at most two decimals. The server receives integer-cent strings.
- **Expired session.** A 401 on any request returns to the sign-in screen with a notice.
- **Unsaved amounts.** Closing or reloading the tab with a typed, unsaved amount asks first.
- **Accessibility.**
  - Every text element meets WCAG AA contrast, checked in the browser in light and dark.
  - On phones the tax figure comes first; text is at least 12 px and touch targets at least 44 px.
  - Saves are announced in a live region.
  - Focus moves to the page heading after navigation and back to the Edit button after an edit.
  - Motion is reduced when the system asks for it.

## Files

- `src/api.ts`: response types and `request()` (bearer token, no caching, the server's error message on failure).
- `src/session.tsx`: the signed-in session and `useApi`, a small fetch hook that cancels stale requests.
- `src/routes.ts` and `src/router.tsx`: path matching and links (no router library).
- `src/format.ts`: amounts, rates, dates, role labels and the check state. It is pure, so Node tests it directly.
- `src/App.tsx`, `src/SignIn.tsx`, `src/SnapshotList.tsx`, `src/Review.tsx`, `src/Bridge.tsx`: the screens.
- `src/styles.css`: the prototype's design tokens and layout, ported.

## Tests

`npm test` runs the formatting, role, check-state and route tests in Node.

`npm run test:e2e` runs the browser tests (`e2e/`) in headless Chromium through Playwright. They test the production build (`vite build`, then `vite preview`) against an in-process API on an in-memory database seeded with the demo firm:

- the build serves no demo logins;
- a preparer's edit: figures, recheck, audit log, announcement and focus;
- invalid and unchanged amounts;
- a conflicting edit, then loading the latest figures and saving;
- a reviewer without Edit buttons, and the audit replay;
- the AI agent named in the header and the audit log;
- an expired session and an unknown snapshot;
- WCAG AA contrast in light and dark;
- the phone layout at 375 and 320 px.

Install Chromium once with `npx playwright install chromium`, or set `CHROMIUM_PATH` to an installed Chrome. CI runs these tests on every change. They are headless only: not a real phone, screen reader or network.

## Not yet

- Single sign-on.
- A Content Security Policy and other security headers for the static build.
- Paging past 200 snapshots: the list says when it is truncated.
