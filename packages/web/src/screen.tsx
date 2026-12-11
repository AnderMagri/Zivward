/* Shared screen pieces: title and focus handling, loading and error states. */
import { useEffect, useRef, type RefObject } from 'react';
import { ApiError } from './api.ts';
import { hasNavigated, Link } from './router.tsx';

/** Sets the tab title and, after in-app navigation, moves focus to the screen's heading for screen-reader users. */
export function useScreen(title: string): RefObject<HTMLHeadingElement | null> {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    document.title = `${title} · LedgeFast`;
  }, [title]);
  useEffect(() => {
    if (hasNavigated()) heading.current?.focus();
  }, []);
  return heading;
}

export function Loading({ what }: { readonly what: string }) {
  return (
    <p className="loading" role="status">
      Loading {what}…
    </p>
  );
}

/** `heading` is h1 when the panel stands in for a whole screen, h2 inside one. */
export function ErrorPanel({ error, heading: Heading = 'h2' }: { readonly error: Error; readonly heading?: 'h1' | 'h2' }) {
  const notFound = error instanceof ApiError && error.status === 404;
  return (
    <section className="panel" role="alert">
      <Heading>{notFound ? 'Not found' : 'Something went wrong'}</Heading>
      <p className="panel-copy">
        {notFound ? 'This snapshot does not exist, or it belongs to another firm.' : error instanceof ApiError ? error.message : 'The server could not be reached. Check that it is running, then reload.'}
      </p>
      <p>
        <Link to="/" className="text-link">
          ← All snapshots
        </Link>
      </p>
    </section>
  );
}
