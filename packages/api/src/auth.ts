import { createHash, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage } from 'node:http';

/**
 * Who is calling. The tenant comes only from here, never from the URL or body. The user's role is not part of
 * the identity: the server reads it from the database on every request, so a role change applies immediately.
 */
export interface Identity {
  readonly tenantId: string;
  readonly userId: string;
  readonly actorKind: 'user' | 'agent';
  /** Set when an agent (for example the MCP connector) acts for userId. */
  readonly agentName?: string;
}

export type Authenticate = (request: IncomingMessage) => Promise<Identity | null>;

export function bearerToken(request: IncomingMessage): string | null {
  const header = request.headers.authorization;
  if (typeof header !== 'string') return null;
  const match = /^Bearer ([A-Za-z0-9._~+/=-]{16,512})$/.exec(header);
  return match ? match[1]! : null;
}

const digest = (token: string) => createHash('sha256').update(token, 'utf8').digest();

/**
 * Development only: fixed bearer tokens mapped to identities. Runs only when explicitly enabled with
 * LEDGERFAST_DEV_AUTH=1, and never with NODE_ENV=production, so a deployment that forgets NODE_ENV stays closed.
 * Production replaces this with single sign-on (OIDC/SAML) and short-lived tokens (Phase 0 checklist).
 */
export function devTokenAuth(tokens: ReadonlyMap<string, Identity>): Authenticate {
  if (process.env.NODE_ENV === 'production') throw new Error('Development tokens are disabled in production.');
  if (process.env.LEDGERFAST_DEV_AUTH !== '1') throw new Error('Development tokens are off. Set LEDGERFAST_DEV_AUTH=1 to use them locally.');
  const entries = [...tokens].map(([token, identity]) => ({ hash: digest(token), identity }));
  return async (request) => {
    const token = bearerToken(request);
    if (token === null) return null;
    const hash = digest(token);
    for (const entry of entries) if (timingSafeEqual(entry.hash, hash)) return entry.identity;
    return null;
  };
}
