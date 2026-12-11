import { useEffect, useState } from 'react';
import { devIdentityLabel } from './format.ts';
import { TopBar } from './TopBar.tsx';

interface DevIdentity { readonly token: string; readonly role: string; readonly agentName: string | null }
type Load = { readonly status: 'loading' } | { readonly status: 'ready'; readonly identities: readonly DevIdentity[] } | { readonly status: 'unavailable' };

/**
 * Local development sign-in: pick one of the demo logins the API's dev runner created.
 * A production build has no /dev/identities endpoint; there, single sign-on will take this screen's place.
 */
export function SignIn({ notice, onSignIn }: { readonly notice: string | null; readonly onSignIn: (token: string) => void }) {
  const [load, setLoad] = useState<Load>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    fetch('/dev/identities', { signal: controller.signal, cache: 'no-store' })
      .then(async (response) => {
        const body = (await response.json()) as { identities?: DevIdentity[] };
        setLoad(response.ok && body.identities?.length ? { status: 'ready', identities: body.identities } : { status: 'unavailable' });
      })
      .catch(() => {
        if (!controller.signal.aborted) setLoad({ status: 'unavailable' });
      });
    return () => controller.abort();
  }, [attempt]);

  useEffect(() => {
    document.title = 'Sign in · LedgeFast';
  }, []);

  return (
    <>
      <a href="#main" className="skip">
        Skip to content
      </a>
      <TopBar />
      <main id="main" className="wrap">
        <div className="intake-layout">
          <div className="intro">
            <p className="eyebrow">
              <span className="live-dot" aria-hidden="true" /> TAX REVIEW / SIGN IN
            </p>
            <h1>Every figure, with its trail.</h1>
            <p>Review a company’s book-to-tax bridge, change an adjustment, and see the recheck and the audit log update with it.</p>
            <p className="privacy-note">
              <strong>Local development.</strong> Synthetic data only. These demo logins exist only on this computer.
            </p>
          </div>
          <section className="panel option-stack" aria-labelledby="signin-title">
            <p className="eyebrow">DEVELOPMENT SIGN-IN</p>
            <h2 id="signin-title">Choose a demo login</h2>
            {notice === null ? null : (
              <p className="notice" role="status">
                {notice}
              </p>
            )}
            {load.status === 'loading' ? <p className="panel-copy">Looking for demo logins…</p> : null}
            {load.status === 'unavailable' ? (
              <div className="panel-copy">
                <p>No demo logins found. Start everything from the repository root with</p>
                <pre className="command" translate="no">
                  npm run dev
                </pre>
                <p>Single sign-on (OIDC/SAML) replaces this screen before any pilot.</p>
                <button className="quiet" type="button" onClick={() => setAttempt((n) => n + 1)}>
                  Look again
                </button>
              </div>
            ) : null}
            {load.status === 'ready' ? (
              <ul className="identity-list">
                {load.identities.map((identity) => {
                  const { title, detail } = devIdentityLabel(identity.role, identity.agentName);
                  return (
                    <li key={identity.token}>
                      <button className="identity" type="button" onClick={() => onSignIn(identity.token)}>
                        <strong>{title}</strong>
                        <span>{detail}</span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            ) : null}
          </section>
        </div>
      </main>
    </>
  );
}
