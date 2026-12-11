# @zivward/api

The LedgeFast HTTP API (Phase 0, and the Form 1120 mapping from Phase 1). Node's built-in `http` server; no web framework.

The requests are answered by `handleRequest` in `src/handler.ts`, which does not depend on Node. `src/server.ts` serves it over Node's `http` server (`createApi`). The in-browser demo calls it directly through `@zivward/api/browser`, which leaves out the development tokens (`src/auth.ts`, which need `node:crypto`). `local-firm.ts` creates the local test firm without Node; `demo-seed.ts` wraps it for the dev runner and the browser tests.

## Rules

- The tenant comes only from the caller's identity, never from the URL or body. Each request runs in one database transaction bound to that tenant, and the response is sent only after it commits.
- The user's role is read from the database on every request: **viewer** reads; **reviewer** reads and runs the audit replay; **preparer** and **admin** create companies and snapshots and edit.
- Money is integer cents in decimal strings (`"-190000000"`), never JSON numbers. Responses include both cents and display text.
- Every edit needs `If-Match: "<revision>"` (the revision you are editing) and an `Idempotency-Key`. A stale revision returns 409 with `currentRevision`; a retry with the same key returns the original outcome.
- Every response with figures includes `verified`. Clients must not present figures as final unless it is `true`.
- Errors are JSON `{ "error": { "code", "message" } }`. Internal details are never returned.

## Endpoints

| Method and path | Role | Purpose |
| --- | --- | --- |
| `GET /v1/health` | none | Engine and rules versions |
| `GET /v1/me` | any | The caller: display name, email, role, user or agent, agent name and firm name |
| `GET /v1/snapshots` | any | The tenant's snapshots with `verified`; `truncated` when more than 200 exist |
| `GET /v1/companies` | any | The tenant's companies, with how many snapshots each has and the latest period end |
| `POST /v1/companies` | preparer, admin | Create a company |
| `POST /v1/snapshots` | preparer, admin | Create a snapshot from accounts, ledger rows and adjustments |
| `GET /v1/snapshots/:id` | any | Company name, current figures, adjustments, recheck and `verified`; `ETag` is the revision |
| `POST /v1/snapshots/:id/edits` | preparer, admin | Change one adjustment (`{ "adjustmentId", "cents" }`) |
| `GET /v1/snapshots/:id/events` | any | The audit log, with each editor's display name (`actorName`) |
| `GET /v1/snapshots/:id/accounts` | any | Per-account totals of the ledger rows (trial balance) |
| `GET /v1/snapshots/:id/replay` | reviewer, admin | Rebuild every revision and report mismatches |
| `GET /v1/snapshots/:id/mapping` | any | Each account with its Form 1120 line, suggestion and who set it, and the lines an account can take; `ETag` is the company's mapping revision |
| `POST /v1/snapshots/:id/mapping` | preparer, admin | Change lines (`{ "changes": [{ "account", "line" }] }`, `line` null to clear). Needs `If-Match` with the mapping revision and `Idempotency-Key`. The reply gives the current `revision` and the `savedRevision` |
| `GET /v1/snapshots/:id/form` | any | Form 1120 lines with their sources, the checks and the unmapped accounts. Amounts are null unless every account is mapped and every check passes |

## Local development

```bash
npm run dev
```

From the repository root this starts the API and the review interface together; `npm run dev:api` starts only the API. It listens on `http://127.0.0.1:8787` (set `LEDGERFAST_API_PORT` to change it), with PostgreSQL in-process (PGlite) stored in `.data/pglite`. The first run creates the local test firm: one local user (an admin) and the Atlas sample, read from `ledgerfast/Atlas-Trial-Balance.csv` by the same trial-balance reader the import screen uses. It writes that user's development token to `.data/dev-tokens.json` (git-ignored). The web app picks the token up itself, so there is no login screen during the accuracy test. The API still checks roles on every request, and its tests still cover all of them. Development tokens work only when `LEDGERFAST_DEV_AUTH=1` (the dev runner sets it) and never with `NODE_ENV=production`; single sign-on replaces them.

## Tests

`npm test` runs 13 tests that call the server over HTTP: authentication, roles, cross-tenant 404s, revision and idempotency headers, money validation, agent attribution, who-am-I, error handling, and the form mapping and form.
