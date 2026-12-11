/* Import a trial balance: choose a CSV or Excel file, check every account and total against the file, give each
   account a type and enter the three book-to-tax amounts, preview the figures with the same engine the server uses,
   then save it as a snapshot. The file is read in this browser; nothing is sent until "Create snapshot". */
import { useMemo, useState, useTransition, type ChangeEvent, type FormEvent } from 'react';
import {
  BRIDGE_LINES,
  createBook,
  depreciationAccounts,
  formatUSD,
  readTrialBalance,
  toBook,
  type AccountKind,
  type BridgeLineId,
  type Cents,
  type Figures,
  type ImportedBook,
  type Problem,
  type TrialBalance,
} from '@zivward/engine';
import sheetJsUrl from '../../../ledgerfast/vendor/xlsx.mini.min.js?url';
import { ApiError, request, type CompanySummary, type Snapshot } from './api.ts';
import { HARBOR_LANE, type Preset } from './demo/sample.ts';
import { formatPeriod, readAmount } from './format.ts';
import { DEMO } from './mode.ts';
import { navigate, snapshotPath } from './router.tsx';
import { useScreen } from './screen.tsx';
import { useSession, useSessionApi } from './session.tsx';
import { FileProblem, loadFile, type LoadedFile, type Workbook } from './sheet.ts';

const RATE_BPS = 2100;
const KIND_OPTIONS: readonly { readonly value: AccountKind; readonly label: string }[] = [
  { value: 'revenue', label: 'Revenue' },
  { value: 'expense', label: 'Expense' },
  { value: 'balance', label: 'Balance sheet' },
];
const BRIDGE_HELP: Readonly<Record<BridgeLineId, string>> = {
  'book-dep': 'The depreciation expense in these books. It is added back.',
  'tax-dep': 'Depreciation allowed for tax. It is subtracted.',
  'non-deduct': 'Expenses in these books that are not deductible, such as fines or part of meals. They are added back.',
};
const FIGURE_ROWS: readonly { readonly name: keyof Figures; readonly label: string }[] = [
  { name: 'revenue', label: 'Revenue' },
  { name: 'expenses', label: 'Expenses' },
  { name: 'bookIncome', label: 'Book income' },
  { name: 'netAdjustments', label: 'Net adjustments' },
  { name: 'taxableIncome', label: 'Taxable income' },
  { name: 'illustrativeTax', label: 'Illustrative federal tax (21%)' },
];

/** `preset`: details to fill in, for the demo's sample file. */
type Loaded = LoadedFile & { readonly workbook: Workbook | null; readonly preset?: Preset };

export function Import() {
  const heading = useScreen('Import a trial balance');
  const [file, setFile] = useState<Loaded | null>(null);
  // Each chosen file starts a fresh check: types and amounts entered for an earlier file are not carried over.
  const [loads, setLoads] = useState(0);
  const [fileError, setFileError] = useState<string | null>(null);
  const [reading, startReading] = useTransition();

  function choose(event: ChangeEvent<HTMLInputElement>) {
    const chosen = event.target.files?.[0];
    event.target.value = ''; // so choosing the same file again, after fixing it, reads it again
    if (chosen !== undefined) read(chosen);
  }

  function read(chosen: File, preset?: Preset) {
    setFileError(null);
    startReading(async () => {
      try {
        const loaded = await loadFile(chosen, sheetJsUrl);
        startReading(() => {
          setFile(preset === undefined ? loaded : { ...loaded, preset });
          setLoads((n) => n + 1);
        });
      } catch (error) {
        startReading(() => {
          setFile(null);
          setFileError(error instanceof FileProblem || (error instanceof Error && error.name === 'CsvError') ? error.message : `The file could not be read (${error instanceof Error ? error.message : 'unknown error'}).`);
        });
      }
    });
  }

  function chooseSheet(sheet: string) {
    if (file?.workbook == null) return;
    try {
      setFile({ ...file, sheet, grid: file.workbook.grid(sheet) });
      setFileError(null);
    } catch (error) {
      setFileError(error instanceof Error ? error.message : 'That sheet could not be read.');
    }
  }

  return (
    <>
      <div className="hero">
        <div>
          <p className="eyebrow">TAX REVIEW / IMPORT</p>
          <h1 ref={heading} tabIndex={-1}>
            Import a trial balance
          </h1>
          <p>
            A CSV or Excel (.xlsx) file with an Account column and either Debit and Credit columns or one Balance column. Every amount is read
            exactly to the cent; anything that cannot be read exactly is listed with its row, and nothing is saved until the file is right.
          </p>
        </div>
      </div>

      <section className="panel" aria-labelledby="file-title">
        <p className="eyebrow">01 / FILE</p>
        <h2 id="file-title">Choose the file</h2>
        <div className="field file-field">
          <label htmlFor="tb-file">Trial balance (.csv or .xlsx, up to 8 MB)</label>
          <input id="tb-file" type="file" accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" onChange={choose} aria-describedby="tb-file-help" />
          <small id="tb-file-help">
            {DEMO
              ? 'The file is read in this browser and saved here when you create the snapshot. It is never uploaded.'
              : 'The file is read in this browser. It is sent to the local LedgeFast server only when you create the snapshot.'}
          </small>
        </div>
        {DEMO ? (
          <div className="sample">
            <p>
              No trial balance to hand? Try Harbor Lane Supply Co., a made-up distributor with 48 accounts. Its details are filled in from its
              answer key, which expects taxable income of {HARBOR_LANE.expected.taxableIncome} and illustrative tax of {HARBOR_LANE.expected.tax}.
            </p>
            <button
              className="quiet"
              type="button"
              disabled={reading}
              onClick={() => read(new File([HARBOR_LANE.csv], HARBOR_LANE.fileName, { type: 'text/csv' }), HARBOR_LANE.preset)}
            >
              Use the Harbor Lane sample
            </button>
            <small>
              Or download it and choose it above:{' '}
              <a href={HARBOR_LANE.files.csv} download>
                CSV
              </a>{' '}
              ·{' '}
              <a href={HARBOR_LANE.files.xlsx} download>
                Excel
              </a>
              . Three copies with one mistake each, which must be refused:{' '}
              {HARBOR_LANE.files.refused.map(({ href, label }, i) => (
                <span key={href}>
                  {i > 0 ? ' · ' : null}
                  <a href={href} download>
                    {label}
                  </a>
                </span>
              ))}
              .
            </small>
          </div>
        ) : null}
        {reading ? <p className="panel-copy" role="status">Reading the file…</p> : null}
        {fileError === null ? null : (
          <p className="error" role="alert">
            {fileError}
          </p>
        )}
        {file !== null && file.sheetNames.length > 1 ? (
          <div className="field sheet-field">
            <label htmlFor="tb-sheet">Sheet</label>
            <select id="tb-sheet" value={file.sheet ?? ''} onChange={(event) => chooseSheet(event.target.value)}>
              {file.sheetNames.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>
          </div>
        ) : null}
      </section>

      {file === null ? null : <ReadFile key={`${loads}|${file.sheet ?? ''}`} file={file} />}
    </>
  );
}

function ReadFile({ file }: { readonly file: Loaded }) {
  const read = useMemo(() => readTrialBalance(file.grid), [file.grid]);
  const where = file.sheet === null ? file.fileName : `${file.fileName}, sheet ${file.sheet}`;
  if (!read.ok) return <Problems where={where} problems={read.problems} />;
  return <Review where={where} fileName={file.fileName} tb={read.trialBalance} preset={file.preset} />;
}

function Problems({ where, problems }: { readonly where: string; readonly problems: readonly Problem[] }) {
  return (
    <section className="panel problems" aria-labelledby="problems-title" role="alert">
      <p className="eyebrow">02 / CHECK</p>
      <h2 id="problems-title">The file cannot be imported yet</h2>
      <p className="panel-copy">
        {where}: {problems.length === 1 ? 'one problem' : `${problems.length}${problems.length === 50 ? '+' : ''} problems`}. Fix {problems.length === 1 ? 'it' : 'them'} in the file and choose it again.
      </p>
      <ul className="problem-list">
        {problems.map((p, i) => (
          <li key={i}>{p.message}</li>
        ))}
      </ul>
    </section>
  );
}

interface FormState {
  /** An existing company's ID, or '' for a new company named in `company`. */
  readonly companyId: string;
  readonly company: string;
  readonly periodEnd: string;
  readonly label: string;
  readonly bridge: Readonly<Record<BridgeLineId, string>>;
}

/** The three amounts as positive cents, or an error message per line. */
function readBridge(bridge: FormState['bridge']): { readonly cents: Record<BridgeLineId, Cents> | null; readonly errors: Partial<Record<BridgeLineId, string>> } {
  const cents = {} as Record<BridgeLineId, Cents>;
  const errors: Partial<Record<BridgeLineId, string>> = {};
  for (const { id, sign } of BRIDGE_LINES) {
    const text = bridge[id];
    if (text.trim() === '') {
      errors[id] = 'Enter an amount, or 0 if there is none.';
      continue;
    }
    const amount = readAmount(text);
    if (!amount.ok) errors[id] = amount.message;
    else if (amount.cents < 0n && sign > 0n) errors[id] = 'Enter a positive amount: this line is added.';
    else cents[id] = amount.cents < 0n ? -amount.cents : amount.cents; // a deduction may be typed with its minus sign
  }
  return { cents: Object.keys(errors).length === 0 ? cents : null, errors };
}

function Review({ where, fileName, tb, preset }: { readonly where: string; readonly fileName: string; readonly tb: TrialBalance; readonly preset?: Preset | undefined }) {
  const { token, expire } = useSession();
  const [chosen, setChosen] = useState<ReadonlyMap<string, AccountKind>>(() => new Map());
  const companies = useSessionApi<{ companies: readonly CompanySummary[] }>('/v1/companies');
  const known = companies.state.status === 'ready' ? companies.state.data.companies : [];
  const [form, setForm] = useState<FormState>({
    companyId: '',
    company: preset?.company ?? '',
    periodEnd: preset?.periodEnd ?? '',
    label: fileName.replace(/\.(csv|xlsx|txt)$/i, ''),
    bridge: preset?.bridge ?? { 'book-dep': '', 'tax-dep': '', 'non-deduct': '' },
  });
  const [submitted, setSubmitted] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saving, startSaving] = useTransition();

  const kindOf = (id: string, fileKind: AccountKind | null) => chosen.get(id) ?? fileKind;
  const untyped = tb.accounts.filter((a) => kindOf(a.id, a.kind) === null);
  const bridge = useMemo(() => readBridge(form.bridge), [form.bridge]);
  const hints = useMemo(() => depreciationAccounts(tb, chosen), [tb, chosen]);
  const companyError = form.companyId === '' && form.company.trim() === '' ? 'Enter the company name.' : null;
  const periodError = /^\d{4}-\d{2}-\d{2}$/.test(form.periodEnd) ? null : 'Enter the last day of the period.';

  // The preview runs the same engine and recheck the server runs; the server computes again when it saves.
  const preview = useMemo((): { readonly book: ImportedBook; readonly figures: Figures; readonly matched: boolean } | { readonly error: string } | null => {
    if (untyped.length > 0 || bridge.cents === null) return null;
    try {
      const book = toBook(tb, chosen, bridge.cents);
      const engine = createBook({ ...book, rateBps: RATE_BPS });
      return { book, figures: engine.current().figures, matched: engine.verify().status === 'matched' };
    } catch (error) {
      return { error: error instanceof Error ? error.message : 'The figures could not be computed.' };
    }
  }, [tb, chosen, bridge.cents, untyped.length]);

  const setBridge = (id: BridgeLineId, value: string) => setForm((f) => ({ ...f, bridge: { ...f.bridge, [id]: value } }));
  const show = (error: string | null) => (submitted ? error : null);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmitted(true);
    setSaveError(null);
    if (untyped.length > 0 || companyError !== null || periodError !== null || preview === null || 'error' in preview || !preview.matched) {
      // Focus moves to the first field that needs attention once the messages render.
      requestAnimationFrame(() => document.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus());
      return;
    }
    const { book } = preview;
    startSaving(async () => {
      try {
        // An existing company keeps its form mapping; a new one starts without.
        const companyId = form.companyId !== '' ? form.companyId : (await request<{ id: string }>(token, '/v1/companies', { method: 'POST', body: { name: form.company.trim() } })).id;
        const snapshot = await request<Snapshot>(token, '/v1/snapshots', {
          method: 'POST',
          body: {
            companyId,
            periodEnd: form.periodEnd,
            basis: 'accrual',
            label: form.label.trim(),
            rateBps: RATE_BPS,
            accounts: book.accounts,
            rows: book.rows.map((r) => ({ account: r.account, region: r.region, cents: r.cents.toString() })),
            adjustments: book.adjustments.map((a) => ({ id: a.id, label: a.label, cents: a.cents.toString() })),
          },
        });
        startSaving(() => navigate(snapshotPath(snapshot.id)));
      } catch (error) {
        startSaving(() => {
          if (error instanceof ApiError && error.status === 401) return expire();
          setSaveError(error instanceof ApiError ? error.message : DEMO ? 'The snapshot could not be saved in this browser. Try again.' : 'The local server could not be reached. Check that LedgeFast is running, then try again.');
        });
      }
    });
  }

  const typedFromFile = tb.accounts.length - tb.accounts.filter((a) => a.kind === null).length;
  return (
    <form onSubmit={submit} noValidate aria-busy={saving}>
      <section className="panel" aria-labelledby="check-title">
        <div className="panel-head">
          <div>
            <p className="eyebrow">02 / CHECK AGAINST YOUR FILE</p>
            <h2 id="check-title">{tb.accounts.length.toLocaleString('en-US')} accounts read</h2>
          </div>
          <span className="badge">Balanced</span>
        </div>
        <p className="panel-copy">
          {where}: header in row {tb.headerRow}, {tb.lines.length.toLocaleString('en-US')} account {tb.lines.length === 1 ? 'row' : 'rows'}.{' '}
          {tb.layout === 'signed' ? 'One Balance column (debits positive, credits negative).' : 'Debit and Credit columns.'}
        </p>
        <dl className="totals">
          <div>
            <dt>Total debits</dt>
            <dd>{formatUSD(tb.totalDebit)}</dd>
          </div>
          <div>
            <dt>Total credits</dt>
            <dd>{formatUSD(tb.totalCredit)}</dd>
          </div>
          <div>
            <dt>Difference</dt>
            <dd>$0</dd>
          </div>
        </dl>
        {tb.notes.length === 0 ? null : (
          <ul className="note-list">
            {tb.notes.map((note) => (
              <li key={note}>{note}</li>
            ))}
          </ul>
        )}
        <h3 id="types-title">Account types</h3>
        <p className="panel-copy">
          {typedFromFile === tb.accounts.length
            ? 'Every account has a type from the file. Change any that are wrong.'
            : `${typedFromFile} of ${tb.accounts.length} accounts have a type from the file. Choose the rest: revenue and expense accounts make up book income; balance-sheet accounts do not enter it.`}
        </p>
        {!submitted || untyped.length === 0 ? null : (
          <p className="error" role="alert">
            Choose a type for {untyped.length === 1 ? 'one account' : `${untyped.length} accounts`}.
          </p>
        )}
        <div className="table-wrap tb-table">
          <table>
            <thead>
              <tr>
                <th scope="col">Account</th>
                <th scope="col">Debit</th>
                <th scope="col">Credit</th>
                <th scope="col">Type</th>
              </tr>
            </thead>
            <tbody>
              {tb.accounts.map((a) => {
                const kind = kindOf(a.id, a.kind);
                const missing = submitted && kind === null;
                return (
                  <tr key={a.id}>
                    <th scope="row">
                      <span className="account-id" translate="no">
                        {a.id}
                      </span>{' '}
                      {a.name}
                      {a.lines > 1 ? <small>{a.lines} rows</small> : null}
                    </th>
                    <td className="amount">{a.debit === 0n ? '' : formatUSD(a.debit)}</td>
                    <td className="amount">{a.credit === 0n ? '' : formatUSD(a.credit)}</td>
                    <td>
                      <select
                        aria-label={`Type of account ${a.id}`}
                        value={kind ?? ''}
                        aria-invalid={missing}
                        onChange={(event) => {
                          const value = event.target.value as AccountKind;
                          setChosen((current) => new Map(current).set(a.id, value));
                        }}
                      >
                        {kind === null ? <option value="">{a.typeText === '' ? 'Choose…' : `Choose (file says “${a.typeText}”)`}</option> : null}
                        {KIND_OPTIONS.map((o) => (
                          <option key={o.value} value={o.value}>
                            {o.label}
                          </option>
                        ))}
                      </select>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      <section className="panel" aria-labelledby="details-title">
        <p className="eyebrow">03 / COMPANY AND BOOK-TO-TAX AMOUNTS</p>
        <h2 id="details-title">Details</h2>
        <div className="form-grid">
          {known.length === 0 ? null : (
            <div className="field">
              <label htmlFor="company-choice">Company</label>
              <select id="company-choice" value={form.companyId} aria-describedby="company-choice-help" onChange={(event) => setForm((f) => ({ ...f, companyId: event.target.value }))}>
                <option value="">New company</option>
                {known.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                    {c.latestPeriodEnd === null ? '' : ` (latest period ${formatPeriod(c.latestPeriodEnd)})`}
                  </option>
                ))}
              </select>
              <small id="company-choice-help">For a later period of a company already here, choose it: its Form 1120 mapping carries forward.</small>
            </div>
          )}
          {form.companyId !== '' ? null : (
            <TextField id="company" label="Company name" value={form.company} error={show(companyError)} onChange={(v) => setForm((f) => ({ ...f, company: v }))} autoComplete="organization" />
          )}
          <TextField id="period-end" label="Period end" type="date" value={form.periodEnd} error={show(periodError)} onChange={(v) => setForm((f) => ({ ...f, periodEnd: v }))} />
          <TextField id="label" label="Label (optional)" value={form.label} error={null} onChange={(v) => setForm((f) => ({ ...f, label: v.slice(0, 200) }))} />
        </div>
        <div className="form-grid">
          {BRIDGE_LINES.map(({ id, label }) => (
            <TextField
              key={id}
              id={`bridge-${id}`}
              label={`${label} (USD)`}
              value={form.bridge[id]}
              error={show(bridge.errors[id] ?? null)}
              help={
                id === 'book-dep' && hints.length > 0
                  ? `${BRIDGE_HELP[id]} In this file: ${hints.map((h) => `${h.id} ${h.name} ${formatUSD(h.cents)}`).join('; ')}.`
                  : BRIDGE_HELP[id]
              }
              onChange={(v) => setBridge(id, v)}
            />
          ))}
        </div>
      </section>

      <section className="panel" aria-labelledby="preview-title">
        <p className="eyebrow">04 / PREVIEW</p>
        <h2 id="preview-title">Figures</h2>
        {preview === null ? (
          <p className="panel-copy">The figures appear here once every account has a type and the three amounts are entered.</p>
        ) : 'error' in preview ? (
          <p className="error" role="alert">
            {preview.error}
          </p>
        ) : (
          <>
            <table className="preview-table">
              <tbody>
                {FIGURE_ROWS.map(({ name, label }) => (
                  <tr key={name} className={name === 'illustrativeTax' ? 'focal' : undefined}>
                    <th scope="row">{label}</th>
                    <td className="amount">{formatUSD(preview.figures[name])}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="panel-copy">
              {preview.matched ? 'The independent recheck matched these figures.' : 'The independent recheck did not match. Do not use these figures.'}{' '}
              {DEMO ? 'They are computed again when the snapshot is saved.' : 'The server computes them again when the snapshot is saved.'}
            </p>
          </>
        )}
        <div className="editor-actions submit-row">
          <button className="primary" type="submit" disabled={saving}>
            {saving ? 'Creating…' : 'Create snapshot'}
          </button>
        </div>
        {saveError === null ? null : (
          <p className="error" role="alert">
            {saveError}
          </p>
        )}
      </section>
    </form>
  );
}

interface TextFieldProps {
  readonly id: string;
  readonly label: string;
  readonly value: string;
  readonly error: string | null;
  readonly onChange: (value: string) => void;
  readonly help?: string;
  readonly type?: 'text' | 'date';
  readonly autoComplete?: string;
}

function TextField({ id, label, value, error, onChange, help, type = 'text', autoComplete = 'off' }: TextFieldProps) {
  const describedBy = [help === undefined ? null : `${id}-help`, error === null ? null : `${id}-error`].filter(Boolean).join(' ') || undefined;
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        name={id}
        type={type}
        autoComplete={autoComplete}
        spellCheck={false}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        aria-invalid={error !== null}
        aria-describedby={describedBy}
      />
      {help === undefined ? null : <small id={`${id}-help`}>{help}</small>}
      {error === null ? null : (
        <p id={`${id}-error`} className="error">
          {error}
        </p>
      )}
    </div>
  );
}
