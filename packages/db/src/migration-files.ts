/** The SQL migrations: the roles file, run once per database, and the numbered migrations in name order. */
export interface Migrations {
  readonly roles: string;
  readonly files: readonly { readonly name: string; readonly sql: string }[];
}

export const ROLES_FILE = '000_roles.sql';
export const MIGRATION_NAME = /^\d{3}_[a-z0-9_]+\.sql$/;

/** From file names and contents to the roles file and the migrations, in order. */
export function migrationsFrom(entries: Iterable<readonly [name: string, sql: string]>): Migrations {
  let roles: string | null = null;
  const files: { name: string; sql: string }[] = [];
  for (const [name, sql] of entries) {
    if (name === ROLES_FILE) roles = sql;
    else if (MIGRATION_NAME.test(name)) files.push({ name, sql });
  }
  if (roles === null) throw new Error(`The migrations are missing ${ROLES_FILE}.`);
  return { roles, files: files.sort((a, b) => (a.name < b.name ? -1 : 1)) };
}
