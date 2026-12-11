import { useState, type ReactNode } from 'react';
import { DEMO } from './mode.ts';

type Theme = 'light' | 'dark';
const THEME_KEY = 'ledgerfast.theme';
const currentTheme = (): Theme => (document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light');
/** The header band's colour per theme (styles.css .top), so the browser bar matches it. */
const THEME_COLOR: Record<Theme, string> = { light: '#101c2e', dark: '#0b111b' };

function ThemeToggle() {
  const [theme, setTheme] = useState<Theme>(currentTheme);
  function toggle() {
    const next: Theme = theme === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = next;
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', THEME_COLOR[next]);
    try {
      localStorage.setItem(THEME_KEY, next);
    } catch {
      // Storage can be unavailable (private mode); the choice still applies to this page.
    }
    setTheme(next);
  }
  return (
    <button className="theme" type="button" aria-pressed={theme === 'dark'} onClick={toggle}>
      Dark mode
    </button>
  );
}

/** The dark header band. `children` sits on the right, before the theme toggle. */
export function TopBar({ children }: { readonly children?: ReactNode }) {
  return (
    <header className="top">
      <div className="top-inner">
        <div className="brand">
          <b className="logo" aria-hidden="true">
            L<span>.</span>
          </b>
          <span translate="no">
            LedgeFast <small>Tax review by Zivward</small>
          </span>
        </div>
        <div className="top-meta">
          <span className="pill">
            <i aria-hidden="true" />
            {DEMO ? 'Demo' : 'Local test'}
          </span>
          {children}
          <ThemeToggle />
        </div>
      </div>
    </header>
  );
}
