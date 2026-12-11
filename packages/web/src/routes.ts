/* Route matching, kept free of React so it can be tested in Node. */
export const snapshotPath = (id: string): string => `/snapshots/${encodeURIComponent(id)}`;
const SNAPSHOT = /^\/snapshots\/([^/]+)\/?$/;

export type Route = { readonly screen: 'list' } | { readonly screen: 'review'; readonly snapshotId: string } | { readonly screen: 'missing' };

export function matchRoute(path: string): Route {
  if (path === '/' || path === '') return { screen: 'list' };
  const match = SNAPSHOT.exec(path);
  if (match?.[1]) {
    try {
      return { screen: 'review', snapshotId: decodeURIComponent(match[1]) };
    } catch {
      return { screen: 'missing' };
    }
  }
  return { screen: 'missing' };
}
