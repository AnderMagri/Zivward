# Design proposal: multiple AI providers, one app contract

The prototype does not call any AI provider. The current Export Report command builds an offline Markdown summary from the selected review. It is deterministic so you can verify all arithmetic without an API key.

For production, build one provider-neutral app API, then add an adapter for each approved provider. An in-app assistant could use model tool calling; an external AI client could use an appropriately authenticated integration when supported. The browser should never hold long-lived provider keys or expose raw company data to a model by default.

Start with three read-only capabilities:
1. Get reviewed snapshot summary by authorized company, fiscal period and snapshot ID, including review state and provenance.
2. Compare two authorized snapshots, returning changes without modifying either.
3. Draft a narrative report from deterministic figures and their source references. Clearly mark the report as a draft. A user reviews and explicitly approves before any external sharing.

Keep financial arithmetic in the deterministic engine. If AI actions are later added, start with reversible proposals such as suggested account mappings. Use tenant-scoped access, small scoped tokens, clear allowlists, redaction, rate limits and audit logs; require explicit human approval for posting changes or sharing files. Treat uploaded documents and tool-returned text as data, not instructions. Never file or silently modify a reviewed snapshot. Version and test API response contracts independently of model choice.

## If an agent runs calculations through an MCP connector

The goal is to let a user work in the app or through an agent, with identical numbers and controls. Rules for that connector:

1. **Same API, same engine.** The MCP server is a thin adapter over the app’s versioned API. The agent passes inputs; the deterministic engine produces every number. The agent never computes, rounds or restates a figure itself.
2. **Every answer carries its status.** Each response includes snapshot ID and version, rule version, engine version, and recheck state (verified, rechecking, failed). A figure that is not verified for the current version is labelled as such, and an agent must not present it as final.
3. **Edits create drafts.** An agent’s edit creates a draft or test copy and never changes a reviewed snapshot. A person reviews the difference and promotes it. The audit trail records the agent as acting on behalf of the named user.
4. **Per-user, per-tenant authorization.** The connector authenticates as the user (OAuth with narrow scopes), never as a shared service account, and gets exactly the user’s permissions in the same tenant.
5. **Untrusted content stays data.** Workbook cells, account names, memo text and uploaded documents can contain text written to steer a model. Return them as quoted data, never as instructions, and keep rate limits and logs on every call.
6. **Same concurrency rules.** Agent writes use the same version checks and idempotency keys as the UI; on conflict the agent gets both values, not a silent overwrite.
