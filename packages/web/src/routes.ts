/* Route matching, kept free of React so it can be tested in Node. */
export const snapshotPath = (id: string): string => `/snapshots/${encodeURIComponent(id)}`;
export const formPath = (id: string): string => `${snapshotPath(id)}/form`;
const SNAPSHOT = /^\/snapshots\/([^/]+)(\/form)?\/?$/;

export const IMPORT_PATH = '/import';

export type Route =
  | { readonly screen: 'list' }
  | { readonly screen: 'import' }
  | { readonly screen: 'review'; readonly snapshotId: string }
  | { readonly screen: 'form'; readonly snapshotId: string }
  | { readonly screen: 'missing' };

export function matchRoute(path: string): Route {
  if (path === '/' || path === '') return { screen: 'list' };
  if (path === IMPORT_PATH || path === `${IMPORT_PATH}/`) return { screen: 'import' };
  const match = SNAPSHOT.exec(path);
  if (match?.[1]) {
    try {
      return { screen: match[2] ? 'form' : 'review', snapshotId: decodeURIComponent(match[1]) };
    } catch {
      return { screen: 'missing' };
    }
  }
  return { screen: 'missing' };
}
