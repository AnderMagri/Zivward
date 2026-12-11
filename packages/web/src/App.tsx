import { useCallback, useMemo, useState } from 'react';
import type { Me } from './api.ts';
import { ROLE_LABEL } from './format.ts';
import { Review } from './Review.tsx';
import { matchRoute, navigate, usePath } from './router.tsx';
import { ErrorPanel, Loading } from './screen.tsx';
import { clearToken, readToken, saveToken, SessionProvider, useApi, type Session } from './session.tsx';
import { SignIn } from './SignIn.tsx';
import { SnapshotList } from './SnapshotList.tsx';
import { TopBar } from './TopBar.tsx';

export function App() {
  const [token, setToken] = useState<string | null>(readToken);
  const [notice, setNotice] = useState<string | null>(null);

  const end = useCallback((message: string | null) => {
    clearToken();
    setNotice(message);
    setToken(null);
  }, []);

  if (token === null) {
    return (
      <SignIn
        notice={notice}
        onSignIn={(chosen) => {
          saveToken(chosen);
          setNotice(null);
          setToken(chosen);
        }}
      />
    );
  }
  return <SignedIn token={token} onEnd={end} />;
}

function SignedIn({ token, onEnd }: { readonly token: string; readonly onEnd: (message: string | null) => void }) {
  const expire = useCallback(() => onEnd('Your session ended. Sign in again.'), [onEnd]);
  const me = useApi<Me>(token, '/v1/me', expire);
  const session = useMemo<Session | null>(
    () => (me.state.status === 'ready' ? { token, me: me.state.data, signOut: () => onEnd(null), expire } : null),
    [token, me.state, onEnd, expire],
  );

  return (
    <>
      <a href="#main" className="skip">
        Skip to content
      </a>
      <TopBar>
        {session === null ? null : (
          <>
            <span className="who-am-i" title={session.me.displayName}>
              <span>{session.me.displayName}</span>
              <span className="role">{session.me.agentName === null ? ROLE_LABEL[session.me.role] : `Agent · ${session.me.agentName}`}</span>
            </span>
            <span className="fy">{session.me.tenantName}</span>
            <button className="theme" type="button" onClick={session.signOut}>
              Sign out
            </button>
          </>
        )}
      </TopBar>
      <main id="main" className="wrap">
        {me.state.status === 'loading' ? <Loading what="your account" /> : null}
        {me.state.status === 'error' ? <ErrorPanel error={me.state.error} heading="h1" /> : null}
        {session === null ? null : (
          <SessionProvider value={session}>
            <Screens />
          </SessionProvider>
        )}
      </main>
      <footer className="wrap">
        LedgeFast <span aria-hidden="true">·</span> Synthetic data and an illustrative flat-rate model. Not tax advice or a filing.
      </footer>
    </>
  );
}

function Screens() {
  const route = matchRoute(usePath());
  if (route.screen === 'review') return <Review key={route.snapshotId} snapshotId={route.snapshotId} />;
  if (route.screen === 'list') return <SnapshotList />;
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
