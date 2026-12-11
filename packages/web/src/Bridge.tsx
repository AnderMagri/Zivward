/* The book-to-tax bridge and its adjustment editor. Edits name the revision being edited (If-Match) and carry an
   idempotency key, so a retry after a network failure is never applied twice and a stale screen never overwrites. */
import { useEffect, useRef, useState, useTransition, type FormEvent } from 'react';
import { ApiError, request, type Adjustment, type EditResult, type Snapshot } from './api.ts';
import { rateLabel, readAmount, usd } from './format.ts';
import { useSession } from './session.tsx';

export interface SavedEdit {
  readonly adjustmentId: string;
  readonly cents: string;
  readonly result: EditResult;
}

interface BridgeProps {
  readonly snapshot: Snapshot;
  readonly editable: boolean;
  readonly busy: boolean;
  readonly onSaved: (saved: SavedEdit) => void;
  readonly onReloadRequested: () => void;
}

export function Bridge({ snapshot, editable, busy, onSaved, onReloadRequested }: BridgeProps) {
  const [editing, setEditing] = useState<string | null>(null);
  const figures = snapshot.result.figures.display;
  const shown = snapshot.verified;
  const adjustment = snapshot.adjustments.find((a) => a.id === editing) ?? null;

  function closeEditor(focusId: string) {
    setEditing(null);
    requestAnimationFrame(() => document.getElementById(`edit-${focusId}`)?.focus());
  }

  return (
    <section className="panel bridge" aria-labelledby="bridge-title">
      <div className="panel-head">
        <div>
          <p className="eyebrow">01 / RECONCILIATION</p>
          <h2 id="bridge-title">Book-to-tax bridge</h2>
        </div>
        <span className="badge">{rateLabel(snapshot.rateBps)} demo rate</span>
      </div>
      <p className="panel-copy">
        {editable ? 'Change an adjustment to see the result, the recheck and the audit log update.' : 'Your role can read this bridge but not change it.'}
      </p>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th scope="col">Line item</th>
              <th scope="col">Amount</th>
              {editable ? (
                <th scope="col">
                  <span className="sr">Action</span>
                </th>
              ) : null}
            </tr>
          </thead>
          <tbody>
            <tr>
              <th scope="row">Book income</th>
              <td>{shown ? figures.bookIncome : 'Withheld'}</td>
              {editable ? <td /> : null}
            </tr>
            {snapshot.adjustments.map((a) => (
              <tr key={a.id} className={a.id === editing ? 'editing' : undefined}>
                <th scope="row">{a.label || a.id}</th>
                <td>{a.display}</td>
                {editable ? (
                  <td>
                    <button
                      id={`edit-${a.id}`}
                      className="quiet small"
                      type="button"
                      aria-expanded={a.id === editing}
                      aria-controls="edit-form"
                      onClick={() => setEditing(a.id === editing ? null : a.id)}
                    >
                      Edit<span className="sr"> {a.label || a.id}</span>
                    </button>
                  </td>
                ) : null}
              </tr>
            ))}
            <tr className="total">
              <th scope="row">Taxable income</th>
              <td>{shown ? figures.taxableIncome : 'Withheld'}</td>
              {editable ? <td /> : null}
            </tr>
          </tbody>
        </table>
      </div>
      {editable && adjustment ? (
        <EditForm
          key={adjustment.id}
          snapshot={snapshot}
          adjustment={adjustment}
          busy={busy}
          onCancel={() => closeEditor(adjustment.id)}
          onSaved={(saved) => {
            onSaved(saved);
            closeEditor(adjustment.id);
          }}
          onReloadRequested={onReloadRequested}
        />
      ) : null}
    </section>
  );
}

interface EditFormProps {
  readonly snapshot: Snapshot;
  readonly adjustment: Adjustment;
  readonly busy: boolean;
  readonly onCancel: () => void;
  readonly onSaved: (saved: SavedEdit) => void;
  readonly onReloadRequested: () => void;
}

interface Attempt { readonly key: string; readonly cents: string; readonly revision: number }

function EditForm({ snapshot, adjustment, busy, onCancel, onSaved, onReloadRequested }: EditFormProps) {
  const { token, expire } = useSession();
  const [value, setValue] = useState(adjustment.display);
  const [error, setError] = useState<string | null>(null);
  const [conflict, setConflict] = useState<number | null>(null);
  const [saving, startSaving] = useTransition();
  const input = useRef<HTMLInputElement>(null);
  // The same change to the same revision reuses its key, so a retry after a lost response is not applied twice.
  const attempt = useRef<Attempt | null>(null);

  useEffect(() => {
    input.current?.focus();
    input.current?.select();
  }, []);

  // Warn before the tab is closed or reloaded with a typed amount that was not saved.
  const unsaved = value !== adjustment.display;
  useEffect(() => {
    if (!unsaved) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    addEventListener('beforeunload', warn);
    return () => removeEventListener('beforeunload', warn);
  }, [unsaved]);

  // Once the latest figures are loaded, the conflict notice has done its job.
  const staleConflict = conflict !== null && snapshot.revision >= conflict;
  const conflictShown = conflict !== null && !staleConflict;

  function keyFor(cents: string): string {
    const previous = attempt.current;
    if (previous && previous.cents === cents && previous.revision === snapshot.revision) return previous.key;
    const key = crypto.randomUUID();
    attempt.current = { key, cents, revision: snapshot.revision };
    return key;
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const amount = readAmount(value);
    if (!amount.ok) {
      setError(amount.message);
      input.current?.focus();
      return;
    }
    const cents = amount.cents.toString();
    if (cents === adjustment.cents) {
      setError(`That is already the amount (${usd(cents)}). Change it, or cancel.`);
      input.current?.focus();
      return;
    }
    setError(null);
    setConflict(null);
    const idempotencyKey = keyFor(cents);
    const revision = snapshot.revision;
    startSaving(async () => {
      try {
        const result = await request<EditResult>(token, `/v1/snapshots/${snapshot.id}/edits`, {
          method: 'POST',
          body: { adjustmentId: adjustment.id, cents },
          headers: { 'if-match': `"${revision}"`, 'idempotency-key': idempotencyKey },
        });
        attempt.current = null;
        startSaving(() => onSaved({ adjustmentId: adjustment.id, cents, result }));
      } catch (caught) {
        startSaving(() => {
          if (caught instanceof ApiError) {
            if (caught.status === 401) return expire();
            if (caught.status === 409 && caught.currentRevision !== undefined) return setConflict(caught.currentRevision);
            return setError(caught.message);
          }
          setError('The server could not be reached. Your change may not have been saved. Try again: it will not be applied twice.');
        });
      }
    });
  }

  const describedBy = ['edit-help', error === null ? null : 'edit-error'].filter(Boolean).join(' ');
  return (
    <form id="edit-form" className="editor" onSubmit={submit} aria-busy={saving} noValidate>
      <div className="field">
        <label htmlFor="edit-amount">New amount for “{adjustment.label || adjustment.id}” (USD)</label>
        <input
          ref={input}
          id="edit-amount"
          name="amount"
          type="text"
          // No inputMode="decimal": the iOS decimal keypad has no minus key, and deductions are negative.
          autoComplete="off"
          spellCheck={false}
          value={value}
          onChange={(event) => setValue(event.target.value)}
          aria-invalid={error !== null}
          aria-describedby={describedBy}
        />
        <small id="edit-help">Currently {adjustment.display}. Use a minus sign for amounts that reduce taxable income.</small>
      </div>
      <div className="editor-actions">
        <button className="primary" type="submit" disabled={saving || busy}>
          {saving ? 'Saving…' : 'Apply change'}
        </button>
        <button className="quiet" type="button" onClick={onCancel}>
          Cancel
        </button>
      </div>
      {error === null ? null : (
        <p id="edit-error" className="error" role="alert">
          {error}
        </p>
      )}
      {conflictShown ? (
        <div className="conflict" role="alert">
          <p>
            Someone else changed this snapshot while you were editing. It is now at revision {conflict}; you were looking at revision{' '}
            {snapshot.revision}. Your change was not saved.
          </p>
          <button className="quiet" type="button" onClick={onReloadRequested}>
            Load the latest figures
          </button>
        </div>
      ) : null}
    </form>
  );
}
