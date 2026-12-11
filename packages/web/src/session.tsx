/* The signed-in session and data loading. The bearer token lives in sessionStorage (cleared when the tab closes);
   single sign-on replaces development tokens before any pilot. */
import { createContext, use, useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { ApiError, request, type Me } from './api.ts';

const TOKEN_KEY = 'ledgerfast.devToken';

export const readToken = (): string | null => sessionStorage.getItem(TOKEN_KEY);
export const saveToken = (token: string): void => sessionStorage.setItem(TOKEN_KEY, token);
export const clearToken = (): void => sessionStorage.removeItem(TOKEN_KEY);

export interface Session {
  readonly token: string;
  readonly me: Me;
  readonly signOut: () => void;
  /** The server no longer accepts the token: return to sign-in with a message. */
  readonly expire: () => void;
}

const SessionContext = createContext<Session | null>(null);

export function SessionProvider({ value, children }: { readonly value: Session; readonly children: ReactNode }) {
  return <SessionContext value={value}>{children}</SessionContext>;
}

export function useSession(): Session {
  const session = use(SessionContext);
  if (!session) throw new Error('useSession needs a SessionProvider.');
  return session;
}

export type Resource<T> =
  | { readonly status: 'loading' }
  | { readonly status: 'error'; readonly error: ApiError | Error }
  | { readonly status: 'ready'; readonly data: T; readonly refreshing: boolean };

export interface Loaded<T> {
  readonly state: Resource<T>;
  /** Fetch again; the current data stays on screen, marked refreshing, until the new data arrives. */
  readonly reload: () => void;
  /** Replace the data with what the server just returned (for example after an edit), without a round trip. */
  readonly replace: (update: (current: T) => T) => void;
}

/** Loads one API path for the signed-in user. Requests started by components that render together run in parallel. */
export function useApi<T>(token: string, path: string, onUnauthorized: () => void): Loaded<T> {
  const [version, setVersion] = useState(0);
  const [state, setState] = useState<Resource<T> & { readonly path?: string }>({ status: 'loading' });
  const unauthorized = useRef(onUnauthorized);
  useEffect(() => {
    unauthorized.current = onUnauthorized;
  });

  useEffect(() => {
    const controller = new AbortController();
    setState((current) =>
      current.status === 'ready' && current.path === path ? { ...current, refreshing: true } : { status: 'loading', path },
    );
    request<T>(token, path, { signal: controller.signal }).then(
      (data) => setState({ status: 'ready', data, refreshing: false, path }),
      (error: unknown) => {
        if (controller.signal.aborted) return;
        if (error instanceof ApiError && error.status === 401) unauthorized.current();
        setState({ status: 'error', error: error instanceof Error ? error : new Error('Request failed.'), path });
      },
    );
    return () => controller.abort();
  }, [token, path, version]);

  const reload = useCallback(() => setVersion((v) => v + 1), []);
  const replace = useCallback((update: (current: T) => T) => {
    setState((current) => (current.status === 'ready' ? { ...current, data: update(current.data) } : current));
  }, []);
  // A response for an earlier path never shows under a new one.
  const visible: Resource<T> = state.status !== 'loading' && state.path !== path ? { status: 'loading' } : state;
  return { state: visible, reload, replace };
}

/** useApi bound to the current session. */
export function useSessionApi<T>(path: string): Loaded<T> {
  const { token, expire } = useSession();
  return useApi<T>(token, path, expire);
}
