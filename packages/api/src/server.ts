/* The API over Node's http server. The requests themselves are answered by handler.ts. */
import { createServer, type IncomingMessage, type Server } from 'node:http';
import { handleRequest, type ApiOptions } from './handler.ts';
import type { RequestHeaders } from './identity.ts';

function headersOf(request: IncomingMessage): RequestHeaders {
  const headers: Record<string, string | undefined> = {};
  for (const [name, value] of Object.entries(request.headers)) headers[name] = Array.isArray(value) ? value.join(', ') : value;
  return headers;
}

/** Stops reading, and returns null, as soon as the body is longer than `limit` bytes. */
async function readBody(request: IncomingMessage, limit: number): Promise<string | null> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    size += (chunk as Buffer).length;
    if (size > limit) return null;
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks).toString('utf8');
}

export function createApi(options: ApiOptions): Server {
  return createServer(async (request, response) => {
    try {
      const reply = await handleRequest(options, {
        method: request.method ?? 'GET',
        url: request.url ?? '/',
        headers: headersOf(request),
        readBody: (limit) => readBody(request, limit),
      });
      response.writeHead(reply.status, { ...reply.headers, 'content-length': Buffer.byteLength(reply.body).toString() });
      response.end(reply.body);
    } catch (error) {
      // handleRequest answers every failure itself; this is only a last guard so the process never crashes.
      console.error('Unhandled API error', error);
      if (response.headersSent) response.destroy();
      else response.writeHead(500, { 'content-type': 'application/json; charset=utf-8' }).end('{"error":{"code":"internal","message":"Something went wrong. Nothing was changed."}}');
    }
  });
}
