# Tax rules & sources

This is a source-change detector and status interface, not a maintained tax-law engine or filing system. The prototype remains offline unless someone deliberately runs the optional checker on a server with internet access. A report can be opened locally in the web interface; the file is not authenticated and it cannot alter calculations.

## Try it

1. Open `index.html` → **Open Atlas sample** → **Tax rules & sources**.
2. Expand **Official sources and check details** and load `example-rule-report.json` to see a clearly marked simulated warning.
3. To generate your own report with Node.js 20 or newer, from the source folder, run:
   ```sh
   node rules-check.cjs > check-first.json
   node rules-check.cjs check-first.json > check-next.json
   ```
   Use different input and output filenames. A first successful check establishes a baseline; it does not establish completeness or approval. Load a report into the dashboard; it is session-only.

## Suggested production workflow

- Check selected sources on **Monday and Thursday** with a server-side scheduler. No recurring job or hosted deployment is active in this bundle. Record run time, source-level status, last good observation and publication IDs. Do not mark an incomplete or stale check as current.
- Watch IRS notices/rulings indexed in the [Internal Revenue Bulletin](https://www.irs.gov/internal-revenue-bulletins), [Form 1120 and instructions](https://www.irs.gov/forms-pubs/about-form-1120) and [Treasury/IRS Federal Register publications](https://www.federalregister.gov/agencies/internal-revenue-service). For production also track [enacted public laws](https://www.govinfo.gov/app/collection/PLAW) and source official regulatory text on govinfo.gov. These sources are a starting point, not exhaustive coverage of every entity, tax year or tax question.
- Deduplicate by document number and content; distinguish proposed rules from final rules; follow corrections and superseded sources. Capture publication date, effective date, applicable tax year and impacted calculation. AI can summarize and flag relevance, with source links. It should not decide applicability.
- A qualified practitioner reviews impact, signs off on a version, and runs regression tests before activation. Keep the previous version available. An existing review stays pinned to the approved rule version unless an authorized user deliberately creates a new revision.
- In production, show the active version, last reviewed date, last successful source check, counts of changes awaiting review, and source links. Only say “No changes detected in sources checked,” never “100% current.” A successful scan and a correct, deployed calculation are separate claims.

## Import realism for the pilot

For the planned hosted workbook pilot, measure **upload** and **processing** separately on actual tests. Keep a private copy of each authorized original workbook, and calculate from normalized, versioned rows. Make status explicit: uploading, importing, validate/review, ready. Use de-identified data until deployment, access control and retention have been tested. Native Excel import is local. Server-side file storage and cloud deployment are outside this revision.
