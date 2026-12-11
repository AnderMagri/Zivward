# Architecture and independent review

## Decision: stay light on the hot path

**Prototype:** plain HTML, separate CSS and plain JavaScript. The browser loads 198 pre-aggregated account/region cells (18 × 11). The engine caches book revenue, book expenses and net adjustments. Editing one adjustment replaces a signed value in the net total and recomputes only the small downstream calculation. It does not read the books, call a server or wait for AI. A separately written recalculation then reproduces every displayed federal figure from the source rows (see “How figures are checked” in the README).

**Production:** use a TypeScript engine and API, a thin React UI, and PostgreSQL. TypeScript compiles to JavaScript; its types help catch unit and data-shape mistakes, not make calculations faster. Keep the engine a pure package with no I/O, run it on the server as the authority and in the browser only for clearly marked previews. Store money as integer cents in `bigint` columns. Send the browser compact versioned results; use server-authoritative calculation and approval. Start with one service plus background workers.

1. Import raw source snapshots asynchronously. Store provenance and map checked source rows to company/entity/period/account totals; put account and jurisdiction rules under explicit tax-year versions.
2. On a single edit, validate authorization and update only the affected values. Use optimistic concurrency against the edited snapshot version, integer cents, explicit rule rounding and an append-only edit record. Show a pending local preview only when it is clearly distinguished from the persisted result.
3. Run large imports, full rechecks and scenario runs out of the interaction path in a worker or queue. Key every recheck result to snapshot version, rule version and engine version; show “verified” only when the verified version equals the displayed version. Never let a stale job mark a newer result.
4. For multiple companies, enforce user/company access in the API and database; isolate caches and jobs by tenant, entity, period, rule version and snapshot. Make the mobile view a server-authorized summary with only the necessary fields and an “as of version N, verified at time T” stamp; hiding inputs in CSS is not authorization. Test isolation, concurrent edits, timeouts and job retries before using real records.
5. Keep AI optional and outside the edit path: suggest account mappings with source references, summarize version-to-version changes and surface anomalies. A person accepts mapping suggestions; reviewed numeric inputs feed deterministic rules. This prototype has no live AI or external data transfer. See [AGENT-BOUNDARY.md](AGENT-BOUNDARY.md) for the MCP connector rules.

### Structural notes for production (from the December 2026 review)

- **Go or Rust worker: not up front.** In Node on a 2018 desktop CPU the edit is O(1) (about 0.0008 ms at p95 regardless of row count) and the independent recheck passes about 250,000 rows in 7 ms and 2,000,000 rows in 63 ms. The larger wins are algorithmic: pre-aggregate in PostgreSQL and recompute only affected values. Add a compiled worker only if profiling at target load shows import or recheck workers missing their p95 budget after those changes, or garbage-collection pauses in p99. A second implementation written from the specification (not ported line by line) could then also serve as the independent verifier.
- **Incremental calculation needs a dependency graph.** The delta trick in `engine.js` works only because this demo’s taxable income is a plain sum. Real computations have limits, caps and ordering that are not linear. Model each line as a pure function of named inputs; an edit marks its dependents dirty; a full recompute stays the reference.
- **Audit trail.** Today it is an in-memory list without user, time or version. Production needs append-only events (an insert-only database role), every stored result keyed by snapshot, rule and engine version plus an input hash, and a replay test showing the same events reproduce the same outputs.
- **Tenant isolation.** PostgreSQL row-level security with `FORCE ROW LEVEL SECURITY`, an application role that does not own the tables, and the tenant set with `SET LOCAL` per transaction (safe with connection pooling). Random snapshot IDs, not sequential ones such as `import-1`.
- **Concurrency.** Version checks on every write; on conflict show both values instead of last-write-wins; idempotency keys for retries. Agent edits use the same path.

References: [TypeScript compile-time types](https://www.typescriptlang.org/docs/handbook/typescript-from-scratch), [PostgreSQL row security](https://www.postgresql.org/docs/current/ddl-rowsecurity.html), [Excel incremental calculation precedent](https://learn.microsoft.com/en-us/office/vba/excel/concepts/excel-performance/excel-improving-calculation-performance).

## What to measure before deployment

A candidate goal is p95 under 200 ms from a representative edit to a rendered update, with persistence and full verification tracked separately. Measure from interaction to rendered result and record calculation, queue, database, network and rendering times separately. Use realistic concurrency and datasets; include cold caches, a single hot tenant, simultaneous edits and bulk changes. Do not compare to the reported one-minute delay in ONESOURCE without reproducing the same task and inputs there.

`benchmark.cjs` reports three numbers that must not be quoted for one another: the edit (independent of row count), the independent recheck (linear in rows) and setup. It does not measure browser paint, internet, database, integrations, full tax rules or production throughput. `browser-test.cjs` measures a real keystroke to the next frame in headless Chromium (about 8–10 ms p50 and 15–18 ms p95 locally for 198 summary rows); that is a proxy, not a real device or a networked system. The fixture test also expands Atlas to 237,600 synthetic allocations to verify the same expected totals. Allocations are not audit-grade journal entries.

## Review record (December 2026)

Independently confirmed: trial balance $101,100,000 each side; book income $11,400,000; taxable income $11,250,000 → $11,050,000 and tax $2,362,500 → $2,320,500 for the $1.7M → $1.9M edit; the 11 state amounts and the $604,718 → $595,238 sums.

Fixed after the review:

| Finding | Fix | Test |
| --- | --- | --- |
| Dark mode left a light page and dark text on dark panels (bridge and trial-balance amounts, headings, check label) | `:root` no longer hard-codes light colours; theme focus colours; dark status dots | `browser-test.cjs` WCAG contrast scan, light and dark |
| Imported books silently dropped the depreciation and nondeductible add-backs, so the same books gave a different tax | Import requires all three bridge inputs; hint names depreciation accounts | `paths-test.cjs` |
| “Matches full calculation” reused the fast path’s own formula, so formula bugs passed | Separately written `recheck`; label now “Independent recheck matched” | `verifier-test.cjs` (six injected defects) |
| Headline figures showed no pending or failed state | Figures recheck before paint on small books; dimmed while rechecking on large ones; withheld on failure, including the report and state sandbox; status announced to screen readers | `verifier-test.cjs` |
| Money sometimes showed one decimal (“$2,362,499.9”) and screens disagreed | One integer-cent formatter for every screen | `paths-test.cjs` |
| Source trace pointed at a filtered trial balance | Trace says when the table is filtered | `browser-test.cjs` |
| Input showed an unapplied $1.9M | Field shows the applied value; suggestion moved to help text | `browser-test.cjs` |
| “−$0” and double-negative bridge labels | −0 normalised; neutral labels with signed amounts | `paths-test.cjs` |
| Phone: no figures on the first screen, 9–11 px text, small touch targets | Figures follow the title; 12 px minimum; 44 px targets | `browser-test.cjs` at 390/360/320 px |
| Benchmark called an O(1) edit a “250,000-row” result; `exactParity` was a constant | Separate edit, recheck and setup figures; parity counted | `benchmark.cjs` |
| README paths pointed at `ledgefast/` | Corrected to `ledgerfast/` | — |

Still open: a real-device and Safari check of the 200 ms goal; screen-reader testing; the state sandbox has no independent recheck; the state parameters are fictional but close to real values and could be mistaken for them; tenant isolation, persistence and concurrency do not exist yet.

## Copy into a second AI

> Review the LedgeFast source independently as a software engineer and test reviewer. Do not assume this is filing software or write a tax-law opinion. Run the Node tests and benchmark; if a browser is available, run `browser-test.cjs` at desktop and phone sizes. Recompute Atlas’s trial balance, tax bridge and state sandbox independently from `data.js` and `state-model.js`. Verify $101.1M on each side, $11.4M book income, tax moving from $2,362,500 to $2,320,500 when the deduction moves from $1.7M to $1.9M, and state sums of $604,718 and $595,238. Check that importing the Atlas CSV or workbook with the same bridge inputs gives identical figures. Try to defeat the independent recheck: inject defects into the fast path and confirm figures are withheld. Look for rounding errors, misleading pending/verified states and stale or invalid edits. Distinguish observed results from claims and explain what has not been tested. Review the proposed tenant isolation, AI and MCP boundaries, and which production measurements would falsify the speed claim. Report findings with file and line references; do not overwrite these source files.
