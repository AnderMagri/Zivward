/* Where the demo keeps its data, and how to wipe it. Light: no database code, so any screen can offer the reset. */

/** PGlite keeps the database in this IndexedDB store ("idb://" + the name); its database is "/pglite/" + the name. */
export const STORE = 'ledgerfast-demo';
const TOKEN_KEY = 'ledgerfast.devToken';

let closeDatabase: (() => Promise<void>) | null = null;

/** Called by the back end once the database is open, so a reset can close it first. */
export function onReset(close: () => Promise<void>): void {
  closeDatabase = close;
}

function deleteDatabase(name: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.deleteDatabase(name);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error ?? new Error(`Could not delete ${name}.`));
    // Another connection is still open: the deletion waits for it and runs before this page opens the store again.
    request.onblocked = () => resolve();
  });
}

/** Deletes every demo snapshot and mapping in this browser, then reloads into a fresh demo. */
export async function resetDemo(): Promise<void> {
  try {
    await closeDatabase?.();
  } catch {
    // Closing can fail if the database never opened properly; deleting it is what matters.
  }
  const names = new Set([`/pglite/${STORE}`]);
  try {
    for (const { name } of await indexedDB.databases()) if (name !== undefined && name.endsWith(STORE)) names.add(name);
  } catch {
    // indexedDB.databases() is missing in some browsers; the known name is enough there.
  }
  await Promise.all([...names].map(deleteDatabase));
  sessionStorage.removeItem(TOKEN_KEY);
  location.reload();
}
