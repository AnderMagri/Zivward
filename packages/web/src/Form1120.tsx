/* Form 1120 (2025): map every account to a form line, then read the form with the accounts behind each line.
   The mapping belongs to the company, so the next period of the same company starts from it. Saving names the
   mapping revision being edited (If-Match) and carries an idempotency key, as adjustment edits do. Amounts appear
   only when every account has a line and the three checks pass. */
import { useEffect, useMemo, useRef, useState, useTransition } from 'react';
import { ApiError, request, type FormLineInfo, type FormLineView, type FormView, type MappedAccount, type MappingSaved, type MappingView, type Snapshot } from './api.ts';
import { DownloadReconciliation } from './Download.tsx';
import { canEdit, formatPeriod } from './format.ts';
import { lineName, optionGroups, pendingChanges, shownLine, withSuggestions, type Draft } from './mapping.ts';
import { Link, snapshotPath } from './router.tsx';
import { ErrorPanel, Loading, useScreen } from './screen.tsx';
import { useSession, useSessionApi, type Resource } from './session.tsx';

export function Form1120({ snapshotId }: { readonly snapshotId: string }) {
  const { me } = useSession();
  const base = `/v1/snapshots/${encodeURIComponent(snapshotId)}`;
  // Started together, so they load in parallel.
  const mapping = useSessionApi<MappingView>(`${base}/mapping`);
  const form = useSessionApi<FormView>(`${base}/form`);
  // For the reconciliation workbook, which recomputes the figures as well as the form lines.
  const snapshot = useSessionApi<Snapshot>(base);
  const [announcement, setAnnouncement] = useState('');
  const title = mapping.state.status === 'ready' ? `Form 1120 · ${mapping.state.data.companyName}` : 'Form 1120';
  const heading = useScreen(title, mapping.state.status === 'ready');

  if (mapping.state.status === 'loading') return <Loading what="the mapping" />;
  if (mapping.state.status === 'error') return <ErrorPanel error={mapping.state.error} heading="h1" />;
  const view = mapping.state.data;

  function saved(result: MappingSaved) {
    // Show what the server returned at once; the form reloads behind it.
    mapping.replace(() => result);
    form.reload();
    snapshot.reload();
    const what = result.outcome === 'replayed' ? 'Already saved earlier' : result.outcome === 'unchanged' ? 'Nothing to change' : 'Saved';
    setAnnouncement(`${what}: mapping revision ${result.savedRevision}.`);
  }

  return (
    <>
      <div className="breadcrumb">
        <Link to="/" className="crumb-button">
          ← Snapshots
        </Link>
        <span aria-hidden="true">/</span>
        <Link to={snapshotPath(view.snapshotId)} className="crumb-button">
          {view.companyName}
        </Link>
        <span aria-hidden="true">/</span> FORM 1120
      </div>
      <div className="hero">
        <div>
          <h1 ref={heading} tabIndex={-1}>
            Form 1120 mapping
          </h1>
          <p>
            {view.companyName} · Period ending {formatPeriod(view.periodEnd)} · Mapping revision {view.revision}
            {view.label === '' ? null : <> · {view.label}</>}
          </p>
        </div>
      </div>
      <div className="banner">
        <strong>
          {view.catalog.form}, tax year {view.catalog.taxYear}
        </strong>
        <span>
          Page 1 lines 1–28, Schedule L (end of year) and Schedule M-2, from the IRS form ({view.catalog.catalogNumber}, {view.catalog.printed}). Not yet
          covered: lines 29–37, Schedules C, J, K and M-1, and Form 1125-A. Suggestions are a starting point: review every line.
        </span>
      </div>
      <div className="sr" role="status" aria-live="polite">
        {announcement}
      </div>
      <FormStatus state={form.state} />
      <MappingTable view={view} editable={canEdit(me.role)} busy={mapping.state.refreshing} onSaved={saved} onReloadRequested={() => {
        mapping.reload();
        form.reload();
      }} />
      {form.state.status === 'ready' && form.state.data.ready ? (
        <FormLines form={form.state.data} snapshot={snapshot.state.status === 'ready' ? snapshot.state.data : null} accounts={view.accounts} />
      ) : null}
    </>
  );
}

function FormStatus({ state }: { readonly state: Resource<FormView> }) {
  if (state.status === 'loading') return <Loading what="the form" />;
  if (state.status === 'error') return <ErrorPanel error={state.error} />;
  const form = state.data;
  const mapped = form.accounts - form.unmapped.length;
  const failed = form.checks.filter((c) => !c.ok);
  return (
    <section className={`panel form-status${form.ready ? '' : ' blocked'}`} aria-labelledby="status-title" aria-busy={state.refreshing}>
      <div className="panel-head">
        <div>
          <p className="eyebrow">STATUS</p>
          <h2 id="status-title">{form.ready ? 'Ready to review' : 'Form blocked'}</h2>
        </div>
        <span className={form.ready ? 'badge' : 'badge bad'}>
          {mapped} of {form.accounts} accounts mapped
        </span>
      </div>
      {!form.verified ? (
        <p className="panel-copy">The snapshot’s figures are not verified by the independent recheck, so the form is withheld.</p>
      ) : !form.complete ? (
        <>
          <p className="panel-copy">
            {form.unmapped.length > 0
              ? `${form.unmapped.length === 1 ? 'One account has' : `${form.unmapped.length} accounts have`} no form line. Every account needs a line before the form shows any amount.`
              : null}
            {form.problems.length > 0 ? ' Some saved lines do not fit their account (listed below); choose another line for each.' : null}
          </p>
          {form.problems.length === 0 ? null : (
            <ul className="problem-list">
              {form.problems.map((p) => (
                <li key={p.account}>
                  Account <span translate="no">{p.account}</span>: {p.message}
                </li>
              ))}
            </ul>
          )}
        </>
      ) : (
        <>
          <ul className="checks">
            {form.checks.map((c) => (
              <li key={c.id} className={c.ok ? 'ok' : 'bad'}>
                <span className={`dot ${c.ok ? 'matched' : 'failed'}`} aria-hidden="true" />
                <span className="sr">{c.ok ? 'Passed: ' : 'Failed: '}</span>
                {c.message}
              </li>
            ))}
          </ul>
          {failed.length > 0 ? <p className="error">The form is withheld until every check passes.</p> : null}
          {form.ready ? (
            <p className="panel-copy">
              <a href="#form-title" className="text-link">
                Go to the form ↓
              </a>
            </p>
          ) : null}
        </>
      )}
      {form.warnings.length === 0 ? null : (
        <>
          <h3>For review</h3>
          <ul className="note-list">
            {form.warnings.map((w) => (
              <li key={w}>{w}</li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

type Filter = 'all' | 'unmapped' | 'changed';

interface MappingTableProps {
  readonly view: MappingView;
  readonly editable: boolean;
  readonly busy: boolean;
  readonly onSaved: (result: MappingSaved) => void;
  readonly onReloadRequested: () => void;
}

interface Attempt { readonly key: string; readonly body: string; readonly revision: number }

function MappingTable({ view, editable, busy, onSaved, onReloadRequested }: MappingTableProps) {
  const { token, expire } = useSession();
  const [draft, setDraft] = useState<Draft>(() => new Map());
  const [filter, setFilter] = useState<Filter>('all');
  const [error, setError] = useState<string | null>(null);
  const [conflict, setConflict] = useState<number | null>(null);
  const [saving, startSaving] = useTransition();
  // The same changes to the same revision reuse their key, so a retry after a lost response is not applied twice.
  const attempt = useRef<Attempt | null>(null);

  const changes = useMemo(() => pendingChanges(view.accounts, draft), [view.accounts, draft]);
  const byId = useMemo(() => new Map(view.lines.map((l) => [l.id, l])), [view.lines]);
  const groups = useMemo(
    () => ({ revenue: optionGroups(view.lines, 'revenue'), expense: optionGroups(view.lines, 'expense'), balance: optionGroups(view.lines, 'balance') }),
    [view.lines],
  );
  const unmapped = view.accounts.filter((a) => shownLine(a, draft) === null);
  const suggestible = unmapped.filter((a) => a.suggestion !== null).length;
  const changed = new Set(changes.map((c) => c.account));
  const rows = view.accounts.filter((a) => (filter === 'unmapped' ? shownLine(a, draft) === null : filter === 'changed' ? changed.has(a.id) : true));

  // Warn before the tab is closed or reloaded with lines that were not saved.
  const unsaved = changes.length > 0;
  useEffect(() => {
    if (!unsaved) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    addEventListener('beforeunload', warn);
    return () => removeEventListener('beforeunload', warn);
  }, [unsaved]);

  // Once the latest mapping is loaded, the conflict notice has done its job; unsaved choices stay on screen.
  const conflictShown = conflict !== null && view.revision < conflict;

  function save() {
    if (changes.length === 0) return;
    const body = JSON.stringify(changes);
    const revision = view.revision;
    const previous = attempt.current;
    const key = previous && previous.body === body && previous.revision === revision ? previous.key : crypto.randomUUID();
    attempt.current = { key, body, revision };
    setError(null);
    setConflict(null);
    startSaving(async () => {
      try {
        const result = await request<MappingSaved>(token, `/v1/snapshots/${view.snapshotId}/mapping`, {
          method: 'POST',
          body: { changes },
          headers: { 'if-match': `"${revision}"`, 'idempotency-key': key },
        });
        attempt.current = null;
        startSaving(() => {
          setDraft(new Map());
          setFilter((f) => (f === 'changed' ? 'all' : f));
          onSaved(result);
        });
      } catch (caught) {
        startSaving(() => {
          if (caught instanceof ApiError) {
            if (caught.status === 401) return expire();
            if (caught.status === 409 && caught.currentRevision !== undefined) return setConflict(caught.currentRevision);
            return setError(caught.message);
          }
          setError('The server could not be reached. The mapping may not have been saved. Try again: it will not be applied twice.');
        });
      }
    });
  }

  const choose = (account: string, line: string) => setDraft((current) => new Map(current).set(account, line === '' ? null : line));
  const lineText = (id: string | null) => {
    const line = id === null ? undefined : byId.get(id);
    return line === undefined ? (id ?? 'No line') : `${lineName(line)} · ${line.label}`;
  };

  return (
    <section className="panel mapping" aria-labelledby="mapping-title">
      <div className="panel-head">
        <div>
          <p className="eyebrow">01 / MAPPING</p>
          <h2 id="mapping-title">Accounts to form lines</h2>
        </div>
        <span className="badge">Kept for {view.companyName}</span>
      </div>
      <p className="panel-copy">
        {editable
          ? 'Choose the form line for each account. The mapping is kept for this company, so its next period starts from it.'
          : 'Your role can read this mapping but not change it.'}{' '}
        Amounts are as the books carry them: revenue as credit minus debit, every other account as debit minus credit.
      </p>
      <div className="toolbar">
        <div className="field compact">
          <label htmlFor="mapping-filter">Show</label>
          <select id="mapping-filter" value={filter} onChange={(event) => setFilter(event.target.value as Filter)}>
            <option value="all">All accounts ({view.accounts.length})</option>
            <option value="unmapped">Without a line ({unmapped.length})</option>
            {editable ? <option value="changed">Unsaved changes ({changes.length})</option> : null}
          </select>
        </div>
        {editable ? (
          <div className="toolbar-actions">
            <button className="quiet" type="button" disabled={suggestible === 0 || saving} onClick={() => setDraft((d) => withSuggestions(view.accounts, d))}>
              Use suggestions{suggestible === 0 ? '' : ` (${suggestible})`}
            </button>
            {unsaved ? (
              <button className="quiet" type="button" disabled={saving} onClick={() => setDraft(new Map())}>
                Discard changes
              </button>
            ) : null}
            <button className="primary" type="button" disabled={!unsaved || saving || busy} onClick={save}>
              {saving ? 'Saving…' : unsaved ? `Save mapping (${changes.length} ${changes.length === 1 ? 'change' : 'changes'})` : 'Save mapping'}
            </button>
          </div>
        ) : null}
      </div>
      {error === null ? null : (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {conflictShown ? (
        <div className="conflict" role="alert">
          <p>
            Someone else changed this company’s mapping while you were working. It is now at revision {conflict}; you were looking at revision {view.revision}. Your
            changes were not saved, and they stay on screen.
          </p>
          <button className="quiet" type="button" onClick={onReloadRequested}>
            Load the latest mapping
          </button>
        </div>
      ) : null}
      <div className="table-wrap mapping-table">
        <table>
          <thead>
            <tr>
              <th scope="col">Account</th>
              <th scope="col">Amount</th>
              <th scope="col" className="left">
                Form line
              </th>
              <th scope="col" className="left">
                Suggested
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((a) => (
              <MappingRow
                key={a.id}
                account={a}
                shown={shownLine(a, draft)}
                changed={changed.has(a.id)}
                editable={editable}
                disabled={saving}
                groups={groups[a.kind]}
                suggestion={a.suggestion === null ? null : byId.get(a.suggestion) ?? null}
                lineText={lineText}
                onChoose={choose}
              />
            ))}
          </tbody>
        </table>
        {rows.length === 0 ? <p className="panel-copy">{filter === 'unmapped' ? 'Every account has a line.' : 'No unsaved changes.'}</p> : null}
      </div>
    </section>
  );
}

interface MappingRowProps {
  readonly account: MappedAccount;
  readonly shown: string | null;
  readonly changed: boolean;
  readonly editable: boolean;
  readonly disabled: boolean;
  readonly groups: readonly { readonly label: string; readonly options: readonly FormLineInfo[] }[];
  readonly suggestion: FormLineInfo | null;
  readonly lineText: (id: string | null) => string;
  readonly onChoose: (account: string, line: string) => void;
}

function MappingRow({ account: a, shown, changed, editable, disabled, groups, suggestion, lineText, onChoose }: MappingRowProps) {
  // A saved line that this kind of account cannot take (its kind changed since) is listed so it can be replaced.
  const fits = shown === null || groups.some((g) => g.options.some((o) => o.id === shown));
  return (
    <tr className={changed ? 'changed' : shown === null ? 'unmapped' : undefined}>
      <th scope="row">
        <span className="account-id" translate="no">
          {a.id}
        </span>{' '}
        {a.name}
        <small>
          {a.kind === 'balance' ? 'Balance sheet' : a.kind === 'revenue' ? 'Revenue' : 'Expense'}
          {a.typeText === '' ? null : <> · file type “{a.typeText}”</>}
        </small>
      </th>
      <td className="amount">{a.display}</td>
      <td className="line-cell">
        {editable ? (
          <select
            aria-label={`Form line for account ${a.id} ${a.name}`}
            value={shown ?? ''}
            disabled={disabled}
            aria-invalid={shown === null || !fits}
            onChange={(event) => onChoose(a.id, event.target.value)}
          >
            <option value="">No line</option>
            {fits ? null : <option value={shown!}>{lineText(shown)} (does not fit)</option>}
            {groups.map((g) => (
              <optgroup key={g.label} label={g.label}>
                {g.options.map((l) => (
                  <option key={l.id} value={l.id}>
                    {lineName(l)} · {l.label}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
        ) : (
          <span className={shown === null ? 'status bad' : undefined}>{lineText(shown)}</span>
        )}
        {changed ? <small className="unsaved">Not saved</small> : null}
        {a.agentName !== null && !changed ? <small className="agent-tag">Set by agent {a.agentName}</small> : null}
      </td>
      <td className="suggestion">{suggestion === null ? <span className="muted">None: choose</span> : lineName(suggestion)}</td>
    </tr>
  );
}

const SCHEDULES = [
  { schedule: 'Page 1', title: 'Page 1: income and deductions', note: 'Lines 1a–28. Line 28 is taxable income before the net operating loss and special deductions.' },
  { schedule: 'Schedule L', title: 'Schedule L: balance sheet, end of year', note: 'Lines with “Less” are subtracted from the line above them.' },
  { schedule: 'Schedule M-2', title: 'Schedule M-2: unappropriated retained earnings', note: 'Line 2 is net income per books; line 8 carries to Schedule L line 25.' },
] as const;

interface FormLinesProps {
  readonly form: FormView;
  /** Null while loading; the download waits for it. */
  readonly snapshot: Snapshot | null;
  readonly accounts: readonly MappedAccount[];
}

function FormLines({ form, snapshot, accounts }: FormLinesProps) {
  return (
    <section className="panel form-view" aria-labelledby="form-title">
      <div className="panel-head">
        <div>
          <p className="eyebrow">02 / FORM</p>
          <h2 id="form-title" tabIndex={-1}>
            {form.catalog.form} ({form.catalog.taxYear})
          </h2>
        </div>
        <div className="head-actions">
          <span className="badge">Mapping revision {form.mappingRevision}</span>
          {snapshot !== null && snapshot.verified ? <DownloadReconciliation snapshot={snapshot} accounts={accounts} form={form} /> : null}
        </div>
      </div>
      <p className="panel-copy">
        Open a line to see the accounts and adjustments behind it. Adjustments from the bridge go to lines 20 and 26. The reconciliation workbook has every
        line recomputed by Excel from the accounts.
      </p>
      {SCHEDULES.map(({ schedule, title, note }) => (
        <div key={schedule} className="schedule">
          <h3>{title}</h3>
          <p className="panel-copy">{note}</p>
          <div className="table-wrap">
            <table className="form-lines">
              <thead>
                <tr>
                  <th scope="col">Line</th>
                  <th scope="col" className="left">
                    Description
                  </th>
                  <th scope="col">Amount</th>
                </tr>
              </thead>
              <tbody>
                {form.lines.filter((l) => l.schedule === schedule).map((l) => (
                  <FormLineRow key={l.id} line={l} />
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ))}
    </section>
  );
}

function FormLineRow({ line: l }: { readonly line: FormLineView }) {
  const computed = l.accepts === null;
  return (
    <tr className={computed ? 'total' : l.cents === '0' && l.sources.length === 0 ? 'zero' : undefined}>
      <th scope="row" translate="no">
        {l.line}
      </th>
      <td className="label-cell">
        {l.label}
        {l.formula === null ? null : <small>{l.formula}</small>}
        {l.sources.length === 0 ? null : (
          <details>
            <summary>
              {l.sources.length} {l.sources.length === 1 ? 'source' : 'sources'}
            </summary>
            <ul className="sources">
              {l.sources.map((s) => (
                <li key={`${s.kind}-${s.id}`}>
                  <span>
                    {s.kind === 'account' ? (
                      <span className="account-id" translate="no">
                        {s.id}
                      </span>
                    ) : (
                      <span className="source-kind">Adjustment</span>
                    )}{' '}
                    {s.label}
                  </span>
                  <span className="amount">{s.display}</span>
                </li>
              ))}
            </ul>
          </details>
        )}
      </td>
      <td className="amount">{l.display}</td>
    </tr>
  );
}
