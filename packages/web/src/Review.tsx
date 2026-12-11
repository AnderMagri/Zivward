/* The review workspace: headline figures, the bridge, the calculation trail, the audit log and the source books. */
import { useState, useTransition } from 'react';
import sheetJsUrl from '../../../ledgerfast/vendor/xlsx.mini.min.js?url';
import { ApiError, request, type AccountTotal, type EditEvent, type FormView, type ReplayReport, type Snapshot } from './api.ts';
import { Bridge, type SavedEdit } from './Bridge.tsx';
import { BASIS_LABEL, canAudit, canEdit, checkState, formatPeriod, formatStamp, isNegative, rateLabel, usd } from './format.ts';
import { reconciliation, reconciliationFileName, reconciliationWorkbook, sides } from './reconcile.ts';
import { formPath, Link } from './router.tsx';
import { ErrorPanel, Loading, useScreen } from './screen.tsx';
import { loadSheetJs } from './sheet.ts';
import { useSession, useSessionApi, type Resource } from './session.tsx';

export function Review({ snapshotId }: { readonly snapshotId: string }) {
  const { me } = useSession();
  const base = `/v1/snapshots/${encodeURIComponent(snapshotId)}`;
  // Started together, so they load in parallel.
  const snapshot = useSessionApi<Snapshot>(base);
  const events = useSessionApi<{ events: readonly EditEvent[] }>(`${base}/events`);
  const accounts = useSessionApi<{ accounts: readonly AccountTotal[] }>(`${base}/accounts`);
  const form = useSessionApi<FormView>(`${base}/form`);
  const [announcement, setAnnouncement] = useState('');
  const title = snapshot.state.status === 'ready' ? snapshot.state.data.companyName : 'Snapshot';
  const heading = useScreen(title, snapshot.state.status === 'ready');

  if (snapshot.state.status === 'loading') return <Loading what="snapshot" />;
  if (snapshot.state.status === 'error') return <ErrorPanel error={snapshot.state.error} heading="h1" />;
  const data = snapshot.state.data;
  const refreshing = snapshot.state.refreshing;

  function saved({ adjustmentId, cents, result }: SavedEdit) {
    // Show what the server returned at once; the audit log reloads behind it.
    snapshot.replace((current) => ({
      ...current,
      revision: result.currentRevision,
      result: result.result,
      check: result.check,
      verified: result.verified,
      adjustments: current.adjustments.map((a) => (a.id === adjustmentId ? { ...a, cents, display: usd(cents) } : a)),
    }));
    events.reload();
    form.reload();
    const tax = result.verified ? result.result.figures.display.illustrativeTax : 'withheld until the recheck matches';
    const what = result.outcome === 'replayed' ? 'Already saved earlier' : 'Saved';
    setAnnouncement(`${what} as revision ${result.revision}. Illustrative federal tax ${tax}.`);
  }

  function reloadAll() {
    snapshot.reload();
    events.reload();
    form.reload();
  }

  return (
    <>
      <div className="breadcrumb">
        <Link to="/" className="crumb-button">
          ← Snapshots
        </Link>{' '}
        <span aria-hidden="true">/</span> REVIEW WORKSPACE
      </div>
      <div className="hero">
        <div>
          <h1 ref={heading} tabIndex={-1}>
            {data.companyName}
          </h1>
          <p>
            Period ending {formatPeriod(data.periodEnd)} · {BASIS_LABEL[data.basis]} · Revision {data.revision}
            {data.label === '' ? null : <> · {data.label}</>}
          </p>
        </div>
      </div>
      <div className="banner">
        <strong>Illustrative federal model</strong>
        <span>A placeholder flat rate (21%) and three book-to-tax lines. Not a tax return or filing amount.</span>
      </div>
      <Figures snapshot={data} busy={refreshing} />
      <FormCard snapshotId={data.id} state={form.state} />
      <div className="sr" role="status" aria-live="polite">
        {announcement}
      </div>
      <div className="workspace">
        <Bridge snapshot={data} editable={canEdit(me.role)} busy={refreshing} onSaved={saved} onReloadRequested={reloadAll} />
        <Trail snapshot={data} events={events.state.status === 'ready' ? events.state.data.events : null} />
      </div>
      <AuditLog snapshot={data} state={events.state} />
      {canAudit(me.role) ? <Replay snapshotId={data.id} /> : null}
      <TrialBalance snapshot={data} state={accounts.state} />
    </>
  );
}

function Figures({ snapshot, busy }: { readonly snapshot: Snapshot; readonly busy: boolean }) {
  const shown = snapshot.verified;
  const figures = snapshot.result.figures;
  const status = checkState(snapshot);
  const net = figures.cents.netAdjustments;
  return (
    <>
      <section className={`metrics${busy ? ' pending' : ''}${shown ? '' : ' failed'}`} aria-label="Headline figures" aria-busy={busy}>
        <Metric label="Book income" value={shown ? figures.display.bookIncome : 'Withheld'} note="Revenue less book expenses" />
        <Metric
          label="Taxable income"
          value={shown ? figures.display.taxableIncome : 'Withheld'}
          note={`Book income ${isNegative(net) ? 'less' : 'plus'} ${usd(isNegative(net) ? net.slice(1) : net)} of net adjustments`}
        />
        <Metric
          tone="focal"
          label="Illustrative federal tax"
          value={shown ? figures.display.illustrativeTax : 'Withheld'}
          note={`${rateLabel(snapshot.rateBps)} placeholder rate, rounded to the cent`}
        />
      </section>
      {shown ? null : (
        <p className="figures-status" role="alert">
          {status.label}. {status.detail}
        </p>
      )}
    </>
  );
}

/** The Form 1120 mapping status for this snapshot, with the way in. */
function FormCard({ snapshotId, state }: { readonly snapshotId: string; readonly state: Resource<FormView> }) {
  const form = state.status === 'ready' ? state.data : null;
  const mapped = form === null ? 0 : form.accounts - form.unmapped.length;
  const summary =
    state.status === 'error'
      ? 'The mapping status could not be loaded.'
      : form === null
        ? 'Loading the mapping status…'
        : !form.verified
          ? 'Withheld until the independent recheck matches.'
          : form.ready
            ? `All ${form.accounts} accounts have a line, and the three checks pass.`
            : form.complete
              ? 'Every account has a line, but a check does not pass.'
              : `${mapped} of ${form.accounts} accounts have a line. The form shows once every account has one.`;
  return (
    <section className="panel next-step" aria-labelledby="form-card-title">
      <div>
        <p className="eyebrow">FORM 1120 (2025)</p>
        <h2 id="form-card-title">Federal form mapping</h2>
        <p className="panel-copy">{summary}</p>
      </div>
      <Link to={formPath(snapshotId)} className={form?.ready ? 'quiet link-button' : 'primary link-button'}>
        {form?.ready ? 'Open Form 1120' : 'Map accounts'}
      </Link>
    </section>
  );
}

function Metric({ label, value, note, tone }: { readonly label: string; readonly value: string; readonly note: string; readonly tone?: 'focal' }) {
  return (
    <article className={tone === 'focal' ? 'metric focal' : 'metric'}>
      <h2>{label}</h2>
      <strong>{value}</strong>
      <p>{note}</p>
    </article>
  );
}

function Trail({ snapshot, events }: { readonly snapshot: Snapshot; readonly events: readonly EditEvent[] | null }) {
  const status = checkState(snapshot);
  const d = snapshot.result.figures.display;
  const c = snapshot.result.figures.cents;
  const shown = snapshot.verified;
  const latest = events !== null && events.length > 0 ? events[events.length - 1] : undefined;
  const labelOf = (id: string) => snapshot.adjustments.find((a) => a.id === id)?.label || id;
  return (
    <aside className="panel trail" aria-labelledby="trail-title">
      <div className="panel-head">
        <div>
          <p className="eyebrow">02 / TRACEABILITY</p>
          <h2 id="trail-title">Calculation trail</h2>
        </div>
      </div>
      {/* Not a live region: the save announcement and the withheld-figures alert already speak for changes. */}
      <div className="check">
        <span className={`dot ${status.tone}`} aria-hidden="true" />
        <strong>{status.label}</strong>
        <span>{status.detail}</span>
      </div>
      {shown ? (
        <ol className="trace">
          <li>
            <strong>Book income {d.bookIncome}</strong>
            <span>
              Revenue {d.revenue} less book expenses {d.expenses}.
            </span>
          </li>
          <li>
            <strong>Taxable income {d.taxableIncome}</strong>
            <span>
              Book income {d.bookIncome} {isNegative(c.netAdjustments) ? 'less' : 'plus'} net adjustments{' '}
              {usd(isNegative(c.netAdjustments) ? c.netAdjustments.slice(1) : c.netAdjustments)} from the bridge.
            </span>
          </li>
          <li>
            <strong>Illustrative federal tax {d.illustrativeTax}</strong>
            <span>
              {isNegative(c.taxableIncome) || c.taxableIncome === '0' ? 'No tax on a loss or zero income.' : `${d.taxableIncome} × ${rateLabel(snapshot.rateBps)}, rounded half up to the cent.`}
            </span>
          </li>
        </ol>
      ) : (
        <p className="panel-copy">The trail is withheld with the figures until the independent recheck matches.</p>
      )}
      <h3>Latest edit</h3>
      <p className="panel-copy">
        {events === null
          ? 'Loading…'
          : latest === undefined
            ? 'No changes since the books were loaded.'
            : (
              <>
                {labelOf(latest.adjustmentId)}: <span className="amount">{usd(latest.oldCents)}</span> → <span className="amount">{usd(latest.newCents)}</span>, by{' '}
                {latest.actorName}
                {latest.agentName ? ` via ${latest.agentName}` : ''}.
              </>
            )}
      </p>
      <h3>Computed with</h3>
      <p className="panel-copy mono-list">
        Engine {snapshot.result.engineVersion} · rules {snapshot.result.rulesVersion} · input fingerprint{' '}
        <code title={snapshot.result.inputHash} translate="no">{snapshot.result.inputHash.slice(0, 12)}</code>
      </p>
    </aside>
  );
}

type EventsState = Resource<{ events: readonly EditEvent[] }>;

function AuditLog({ snapshot, state }: { readonly snapshot: Snapshot; readonly state: EventsState }) {
  const labelOf = (id: string) => snapshot.adjustments.find((a) => a.id === id)?.label || id;
  return (
    <section className="panel audit" aria-labelledby="audit-title">
      <div className="panel-head">
        <div>
          <p className="eyebrow">03 / AUDIT LOG</p>
          <h2 id="audit-title">Change history</h2>
        </div>
        <span className="badge">Append-only</span>
      </div>
      {state.status === 'loading' ? <p className="panel-copy">Loading the audit log…</p> : null}
      {state.status === 'error' ? <p className="error">The audit log could not be loaded ({state.error.message}). Reload the page to try again.</p> : null}
      {state.status === 'ready' ? (
        state.data.events.length === 0 ? (
          <p className="panel-copy">No changes since the books were loaded (revision 0).</p>
        ) : (
          <ol className="events" reversed>
            {[...state.data.events].reverse().map((event) => (
              <li key={event.revision}>
                <strong>
                  Revision {event.revision}: {labelOf(event.adjustmentId)}
                </strong>
                <span className="change">
                  <span className="amount">{usd(event.oldCents)}</span> → <span className="amount">{usd(event.newCents)}</span>
                </span>
                <span className="who">
                  {event.actorName}
                  {event.actorKind === 'agent' ? <span className="agent-tag"> via agent {event.agentName}</span> : null} ·{' '}
                  <time dateTime={event.createdAt}>{formatStamp(event.createdAt)}</time>
                </span>
              </li>
            ))}
          </ol>
        )
      ) : null}
    </section>
  );
}

function Replay({ snapshotId }: { readonly snapshotId: string }) {
  const { token, expire } = useSession();
  const [report, setReport] = useState<ReplayReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [running, startRunning] = useTransition();

  function run() {
    setError(null);
    startRunning(async () => {
      try {
        const result = await request<ReplayReport>(token, `/v1/snapshots/${snapshotId}/replay`);
        startRunning(() => setReport(result));
      } catch (caught) {
        if (caught instanceof ApiError && caught.status === 401) return expire();
        startRunning(() => setError(caught instanceof ApiError ? caught.message : 'The server could not be reached.'));
      }
    });
  }

  const clean = report !== null && report.mismatches.length === 0 && report.sourceHashMatches;
  return (
    <section className="panel replay" aria-labelledby="replay-title">
      <div className="panel-head">
        <div>
          <p className="eyebrow">REVIEWER CHECK</p>
          <h2 id="replay-title">Audit replay</h2>
        </div>
        <button className="quiet" type="button" onClick={run} disabled={running}>
          {running ? 'Replaying…' : report === null ? 'Replay the audit log' : 'Replay again'}
        </button>
      </div>
      <p className="panel-copy">Rebuilds every revision from the stored source books and the audit log, and compares every stored figure and fingerprint.</p>
      <div role="status">
        {report === null ? null : clean ? (
          <p className="check">
            <span className="dot matched" aria-hidden="true" />
            <strong>All {report.revisions} revisions reproduce exactly.</strong>
            <span>Source books unchanged since they were loaded.</span>
          </p>
        ) : (
          <div className="conflict">
            <p>
              <strong>Replay found differences.</strong> {report.sourceHashMatches ? '' : 'The source books changed after they were loaded. '}
              Treat these figures as unreliable and report this to an administrator.
            </p>
            <ul>
              {report.mismatches.map((m) => (
                <li key={`${m.revision}-${m.field}`}>
                  Revision {m.revision}, {m.field}: stored {m.stored}, recomputed {m.recomputed}
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
      {error === null ? null : (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}

type AccountsState = Resource<{ accounts: readonly AccountTotal[] }>;
const KIND_LABEL: Readonly<Record<AccountTotal['kind'], string>> = { revenue: 'Revenue', expense: 'Expense', balance: 'Balance sheet' };

function TrialBalance({ snapshot, state }: { readonly snapshot: Snapshot; readonly state: AccountsState }) {
  return (
    <section className="panel books" aria-labelledby="books-title">
      <div className="panel-head">
        <div>
          <p className="eyebrow">04 / SOURCE BOOKS</p>
          <h2 id="books-title">Trial balance</h2>
        </div>
        {state.status === 'ready' && snapshot.verified ? <DownloadReconciliation snapshot={snapshot} accounts={state.data.accounts} /> : null}
      </div>
      {state.status === 'loading' ? <p className="panel-copy">Loading the trial balance…</p> : null}
      {state.status === 'error' ? <p className="error">The trial balance could not be loaded ({state.error.message}). Reload the page to try again.</p> : null}
      {state.status === 'ready' ? (
        <>
          <p className="panel-copy">
            {state.data.accounts.length} accounts from {state.data.accounts.reduce((n, a) => n + a.rows, 0).toLocaleString('en-US')} ledger lines, as loaded.
          </p>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th scope="col">Account</th>
                  <th scope="col">Type</th>
                  <th scope="col">Lines</th>
                  <th scope="col">Debit</th>
                  <th scope="col">Credit</th>
                </tr>
              </thead>
              <tbody>
                {state.data.accounts.map((a) => {
                  const { debit, credit } = sides(a.kind, BigInt(a.cents));
                  return (
                    <tr key={a.id}>
                      <th scope="row">
                        <span className="account-id" translate="no">{a.id}</span> {a.name}
                      </th>
                      <td>{KIND_LABEL[a.kind]}</td>
                      <td>{a.rows.toLocaleString('en-US')}</td>
                      <td>{debit === 0n ? '' : usd(debit.toString())}</td>
                      <td>{credit === 0n ? '' : usd(credit.toString())}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      ) : null}
    </section>
  );
}

/** Builds the reconciliation workbook for the revision on screen, in the browser, and saves it. */
function DownloadReconciliation({ snapshot, accounts }: { readonly snapshot: Snapshot; readonly accounts: readonly AccountTotal[] }) {
  const [error, setError] = useState<string | null>(null);
  const [working, startWorking] = useTransition();
  function download() {
    setError(null);
    startWorking(async () => {
      try {
        const X = await loadSheetJs(sheetJsUrl);
        const bytes = reconciliationWorkbook(X, reconciliation(snapshot, accounts, new Date().toISOString()));
        const url = URL.createObjectURL(new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
        const link = document.createElement('a');
        link.href = url;
        link.download = reconciliationFileName(snapshot);
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 10_000);
      } catch (caught) {
        startWorking(() => setError(caught instanceof Error ? caught.message : 'The workbook could not be built.'));
      }
    });
  }
  return (
    <div className="download">
      <button className="quiet small" type="button" onClick={download} disabled={working}>
        {working ? 'Building…' : 'Download reconciliation (Excel)'}
      </button>
      {error === null ? null : (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
