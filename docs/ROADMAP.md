# LedgeFast roadmap: from prototype to professional tax tool

Status: **Phase 1 started (December 2026).** Phase 0 is done apart from single sign-on, the recheck worker and the production database connection, which wait until after the accuracy test. Phase 1's first slice is done: Form 1120 lines, the account mapping per company and the form with its trace. Estimates are rough planning figures, not commitments.

A professional tax tool needs three things the prototype does not have:

1. **Tax content**: real forms and rules, written and signed off by CPAs, updated every tax year.
2. **Trust**: saved versions, review and sign-off, a permanent audit trail and security that buyers can audit.
3. **Filing**: IRS and state e-file.

Most of the work is tax content. The engineering base (exact cents, fast single-line updates, an independent recheck, AI kept out of the editing path) carries over.

## Decisions to make first

| Decision | Proposed default | Status |
| --- | --- | --- |
| First customer | U.S.-only C-corporation groups of about 1–50 entities. Not Fortune 500 at first: they need international, provision and 40+ states on day one. | Open |
| Version 1 scope | Federal Form 1120, including consolidated groups; states after that | Open |
| Tax content owners | At least one or two experienced corporate tax CPAs who own and sign off every rule | Open |
| E-file route | Partner with an existing authorized transmitter first, or apply to be an IRS e-file provider | Open |

## Phases

| Phase | What we build | Done when |
| --- | --- | --- |
| **0. Foundation** | TypeScript engine package; API server; PostgreSQL; login with single sign-on; separate data per customer; permanent audit log; saved versions | Two users at different companies edit at the same time without seeing each other’s data, and replaying the audit log reproduces every number |
| **1. Books and mapping** | Trial balances for many entities and periods; each account mapped to a tax line and carried forward; adjustments as workpapers with attachments | A real, anonymized trial balance maps completely, and unmapped accounts block the return |
| **2. Federal return** | A rules engine where each line declares its inputs, versioned by tax year. Form 1120 with Schedules C, J, K, L, M-1/M-3 and M-2 and the common forms (4562, 1125-A, 1125-E, 4797, Schedule D, 8990, 4626, 3800/6765, 7004, 1120-W). NOLs, carryforwards and limits | CPA-written test returns match to the dollar, and a pilot customer’s last filed return is reproduced exactly |
| **3. Consolidation** | Entity tree with ownership, Form 851, intercompany eliminations, a column per company | A group of 10+ entities matches the pilot’s filed return |
| **4. Review and output** | Preparer and reviewer roles, review notes, sign-off and lock, diagnostics, year-over-year comparison, IRS print PDFs | A reviewer traces any form line to its trial-balance rows and the rule that produced it |
| **5. E-file** | IRS MeF XML, IRS business-rule validation, the yearly IRS test (ATS), acknowledgements | Passes ATS for 1120 and 7004, then a first live filing |
| **6. States** | One state at a time, by pilot demand: nexus, apportionment, state modifications, combined or separate returns, state e-file | For each state: CPA test cases pass and a pilot’s filed return is reproduced |
| **7. Later** | Provision (ASC 740), fixed assets, international forms, Pillar 2, ERP connectors | — |

Rough size: about 5 engineers and 2 tax CPAs for 12–18 months to reach a federal consolidated 1120 with e-file (phases 0–5). Each state adds weeks to months.

## Alongside every phase

- **Yearly rule releases.** Tax law, IRS forms and e-file schemas change every year and are finalized late. Calendar-year returns are due April 15 (October 15 on extension). Plan a content release calendar.
- **Proof of accuracy.** Every rule cites the form and instruction line it implements and has CPA test cases. Pilots run in parallel with their current software for one full season before relying on LedgeFast.
- **Security.** SOC 2 Type II (the observation period takes months: start early), penetration tests, encryption, backups and recovery, and the IRS safeguards required of e-file providers.
- **Business and legal.** Terms with liability limits, errors-and-omissions insurance, filing-season support.
- **Speed claim.** Load test with thousands of concurrent users; each edit under 200 ms at p95, measured end to end. Compare with other products only after timing the same task in them.
- **Agent and MCP.** After phase 4, so agents work on reviewed, versioned figures and can only create drafts. See [AGENT-BOUNDARY.md](AGENT-BOUNDARY.md).

## Phase 0 checklist

- [x] `packages/engine`: TypeScript engine with integer-cent `bigint` money, the incremental edit path, the separately written recheck, versioned results, error codes and the engine tests ported from the prototype, plus a parity test against the prototype engine.
- [x] API server (`packages/api`, Node `http`, no framework): the engine is the only source of figures; `If-Match` revision checks and `Idempotency-Key` on every edit; money as integer-cent strings; roles read from the database on every request; responses sent only after the transaction commits; a `verified` flag on every figure set. Dev runner on PGlite (`npm run dev`).
- [x] PostgreSQL schema (`packages/db`): tenants, users, companies, snapshots, append-only edit events, results keyed by snapshot, rules and engine version plus an input hash, and separate recheck records. History can only be appended in order, even by a compromised application.
- [x] Tenant isolation with forced row-level security, a non-owner app role, the tenant set per transaction and composite tenant keys; tests try to read, write and point across tenants at the SQL level and through the API.
- [ ] Login with single sign-on (OIDC/SAML). Roles exist (admin, reviewer, preparer, viewer) and are enforced by the API; today only development tokens authenticate. Deferred until after the accuracy test, which runs locally with one user.
- [x] Audit-log replay: rebuilds every revision from source rows and events and compares every stored figure and fingerprint; tests show tampering is detected.
- [ ] Recheck run in a worker for large books; “verified” shown only when the verified version equals the displayed version.
- [x] React UI shell reusing the prototype’s one-screen layout and trace (`packages/web`, Vite and React 19): snapshot list, review workspace with the bridge, calculation trail, audit log, audit replay and trial balance; revision-checked, idempotent edits with a conflict path; figures withheld unless verified; WCAG AA contrast in both themes and a phone layout. Opens as one local user for the accuracy test; single sign-on comes after it.
- [x] Accuracy test version ([guide](ACCURACY-TEST.md)):
  - one local user, no login;
  - exact trial-balance import from CSV and Excel, refusing anything it cannot read to the cent;
  - hand-computed and randomised accuracy tests, including a comparison with the prototype's separate import path;
  - a reconciliation workbook in which Excel recomputes every figure;
  - browser tests from file to saved figures.
- [x] CI running type checks, tests and the benchmark on every change, including the database tests against a real PostgreSQL server (not only PGlite) with several connections, to exercise row locking under true concurrency. The workflow is in `.github/workflows/ci.yml`:
  - type check, unit tests, prototype tests and build on Node 22.18 and 24, with the benchmark reported;
  - database and API tests on PostgreSQL 18 and 19, including concurrent edits (manual only until multi-company use is needed);
  - browser tests of the review interface and the prototype.

  The first run on GitHub (11 December 2026, commit `df8fbff`) passed all five jobs.
- [ ] Production database connection and secrets handling; deployment target chosen. The node-postgres adapter (`@zivward/db/pg`) exists and CI uses it. Still to do: pool settings, TLS, credentials from a secret store and separate login roles for the owner and the app.

## Phase 1 checklist

- [x] Form 1120 (2025) line catalogue from the IRS form: page 1 lines 1a–28, Schedule L at the end of the year and Schedule M-2, with the source file's catalogue number and SHA-256 (`packages/engine/src/form1120.ts`).
- [x] Each account mapped to one line of the right kind, with a suggestion from its name and the file's account type. Federal income tax expense gets no suggestion.
- [x] The mapping kept per company as append-only, numbered revisions. Saves need `If-Match` and `Idempotency-Key`, and record the user or agent. The next period of the same company starts from it.
- [x] An unmapped account blocks the form. Three checks must pass before any amount is shown: book income, taxable income (line 28) and the Schedule L balance.
- [x] The form with the accounts and adjustments behind each line. Mapping and form screens; browser tests with the Harbor Lane sample. See [the guide](FORM-1120-MAPPING.md).
- [x] The form lines in the reconciliation workbook: Excel recomputes all 73 lines from the accounts (`SUMIF` on each account's line) and marks each MATCH or DIFFERENT.
- [x] An in-browser demo for a first look: a static site (Vercel) in which the API and PostgreSQL run in the visitor's browser, with the Harbor Lane sample in one click. See [the demo guide](DEMO.md).
- [ ] Adjustments as workpapers with attachments; real Schedule M-1 lines in place of the three fixed bridge lines.
- [ ] Many entities and periods per company in one view.
- [ ] A real, anonymized trial balance mapped completely (the Phase 1 "done when").

## What carries over from the prototype

The exact-cent engine, the independent recheck and their tests are the specification for the production engine. The one-screen layout with a trace behind every number is the design to keep. Browser-only storage, hard-coded adjustments and the flat 21% rate are replaced. The prototype in `ledgerfast/` stays as the reference demo until the React app replaces it.

## Agent skills by phase

What helps an AI coding agent on each phase. Checked December 2026 against the skills in this environment, the user's local collections and [Vercel's skills list](https://vercel.com/docs/agent-resources/skills). No skill anywhere covers PostgreSQL security, U.S. tax rules, IRS e-file or SOC 2: those need people (tax CPAs, a security auditor) and primary sources.

| Phase | Skills to use | Where they are |
| --- | --- | --- |
| 0 Foundation | `security-review` and `code-review` on every change touching auth, tenants or the database; `data:sql-queries` for SQL | Built into Claude Code / loaded here |
| UI (Phase 0 shell onward) | `vercel-react-best-practices`, `vercel-composition-patterns`, `web-design-guidelines`, `shadcn-ui`, `react-doctor`; `frontend-design`, `design-lore-industry` (fintech), `design-critique-lore` | Vercel set already in `~/.agents/skills` (not yet visible to Claude Code); design skills loaded here |
| 4 Review, Agent and MCP | `mcp-builder` for the connector; `ai-ux-lore` for trust and approval design; Vercel `ai-sdk` only if the AI SDK is chosen | Loaded here / Vercel list |
| Deployment | `deploy-to-vercel`, `vercel-cli` if Vercel hosts the UI; `workflow` for durable background jobs (rechecks, imports) | `~/.agents/skills` / Vercel list |
| 2, 5, 6 Tax content and e-file | None. Use IRS forms, instructions and MeF schemas as sources, with CPA review | — |
