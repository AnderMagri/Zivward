# LedgeFast roadmap: from prototype to professional tax tool

Status: **Phase 0 started (December 2026).** Estimates are rough planning figures, not commitments.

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
- [ ] API server (TypeScript) with the engine as the only source of figures, version checks on every write and idempotency keys.
- [ ] PostgreSQL schema: tenants, users, companies, snapshots, append-only edit events, results keyed by snapshot, rule and engine version plus an input hash.
- [ ] Tenant isolation with row-level security (`FORCE ROW LEVEL SECURITY`, non-owner app role, tenant set per transaction) and tests that try to cross tenants.
- [ ] Login with single sign-on (OIDC/SAML) and roles.
- [ ] Audit-log replay test: the same events reproduce the same outputs.
- [ ] Recheck run in a worker for large books; “verified” shown only when the verified version equals the displayed version.
- [ ] React UI shell reusing the prototype’s one-screen layout and trace.
- [ ] CI running type checks, tests and the benchmark on every change.

## What carries over from the prototype

The exact-cent engine, the independent recheck and their tests are the specification for the production engine. The one-screen layout with a trace behind every number is the design to keep. Browser-only storage, hard-coded adjustments and the flat 21% rate are replaced. The prototype in `ledgerfast/` stays as the reference demo until the React app replaces it.
