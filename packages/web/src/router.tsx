/* A deliberately small router: two screens do not need a dependency. */
import { useSyncExternalStore, type MouseEvent, type ReactNode } from 'react';

const subscribe = (onChange: () => void) => {
  addEventListener('popstate', onChange);
  return () => removeEventListener('popstate', onChange);
};

export const usePath = (): string => useSyncExternalStore(subscribe, () => location.pathname);

let navigatedInApp = false;
/** True once the reader has moved between screens, so screens move focus to their heading only then. */
export const hasNavigated = (): boolean => navigatedInApp;

export function navigate(path: string): void {
  if (path === location.pathname) return;
  navigatedInApp = true;
  history.pushState(null, '', path);
  dispatchEvent(new PopStateEvent('popstate'));
}

addEventListener('popstate', () => {
  navigatedInApp = true;
});

export function Link({ to, className, children }: { readonly to: string; readonly className?: string; readonly children: ReactNode }) {
  function onClick(event: MouseEvent<HTMLAnchorElement>) {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    navigate(to);
  }
  return (
    <a href={to} className={className} onClick={onClick}>
      {children}
    </a>
  );
}

export { formPath, matchRoute, snapshotPath, type Route } from './routes.ts';
