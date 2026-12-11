# Zivward pilot handoff

Zivward (ZEEV-werd) is the selected working umbrella name. It combines Hebrew *ziv* (radiance) with English *-ward* (direction). The first product’s working name is **LedgeFast**, a tax review workbench. No trademark or domain clearance has been completed for either name.

## Included now
- Local native Excel (.xlsx) and CSV trial-balance import, worksheet and column selection, Atlas samples, reconciliation, and separate in-session snapshots. Cached formula values are flagged; manual acknowledgment is required.
- Light/dark themes (WCAG AA contrast checked in both), a read-only mobile layout that shows the figures first, and deterministic Markdown report export.
- An independent recheck of every displayed federal figure. If it disagrees, figures are withheld on screen and in the report.
- Imports require the three book-to-tax inputs, so the same books and inputs give the same answer as the Atlas sample.
- A hypothetical 11-state Atlas sandbox (Florida HQ plus ten distributor states). See MULTISTATE-ATLAS.md.
- Tax source status and a separate source-check tool. Reports are not rule approvals and cannot update calculations.
- Equal-input comparison of the 21% reference rate against a fictional 23% scenario. The two Atlas estimates are $2,362,500 and $2,587,500; difference $225,000. Apply to a separate test copy; the original is preserved.

## Planned, not in this build
1. Private hosted pilot: use de-identified workbooks, an authenticated preview, and private file storage with an explicit retention policy. Measure upload, processing, and edit-to-result separately using real elapsed times. No preview is deployed by this archive.
2. Agent connector: expose permissioned operations to open a reviewed snapshot, compare versions, and generate a report from the same deterministic engine. Keep file handoff, approval, and sharing separate. Do not grant raw client-file access by default. See AGENT-BOUNDARY.md.
3. Scheduled rules monitoring and accounting connections: run the source checker on a reviewed server-side schedule when deployed. Integrate QuickBooks first in a sandbox and never write back. No live scheduler, accounting or model connection is enabled here.

See PILOT-TEST.md for the reviewer walkthrough and REVIEW.md for an independent Claude review prompt.
