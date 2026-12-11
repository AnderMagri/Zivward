/* The migrations read from packages/db/migrations/ (Node). The browser build bundles them instead: migrations.browser.ts. */
import { readdirSync, readFileSync } from 'node:fs';
import { migrationsFrom, type Migrations } from './migration-files.ts';

const DIR = new URL('../migrations/', import.meta.url);

export function loadMigrations(): Migrations {
  return migrationsFrom(readdirSync(DIR).filter((name) => name.endsWith('.sql')).map((name) => [name, readFileSync(new URL(name, DIR), 'utf8')] as const));
}
