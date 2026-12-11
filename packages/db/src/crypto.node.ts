/* Hashing and IDs in Node (the server, tests and the local dev runner). The browser build uses crypto.browser.ts,
   chosen by the "#crypto" import in package.json. */
import { createHash, randomUUID } from 'node:crypto';

/** Lowercase hex SHA-256 of the string's UTF-8 bytes. */
export const sha256Hex = (text: string): string => createHash('sha256').update(text, 'utf8').digest('hex');
export const randomUuid = (): string => randomUUID();
