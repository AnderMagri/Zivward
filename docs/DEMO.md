# The in-browser demo

The demo is LedgeFast as a static website. It needs no server, database or login, so a static host such as Vercel can serve it.

Everything runs in the visitor's browser:
- the review interface;
- the API request handler, the same code the server uses (`packages/api/src/handler.ts`);
- PostgreSQL itself, as PGlite (PostgreSQL compiled to WebAssembly), with the same migrations, tenant isolation and audit log.

The data is kept in that browser's IndexedDB. Nothing the visitor imports is sent anywhere.

## What a visitor sees

- A **Demo** notice under the header: everything runs in this browser and the data stays there. It has a **Reset demo data** button, which asks before deleting.
- The snapshot list with the Atlas sample, as in the local test.
- On **Import a trial balance**, a **Use the Harbor Lane sample** button. It loads `test-files/Harbor-Lane-Supply-TB-2025.csv` and fills in the company, period end and the three book-to-tax amounts from [its answer key](../test-files/README.md). The visitor checks the preview and chooses **Create snapshot**.
- Links to download the sample as CSV or Excel, and the three files that must be refused. The visitor can then choose them like their own files.
- A link in the notice, **What this test does**, to the guide at `/guide`. It is the page to send to someone: a plain-language explanation of what the test checks, a statement that only the engine is built and the screens are a test shell, a five-minute walkthrough and the waves still to come. Its source is `packages/web/guide/index.html`; keep its waves in step with [the roadmap](ROADMAP.md).
- The rest is the normal app:
  - the review screen;
  - the Form 1120 mapping and form;
  - the reconciliation workbook, in which Excel recomputes every figure.

## Limits

- **One browser.** The data stays in the browser where it was entered. Another browser, another device or a private window starts empty. Clearing the site's data deletes it.
- **One tab at a time.** Two tabs writing one copy of the data would overwrite each other. A second tab shows a message and opens by itself once the first tab closes.
- **First visit.** The browser downloads about 16 MB, most of it PostgreSQL. The download is smaller when the host compresses it. The first start then creates the database, which takes a few seconds.
- **No backup and no sharing.** It is for looking at the product, not for keeping work.
- **No sign-in.** The demo has one local user, like the local test. The API still checks the user's role on every request.

## Try it locally

From the repository root:

```bash
npm run build:demo
```

```bash
npm run preview:demo --workspace @zivward/web
```

Open http://127.0.0.1:4173. `npm run dev:demo` runs the same demo with Vite's dev server instead.

## Publish it on Vercel

[`vercel.json`](../vercel.json) at the repository root has the settings:
- install with `npm ci`;
- build with `npm run build:demo`;
- serve `packages/web/dist-demo`;
- serve the guide at `/guide` (and `/guide/`);
- send every other path to `index.html`, so links such as `/snapshots/…` work on reload;
- cache the hashed files under `/assets/` for a year;
- ask search engines not to index the site (`X-Robots-Tag: noindex`).

To publish:
1. In Vercel, choose **Add New → Project** and import this GitHub repository.
2. Keep the root directory as the repository root. Vercel reads the build settings from `vercel.json`.
3. Choose **Deploy**.

Every push to `main` then publishes again. The site is public to anyone with its address. Vercel can restrict who sees it (**Settings → Deployment Protection**), depending on the plan.

## How it works

- **Build.** `vite build --mode demo` (`packages/web/vite.config.ts`) writes `dist-demo/`. In this mode, `src/main.tsx` loads `src/demo/DemoBoot.tsx` before the app. The normal build leaves all demo code out. The demo build has a second page, the guide (`packages/web/guide/index.html`), which uses the app's stylesheet and no script except the theme switch.
- **Database.** `src/demo/backend.ts` starts PGlite with `idb://ledgerfast-demo` (IndexedDB database `/pglite/ledgerfast-demo`). It runs `bootstrapRoles` and `migrate`, as the dev runner does. On the first visit it creates the local test firm with the Atlas sample (`packages/api/local-firm.ts`). The local user's identity is kept in the same database, so it survives a reload.
- **API.** The back end replaces `window.fetch` for `/v1/…` and `/dev/identities` on the site's own address. Those requests go to `handleRequest` in the page and never reach the network. All other requests go to the network as usual. The app's own code is the same as in the local test.
- **One tab.** A Web Lock (`navigator.locks`) named `ledgerfast-demo` is held for as long as the tab is open.
- **Reset.** `src/demo/store.ts` closes the database, deletes the IndexedDB database and reloads.
- **No Node in the browser.** The database package picks its hashing and migration loader by condition (`#crypto` and `#migrations` in `packages/db/package.json`):
  - Node uses `node:crypto` and reads the SQL files from disk;
  - the browser uses a SHA-256 written in TypeScript (`src/sha256.ts`) and SQL files bundled by Vite.

  A test checks that both SHA-256 versions give the same hashes.

## Tests

`packages/web/e2e/demo.test.ts` builds the demo and opens it in headless Chromium:
- it starts with the Atlas sample, and no request for `/v1` or `/dev/` leaves the page;
- the Harbor Lane sample imports in one click with the answer key's figures;
- the 48 accounts are mapped with the suggestions, and line 28 is $698,569.50;
- the reconciliation workbook calculates to ALL MATCH;
- the sample files can be downloaded;
- the data survives a reload;
- a second tab waits for the first and then opens;
- reset asks first, then deletes everything;
- contrast is checked in light and dark, and the notice fits a 375 px phone;
- the guide opens from the notice, says the screens are only a test shell, lists the eight waves with their status, links to files that download, passes the contrast check in both themes and fits a 375 px phone.

CI builds the demo on every change.
