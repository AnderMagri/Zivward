/* Opens the local test without a sign-in: the API's dev runner seeds one local user, and this screen picks up its
   token from /dev/identities (served only by the Vite dev server). Logins and access control come after the test. */
import { useEffect, useState } from 'react';
import { DEMO } from './mode.ts';
import { TopBar } from './TopBar.tsx';

interface LocalIdentity { readonly token: string }
type Load = { readonly status: 'loading' } | { readonly status: 'ready'; readonly token: string } | { readonly status: 'unavailable' };

/**
 * `ended` is true when the server stopped accepting the saved token (for example after the local data was reset).
 * Then the user continues with a click instead of automatically, so a mismatch can never loop.
 */
export function Start({ ended, onStart }: { readonly ended: boolean; readonly onStart: (token: string) => void }) {
  const [load, setLoad] = useState<Load>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    fetch('/dev/identities', { signal: controller.signal, cache: 'no-store' })
      .then(async (response) => {
        const body = (await response.json()) as { identities?: LocalIdentity[] };
        const token = response.ok ? body.identities?.[0]?.token : undefined;
        if (token === undefined) return setLoad({ status: 'unavailable' });
        if (ended) return setLoad({ status: 'ready', token });
        onStart(token);
      })
      .catch(() => {
        if (!controller.signal.aborted) setLoad({ status: 'unavailable' });
      });
    return () => controller.abort();
  }, [attempt, ended, onStart]);

  useEffect(() => {
    document.title = 'LedgeFast';
  }, []);

  return (
    <>
      <a href="#main" className="skip">
        Skip to content
      </a>
      <TopBar />
      <main id="main" className="wrap">
        <section className="panel start" aria-labelledby="start-title">
          <p className="eyebrow">{DEMO ? 'DEMO' : 'LOCAL TEST'}</p>
          <h1 id="start-title">LedgeFast</h1>
          {load.status === 'loading' ? (
            <p className="panel-copy" role="status">
              Opening…
            </p>
          ) : null}
          {load.status === 'ready' ? (
            <>
              <p className="notice" role="status">
                {DEMO ? 'The demo data was reset.' : 'The local app restarted or its data was reset.'}
              </p>
              <button className="primary" type="button" onClick={() => onStart(load.token)}>
                Continue
              </button>
            </>
          ) : null}
          {load.status === 'unavailable' ? (
            <div className="panel-copy">
              <p>LedgeFast is not running. From the repository folder, start it with</p>
              <pre className="command" translate="no">
                npm run dev
              </pre>
              <button className="quiet" type="button" onClick={() => setAttempt((n) => n + 1)}>
                Try again
              </button>
            </div>
          ) : null}
        </section>
      </main>
    </>
  );
}
