/* The migrations bundled into the browser build (the in-browser demo) by Vite, from the same files Node reads. */
import { migrationsFrom, type Migrations } from './migration-files.ts';

declare global {
  interface ImportMeta {
    glob<T>(pattern: string, options: { readonly query: string; readonly import: string; readonly eager: true }): Record<string, T>;
  }
}

const bundled = import.meta.glob<string>('../migrations/*.sql', { query: '?raw', import: 'default', eager: true });

export function loadMigrations(): Migrations {
  return migrationsFrom(Object.entries(bundled).map(([path, sql]) => [path.slice(path.lastIndexOf('/') + 1), sql] as const));
}
