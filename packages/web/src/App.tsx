import { useCallback, useMemo, useState } from 'react';
import type { Me } from './api.ts';
import { Form1120 } from './Form1120.tsx';
import { DemoNote } from './demo/DemoNote.tsx';
import { Import } from './Import.tsx';
import { DEMO } from './mode.ts';
import { Review } from './Review.tsx';
import { matchRoute, navigate, usePath } from './router.tsx';
import { ErrorPanel, Loading } from './screen.tsx';
import { clearToken, readToken, saveToken, SessionProvider, useApi, type Session } from './session.tsx';
import { SnapshotList } from './SnapshotList.tsx';
import { Start } from './Start.tsx';
import { TopBar } from './TopBar.tsx';

/** One local user for the test: no sign-in screen. Logins and access control come after the test. */
export function App() {
  const [token, setToken] = useState<string | null>(readToken);
  const [ended, setEnded] = useState(false);

  const start = useCallback((next: string) => {
    saveToken(next);
    setEnded(false);
    setToken(next);
  }, []);
  const end = useCallback(() => {
    clearToken();
    setEnded(true);
    setToken(null);
  }, []);

  if (token === null) return <Start ended={ended} onStart={start} />;
  return <Workspace token={token} onEnd={end} />;
}

function Workspace({ token, onEnd }: { readonly token: string; readonly onEnd: () => void }) {
  const me = useApi<Me>(token, '/v1/me', onEnd);
  const session = useMemo<Session | null>(
    () => (me.state.status === 'ready' ? { token, me: me.state.data, expire: onEnd } : null),
    [token, me.state, onEnd],
  );

  return (
    <>
      <a href="#main" className="skip">
        Skip to content
      </a>
      <TopBar />
      {DEMO ? <DemoNote /> : null}
      <main id="main" className="wrap">
        {me.state.status === 'loading' ? <Loading what="LedgeFast" /> : null}
        {me.state.status === 'error' ? <ErrorPanel error={me.state.error} heading="h1" /> : null}
        {session === null ? null : (
          <SessionProvider value={session}>
            <Screens />
          </SessionProvider>
        )}
      </main>
      <footer className="wrap">
        LedgeFast <span aria-hidden="true">·</span> An illustrative flat-rate model (21%). Not tax advice or a filing.{' '}
        {DEMO ? 'This demo keeps your data in this browser only.' : 'Your data stays on this computer.'}
      </footer>
    </>
  );
}

function Screens() {
  const route = matchRoute(usePath());
  if (route.screen === 'review') return <Review key={route.snapshotId} snapshotId={route.snapshotId} />;
  if (route.screen === 'form') return <Form1120 key={route.snapshotId} snapshotId={route.snapshotId} />;
  if (route.screen === 'list') return <SnapshotList />;
  if (route.screen === 'import') return <Import />;
  return (
    <section className="panel" role="alert">
      <h1>Page not found</h1>
      <p className="panel-copy">There is nothing at this address.</p>
      <button className="quiet" type="button" onClick={() => navigate('/')}>
        Go to snapshots
      </button>
    </section>
  );
}
