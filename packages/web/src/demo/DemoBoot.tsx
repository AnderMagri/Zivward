/* The demo's first screen: starts the in-page database, then shows the app. Loaded only by the demo build. */
import { useEffect, useState } from 'react';
import { App } from '../App.tsx';
import { TopBar } from '../TopBar.tsx';
import { startDemo, type BootState } from './backend.ts';
import { resetDemo } from './store.ts';

type State = BootState | { readonly kind: 'ready' } | { readonly kind: 'failed'; readonly message: string };

export function DemoBoot() {
  const [state, setState] = useState<State>({ kind: 'starting', message: 'Loading…' });

  useEffect(() => {
    startDemo(setState).then(
      () => setState({ kind: 'ready' }),
      (error: unknown) => setState({ kind: 'failed', message: error instanceof Error ? error.message : String(error) }),
    );
  }, []);

  useEffect(() => {
    if (state.kind !== 'ready') document.title = 'LedgeFast demo';
  }, [state.kind]);

  if (state.kind === 'ready') return <App />;
  return (
    <>
      <TopBar />
      <main id="main" className="wrap">
        <section className="panel start" aria-labelledby="boot-title">
          <p className="eyebrow">DEMO</p>
          <h1 id="boot-title">LedgeFast</h1>
          {state.kind === 'starting' ? (
            <p className="panel-copy" role="status">
              {state.message}
            </p>
          ) : null}
          {state.kind === 'busy' ? (
            <p className="notice" role="status">
              LedgeFast is open in another tab of this browser. The demo keeps one copy of its data in this browser, so it runs in one tab at a time.
              Close the other tab and this one opens by itself.
            </p>
          ) : null}
          {state.kind === 'failed' ? (
            <div className="panel-copy" role="alert">
              <p className="error">The demo could not start: {state.message}.</p>
              <p>Reload to try again. If it still fails, reset the demo: this deletes the demo data kept in this browser.</p>
              <div className="actions">
                <button className="primary" type="button" onClick={() => location.reload()}>
                  Reload
                </button>
                <button className="quiet" type="button" onClick={() => void resetDemo()}>
                  Reset demo data
                </button>
              </div>
            </div>
          ) : null}
        </section>
      </main>
    </>
  );
}
