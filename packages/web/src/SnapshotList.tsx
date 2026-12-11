import type { SnapshotList as List } from './api.ts';
import { BASIS_LABEL, formatPeriod } from './format.ts';
import { Link, snapshotPath } from './router.tsx';
import { IMPORT_PATH } from './routes.ts';
import { useSessionApi } from './session.tsx';
import { ErrorPanel, Loading, useScreen } from './screen.tsx';

export function SnapshotList() {
  const heading = useScreen('Snapshots');
  const { state } = useSessionApi<List>('/v1/snapshots');

  return (
    <>
      <div className="hero">
        <div>
          <p className="eyebrow">TAX REVIEW / SNAPSHOTS</p>
          <h1 ref={heading} tabIndex={-1}>
            Snapshots
          </h1>
          <p>Each snapshot is a fixed copy of a company’s books for one period. Open one to review its figures, or import your own trial balance.</p>
        </div>
        <Link to={IMPORT_PATH} className="primary link-button">
          Import a trial balance
        </Link>
      </div>
      {state.status === 'loading' ? <Loading what="snapshots" /> : null}
      {state.status === 'error' ? <ErrorPanel error={state.error} /> : null}
      {state.status === 'ready' ? (
        <section className="panel" aria-labelledby="list-title">
          <div className="panel-head">
            <div>
              <p className="eyebrow">YOUR FIRM</p>
              <h2 id="list-title">Snapshots by period</h2>
            </div>
            <span className="badge">{state.data.snapshots.length}{state.data.truncated ? '+' : ''} shown</span>
          </div>
          {state.data.snapshots.length === 0 ? (
            <p className="panel-copy">No snapshots yet. Import a trial balance to create one.</p>
          ) : (
            <div className="table-wrap">
              <table className="snapshot-table">
                <thead>
                  <tr>
                    <th scope="col">Company</th>
                    <th scope="col">Period end</th>
                    <th scope="col">Basis</th>
                    <th scope="col">Revision</th>
                    <th scope="col">Figures</th>
                  </tr>
                </thead>
                <tbody>
                  {state.data.snapshots.map((s) => (
                    <tr key={s.id}>
                      <th scope="row">
                        <Link to={snapshotPath(s.id)} className="row-link">
                          {s.companyName}
                        </Link>
                        {s.label === '' ? null : <small>{s.label}</small>}
                      </th>
                      <td>{formatPeriod(s.periodEnd)}</td>
                      <td>{BASIS_LABEL[s.basis]}</td>
                      <td>{s.revision}</td>
                      <td>{s.verified ? <span className="status ok">Verified</span> : <span className="status bad">Withheld</span>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {state.data.truncated ? <p className="panel-copy">Showing the 200 most recent periods. Search and paging come with more snapshots.</p> : null}
        </section>
      ) : null}
    </>
  );
}
