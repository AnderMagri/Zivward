/* Who is calling, and the bearer token that says so. No Node-only modules: the in-browser demo uses this too. */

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

/** Request headers, names in lower case. */
export type RequestHeaders = Readonly<Record<string, string | undefined>>;

export type Authenticate = (request: { readonly headers: RequestHeaders }) => Promise<Identity | null>;

export function bearerToken(request: { readonly headers: RequestHeaders }): string | null {
  const header = request.headers.authorization;
  if (typeof header !== 'string') return null;
  const match = /^Bearer ([A-Za-z0-9._~+/=-]{16,512})$/.exec(header);
  return match ? match[1]! : null;
}
